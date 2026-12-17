import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { fetchShared } from '../lib/shl';
import { ErrorBox, Field } from '../ui';
import { RecordReview, patientName, splitBundle, type Entry } from './RecordReview';
import { withheldNotes } from '../lib/fhir';

interface Loaded { label?: string; patientEntry?: Entry; entries: Entry[]; at: string; key: number; withheld: number }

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

/** Read a patient's QR (camera, photo or pasted link). Signed-in staff are named automatically. */
export function Scan({ staffLabel, initialLink, onOpened }: { staffLabel: string | null; initialLink: string | null; onOpened?: () => void }) {
  const [recipient, setRecipient] = useState(() => { try { return localStorage.getItem('rs-desk-name') || ''; } catch { return ''; } });
  const [pasted, setPasted] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const started = useRef(false);
  const receiver = staffLabel ?? (recipient.trim() || 'Unnamed reader');

  useEffect(() => { if (!staffLabel) try { localStorage.setItem('rs-desk-name', recipient); } catch { /* ignore */ } }, [recipient, staffLabel]);

  async function open(link: string) {
    setBusy(true); setError(null);
    try {
      const { label, bundles } = await fetchShared(link, receiver);
      setLoaded({ label, ...splitBundle(bundles), at: new Date().toISOString(), key: Date.now(), withheld: bundles.reduce((n, b) => n + withheldNotes(b), 0) });
      onOpened?.();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  useEffect(() => { if (initialLink && !started.current) { started.current = true; open(initialLink); } }, [initialLink]);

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
  useEffect(() => () => stopCamera(), []);

  return (
    <div className="desk-grid">
      <aside className="card no-print">
        <h2>Receive a patient's record</h2>
        {staffLabel
          ? <p className="muted small">Opening as <strong>{staffLabel}</strong>. The patient sees this name.</p>
          : <Field label="Your name or desk (shown to the patient)"><input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="e.g. Lakeside ER triage" /></Field>}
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
              <h2>{patientName(loaded.patientEntry?.resource)}</h2>
              <p className="muted">
                {loaded.patientEntry?.resource?.birthDate ? `Born ${loaded.patientEntry.resource.birthDate} · ` : ''}{loaded.entries.length} items received {new Date(loaded.at).toLocaleTimeString()}
              </p>
              {loaded.withheld > 0 && (
                <div className="notice-muted">{loaded.withheld} provider note{loaded.withheld === 1 ? ' was' : 's were'} shared too, but notes are only sent to clinic staff signed in to RisingStar. {staffLabel ? '' : 'Choose Clinic sign-in above, then scan again to read them.'}</div>
              )}
              <p className="small">Review each item before it goes into your chart. <span className="pill pill-good">Imported</span> items came from a provider or clinic; <span className="pill pill-warn">Patient-provided</span> items should be confirmed with the patient.</p>
            </div>
            <RecordReview key={loaded.key} patientEntry={loaded.patientEntry} entries={loaded.entries} receiver={receiver}
              extraActions={<button className="btn btn-ghost" onClick={() => { setLoaded(null); setPasted(''); }}>Next patient</button>} />
          </>
        )}
      </section>
    </div>
  );
}
