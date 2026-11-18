// SMART Health Links, following the HL7 SMART Health Cards and Links IG (STU1).
// https://hl7.org/fhir/uv/smart-health-cards-and-links
import crypto from 'node:crypto';
import { CompactEncrypt, compactDecrypt, base64url } from 'jose';

export const FHIR_JSON = 'application/fhir+json';

export const newKey = () => base64url.encode(crypto.randomBytes(32)); // 43 chars
export const newShareId = () => base64url.encode(crypto.randomBytes(32)); // 43 chars, 256 bits

export async function encrypt(plaintext: string, key: string, cty = FHIR_JSON): Promise<string> {
  return new CompactEncrypt(new TextEncoder().encode(plaintext))
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', cty })
    .encrypt(base64url.decode(key));
}

export async function decrypt(jwe: string, key: string): Promise<string> {
  const { plaintext } = await compactDecrypt(jwe, base64url.decode(key));
  return new TextDecoder().decode(plaintext);
}

export interface ShlPayload { url: string; key: string; exp?: number; flag?: string; label?: string; v?: number }

export function encodeShl(p: ShlPayload): string {
  const payload: ShlPayload = { url: p.url, key: p.key };
  if (p.exp) payload.exp = p.exp;
  if (p.flag) payload.flag = p.flag;
  if (p.label) payload.label = p.label.slice(0, 80);
  payload.v = 1;
  return 'shlink:/' + base64url.encode(JSON.stringify(payload));
}

export function decodeShl(text: string): ShlPayload {
  const m = String(text).match(/shlink:\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('No shlink:/ payload found');
  const p = JSON.parse(new TextDecoder().decode(base64url.decode(m[1]))) as ShlPayload;
  if (!p.url || !p.key || p.key.length !== 43) throw new Error('Invalid SMART Health Link');
  return p;
}
