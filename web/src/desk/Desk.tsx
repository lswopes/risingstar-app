import { useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { fetchShared } from '../lib/shl';
import { categoryOf, sourceOf, summarize } from '../lib/fhir';
import { toHl7v2 } from '../lib/hl7';
import { ErrorBox, Field, Star } from '../ui';

const ORDER = ['Allergies', 'Medications', 'Conditions', 'Lab results', 'Vital signs', 'Immunizations', 'Procedures', 'Insurance', 'Visit notes'];

interface Loaded { label?: string; patientEntry: any; patient: any; entries: { fullUrl?: string; resource: any }[]; resources: any[]; at: string }

function download(name: string, type: string, body: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function decodeImage(img: CanvasImageSource, w: number, h: number): string | null {
  // Try a few sizes: phone photos are large (shrink them), screenshots can be small (enlarge them).
  for (const target of [1000, 1600, 700]) {
    const scale = target / Math.max(w, h);
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingEnabled = scale < 1;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    const hit = jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' })?.data;
    if (hit) return hit;
  }
  return null;
}

// The live camera loop uses one quick pass per frame.
function decodeFrame(v: HTMLVideoElement): string | null {
  const c = document.createElement('canvas');
  const scale = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
  c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(v, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height);
  return jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
}

export function Desk() {
  const [recipient, setRecipient] = useState(() => { try { return localStorage.getItem('rs-desk-name') || 'Prairie Valley Clinic front desk'; } catch { return 'Prairie Valley Clinic front desk'; } });
  const [pasted, setPasted] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [decision, setDecision] = useState<Record<number, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pendingHash = useRef<string | null>(location.hash.includes('shlink:/') ? location.hash : null);

  useEffect(() => { try { localStorage.setItem('rs-desk-name', recipient); } catch { /* ignore */ } }, [recipient]);

  async function open(link: string) {
    setBusy(true); setError(null);
    try {
      const { label, bundles } = await fetchShared(link, recipient.trim() || 'Front desk');
      const all: { fullUrl?: string; resource: any }[] = bundles.flatMap((b) => b.entry ?? []);
      const patientEntry = all.find((e) => e.resource?.resourceType === 'Patient');
      const entries = all.filter((e) => e.resource && e.resource.resourceType !== 'Patient');
      const resources = entries.map((e) => e.resource);
      setLoaded({ label, patientEntry, patient: patientEntry?.resource, entries, resources, at: new Date().toISOString() });
      setDecision(Object.fromEntries(resources.map((_: any, i: number) => [i, true])));
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  // A phone camera that scans the patient's QR opens /desk#shlink:/… directly.
  useEffect(() => {
    if (!pendingHash.current) return;
    const link = pendingHash.current; pendingHash.current = null;
    history.replaceState(null, '', location.pathname); // keep the key out of the address bar and history
    open(link);
  }, []);

  async function fromFile(file: File) {
    setError(null);
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) return setError('That image could not be read.');
    const text = decodeImage(bmp, bmp.width, bmp.height);
    if (!text) return setError('No QR code was found in that image. Try a sharper, closer photo.');
    open(text);
  }

  async function startCamera() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      setScanning(true);
      requestAnimationFrame(() => {
        const v = videoRef.current!; v.srcObject = stream; v.play();
        const tick = () => {
          if (!v.srcObject) return;
          if (v.readyState >= 2) {
            const text = decodeFrame(v);
            if (text?.includes('shlink:/')) { stopCamera(); open(text); return; }
          }
          setTimeout(tick, 250);
        };
        tick();
      });
    } catch { setError('The camera could not be opened. You can upload a photo of the QR code or paste the link instead.'); }
  }
  function stopCamera() {
    const v = videoRef.current;
    (v?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    if (v) v.srcObject = null;
    setScanning(false);
  }

  const groups = useMemo(() => {
    if (!loaded) return [];
    const m = new Map<string, { r: any; i: number }[]>();
    loaded.resources.forEach((r, i) => { const c = categoryOf(r); m.set(c, [...(m.get(c) ?? []), { r, i }]); });
    return [...m.entries()].sort((a, b) => (ORDER.indexOf(a[0]) + 99) % 99 - (ORDER.indexOf(b[0]) + 99) % 99);
  }, [loaded]);

  const accepted = loaded ? loaded.resources.filter((_, i) => decision[i]) : [];
  const exportBundle = () => ({
    resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(),
    entry: [loaded!.patientEntry, ...loaded!.entries.filter((_, i) => decision[i])].filter(Boolean)
  });
  const name = loaded?.patient ? `${loaded.patient.name?.[0]?.given?.join(' ') ?? ''} ${loaded.patient.name?.[0]?.family ?? ''}`.trim() : 'Unknown patient';

  return (
    <div className="desk">
      <header className="desk-head">
        <div className="brand"><Star size={34} /><span style={{ fontSize: 22 }}>Rising<b>Star</b> <span className="muted" style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 15 }}>Front desk</span></span></div>
        <span className="pill pill-warn">Prototype · fictional data</span>
      </header>

      <div className="desk-grid">
        <aside className="card no-print">
          <h2>Receive a patient's record</h2>
          <Field label="Your name or desk (shown to the patient)"><input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></Field>
          {!scanning
            ? <button className="btn btn-primary" onClick={startCamera} disabled={busy}>Scan QR with camera</button>
            : <><video ref={videoRef} playsInline muted /><button className="btn btn-ghost" onClick={stopCamera}>Stop camera</button></>}
          <label className="btn btn-ghost" style={{ cursor: 'pointer' }}>
            Upload a photo of the QR
            <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && fromFile(e.target.files[0])} />
          </label>
          <Field label="Or paste the link">
            <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="shlink:/… or https://…/desk#shlink:/…" />
          </Field>
          <button className="btn btn-ghost" onClick={() => open(pasted)} disabled={busy || !pasted.trim()}>{busy ? 'Opening…' : 'Open link'}</button>
          <ErrorBox error={error} />
          <p className="muted small">Links follow the SMART Health Links standard, so the CMS open-source reader can open them too.</p>
        </aside>

        <section className="stack">
          {!loaded && <div className="card"><h2>Waiting for a patient</h2><p className="muted">When a patient shows their RisingStar QR code, scan it here. Their record opens on this screen, decrypted in this browser.</p></div>}
          {loaded && (
            <>
              <div className="card patient">
                <p className="eyebrow">{loaded.label ?? 'Shared record'}</p>
                <h2>{name}</h2>
                <p className="muted">
                  {loaded.patient?.birthDate ? `Born ${loaded.patient.birthDate} · ` : ''}{loaded.resources.length} items received {new Date(loaded.at).toLocaleTimeString()}
                </p>
                <p className="small">Review each item before it goes into your chart. <span className="pill pill-good">Imported</span> items came from a provider; <span className="pill pill-warn">Patient-provided</span> items should be confirmed with the patient.</p>
              </div>

              {groups.map(([cat, items]) => (
                <div key={cat} className="card">
                  <h2>{cat}</h2>
                  <div>
                    {items.map(({ r, i }) => {
                      const s = summarize(r); const src = sourceOf(r);
                      return (
                        <div key={i} className={`desk-item${decision[i] ? '' : ' rejected'}`}>
                          <div>
                            <strong>{s.title}</strong>{s.detail && <span className="muted"> · {s.detail}</span>}
                            <div className="src"><span className={`pill ${src.kind === 'patient-provided' ? 'pill-warn' : 'pill-good'}`}>{src.kind === 'patient-provided' ? 'Patient-provided' : 'Imported'}</span> {src.label}</div>
                          </div>
                          <div className="choice no-print" role="group" aria-label={`Decision for ${s.title}`}>
                            <button className="ok" aria-pressed={!!decision[i]} onClick={() => setDecision({ ...decision, [i]: true })}>Accept</button>
                            <button className="no" aria-pressed={!decision[i]} onClick={() => setDecision({ ...decision, [i]: false })}>Reject</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="card no-print">
                <h2>Send to your EHR</h2>
                <p className="muted small">{accepted.length} of {loaded.resources.length} items accepted. In a pilot, RisingStar delivers these straight into your EHR in the format it accepts. Here you can download them.</p>
                <div className="actions">
                  <button className="btn btn-primary" onClick={() => download('risingstar-accepted.fhir.json', 'application/fhir+json', JSON.stringify(exportBundle(), null, 2))}>Download FHIR R4</button>
                  <button className="btn btn-ghost" onClick={() => download('risingstar-accepted.hl7', 'text/plain', toHl7v2(loaded.patient, accepted, recipient))}>Download HL7 v2 (preview)</button>
                  <button className="btn btn-ghost" onClick={() => window.print()}>Print summary</button>
                  <button className="btn btn-ghost" onClick={() => { setLoaded(null); setPasted(''); }}>Next patient</button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
