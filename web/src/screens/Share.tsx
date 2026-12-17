import { useEffect, useState } from 'react';
import { api, type Share } from '../api';
import type { Ctx } from '../App';
import { ErrorBox, Field, Toggle, ViewOnlyNote } from '../ui';
import { timeLeft, when } from '../lib/format';

const OTHER = '__other__';

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function ShareScreen({ ctx }: { ctx: Ctx }) {
  const { meta, profileId, profile } = ctx;
  const [current, setCurrent] = useState<Share | null>(null);
  const [clinicId, setClinicId] = useState(meta.clinics.find((c) => c.name === 'Prairie Valley Clinic')?.id ?? meta.clinics[0]?.id ?? OTHER);
  const [otherName, setOtherName] = useState('');
  const [cats, setCats] = useState<Record<string, boolean>>(() => Object.fromEntries(meta.categories.map((c) => [c.id, true])));
  const [durationIdx, setDurationIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow();

  const refresh = async (id: string) => {
    const r = await api.get<{ shares: Share[] }>(`/api/profiles/${profileId}/shares`);
    setCurrent(r.shares.find((s) => s.id === id) ?? null);
  };
  // Poll while a QR is on screen so "Opened by the clinic" appears without a refresh.
  useEffect(() => { if (!current?.active) return; const t = setInterval(() => refresh(current.id), 4000); return () => clearInterval(t); }, [current?.id, current?.active]);

  async function create() {
    setBusy(true); setError(null);
    try {
      const s = await api.post<Share>(`/api/profiles/${profileId}/shares`, {
        ...(clinicId === OTHER ? { facility: otherName } : { clinicId }),
        categories: Object.keys(cats).filter((k) => cats[k]),
        hours: meta.durations[durationIdx].hours
      });
      setCurrent(s);
      window.scrollTo(0, 0); // the button is at the bottom; the QR must be fully in view
      ctx.reloadMe();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function stop(s: Share) {
    await api.post(`/api/shares/${s.id}/revoke`);
    ctx.toast(`Stopped sharing with ${s.facility}`);
    refresh(s.id);
  }

  if (profile.access === 'view') return <ViewOnlyNote name={profile.givenName} />;

  if (current) {
    const expired = current.expiresAt !== null && new Date(current.expiresAt).getTime() <= now;
    const live = current.active && !expired;
    return (
      <>
        <div className="card" style={{ textAlign: 'center' }}>
          <p className="eyebrow">Show this at the front desk</p>
          <h2 style={{ fontSize: 22 }}>{current.facility}</h2>
          {live && current.qrPng
            ? <div className="qr"><img src={current.qrPng} alt="QR code for your shared record" /></div>
            : <div className="notice-muted">{current.revokedAt ? 'You stopped this share.' : 'This share has ended.'}</div>}
          {live && <p className="countdown">{timeLeft(current.expiresAt, now)}</p>}
          {current.firstOpenedAt
            ? <div className="notice">Opened by the clinic at {when(current.firstOpenedAt)}</div>
            : live && <p className="muted small">Waiting for the clinic to scan…</p>}
          <p className="muted small">Sharing: {current.categories.map((id) => meta.categories.find((c) => c.id === id)?.label).join(', ')}</p>
          {live && current.clinicId && <p className="muted small">While you share, {current.facility} can message you, send forms and send updates for your record. You review updates before they're added.</p>}
        </div>
        {live && current.link && (
          <div className="stack">
            <button className="btn btn-ghost" onClick={() => { navigator.clipboard?.writeText(current.link!); ctx.toast('Link copied'); }}>Copy link instead</button>
            <a className="btn btn-ghost" href={`/api/shares/${current.id}/pdf`}>Download PDF summary</a>
            <button className="btn btn-danger" onClick={() => stop(current)}>Stop sharing now</button>
          </div>
        )}
        <button className="link-btn" onClick={() => setCurrent(null)}>‹ Back to sharing</button>
      </>
    );
  }

  return (
    <>
      <div className="card">
        <h2>Who are you sharing with?</h2>
        <Field label="Clinic">
          <select value={clinicId} onChange={(e) => setClinicId(e.target.value)}>
            {meta.clinics.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value={OTHER}>Somewhere else…</option>
          </select>
        </Field>
        {clinicId === OTHER && <>
          <Field label="Name of the place"><input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="e.g. Ada Dental" /></Field>
          <p className="muted small">This place isn't on RisingStar yet, so they can view what you share by QR code, but can't message you or send forms.</p>
        </>}
      </div>

      <div className="card">
        <h2>What to share</h2>
        <div>
          {meta.categories.map((c) => (
            <div key={c.id} className="toggle-row">
              <div><strong>{c.label}</strong>{c.restricted && <><br /><span className="muted small">Doctors' notes from your providers. Clinics signed in to RisingStar can read them; turn off to leave them out (for example, at a dentist).</span></>}</div>
              <Toggle label={`Share ${c.label}`} checked={!!cats[c.id]} onChange={(v) => setCats({ ...cats, [c.id]: v })} />
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>For how long</h2>
        <div className="seg seg-4" role="group" aria-label="Share duration">
          {meta.durations.map((d, i) => <button key={d.label} type="button" aria-pressed={durationIdx === i} onClick={() => setDurationIdx(i)}>{d.label}</button>)}
        </div>
        <p className="muted small">The clinic sees updates to the shared categories for as long as you share. You can stop at any time from Activity.</p>
      </div>

      <ErrorBox error={error} />
      <button className="btn btn-primary btn-big" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create QR code'}</button>
      <a className="btn btn-ghost" href="#/activity">See who has access</a>
    </>
  );
}
