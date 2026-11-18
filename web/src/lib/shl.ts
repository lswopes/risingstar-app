// Browser-side SMART Health Link reader: decode the link, fetch the manifest,
// decrypt the compact JWE (alg "dir", enc "A256GCM") with WebCrypto.
export interface ShlPayload { url: string; key: string; exp?: number; flag?: string; label?: string }

const b64uToBytes = (s: string) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export function decodeShl(text: string): ShlPayload {
  const m = String(text).match(/shlink:\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('That is not a SMART Health Link. It should contain "shlink:/".');
  const p = JSON.parse(new TextDecoder().decode(b64uToBytes(m[1]))) as ShlPayload;
  if (!p.url || !p.key || p.key.length !== 43) throw new Error('This SMART Health Link is incomplete.');
  return p;
}

export async function decryptJwe(jwe: string, keyB64u: string): Promise<string> {
  const parts = jwe.trim().split('.');
  if (parts.length !== 5) throw new Error('The shared file is not in the expected format.');
  const [protectedHeader, , iv, ciphertext, tag] = parts;
  const header = JSON.parse(new TextDecoder().decode(b64uToBytes(protectedHeader)));
  if (header.alg !== 'dir' || header.enc !== 'A256GCM') throw new Error('Unsupported encryption.');
  if (header.zip) throw new Error('Compressed files are not supported yet.');
  const key = await crypto.subtle.importKey('raw', b64uToBytes(keyB64u), 'AES-GCM', false, ['decrypt']);
  const ct = b64uToBytes(ciphertext), t = b64uToBytes(tag);
  const data = new Uint8Array(ct.length + t.length);
  data.set(ct); data.set(t, ct.length);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64uToBytes(iv), additionalData: new TextEncoder().encode(protectedHeader), tagLength: 128 },
    key,
    data
  );
  return new TextDecoder().decode(plain);
}

export async function fetchShared(link: string, recipient: string) {
  const shl = decodeShl(link);
  if (shl.exp && shl.exp < Date.now() / 1000) throw new Error('This link has expired. Ask the patient to share again.');
  const res = await fetch(shl.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient }) });
  if (res.status === 404) throw new Error('This link is no longer available. The patient may have ended the share.');
  if (!res.ok) throw new Error(`The patient's data could not be retrieved (${res.status}).`);
  const manifest = await res.json();
  const bundles: any[] = [];
  for (const f of manifest.files) {
    const jwe = f.embedded ?? (await (await fetch(f.location)).text());
    bundles.push(JSON.parse(await decryptJwe(jwe, shl.key)));
  }
  return { label: shl.label, bundles };
}
