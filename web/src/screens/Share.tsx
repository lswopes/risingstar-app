import { useEffect, useState } from 'react';
import { api, type Share } from '../api';
import type { Ctx } from '../App';
import { ErrorBox, Field, Toggle } from '../ui';
import { timeLeft, when } from '../lib/format';

const DURATIONS = [{ h: 1, label: '1 hour' }, { h: 4, label: '4 hours' }, { h: 24, label: '1 day' }];
const OTHER = '__other__';

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function ShareScreen({ ctx }: { ctx: Ctx }) {
  const { meta, profileId } = ctx;
  const [shares, setShares] = useState<Share[]>([]);
  const [current, setCurrent] = useState<Share | null>(null);
  const [facility, setFacility] = useState(meta.facilities[0]);
  const [otherName, setOtherName] = useState('');
  const [cats, setCats] = useState<Record<string, boolean>>(() => Object.fromEntries(meta.categories.map((c) => [c.id, !c.sensitive])));
  const [hours, setHours] = useState(4);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow();

  const load = async () => {
    const r = await api.get<{ shares: Share[] }>(`/api/profiles/${profileId}/shares`);
    setShares(r.shares.filter((s) => !s.isCard));
    setCurrent((c) => (c ? r.shares.find((s) => s.id === c.id) ?? null : null));
  };
  useEffect(() => { load(); }, [profileId]);
  // Poll while a QR is on screen so "Opened by the clinic" appears without a refresh.
  useEffect(() => { if (!current?.active) return; const t = setInterval(load, 4000); return () => clearInterval(t); }, [current?.id, current?.active]);

  async function create() {
    setBusy(true); setError(null);
    try {
      const s = await api.post<Share>(`/api/profiles/${profileId}/shares`, {
        facility: facility === OTHER ? otherName : facility,
        categories: Object.keys(cats).filter((k) => cats[k]),
        hours
      });
      setCurrent(s); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function revoke(s: Share) {
    await api.post(`/api/shares/${s.id}/revoke`);
    ctx.toast(`Share with ${s.facility} ended`);
    load();
  }

  if (current) {
    const expired = new Date(current.expiresAt).getTime() <= now;
    return (
      <>
        <div className="card" style={{ textAlign: 'center' }}>
          <p className="eyebrow">Show this at the front desk</p>
          <h2 style={{ fontSize: 22 }}>{current.facility}</h2>
          {current.active && !expired && current.qrPng
            ? <div className="qr"><img src={current.qrPng} alt="QR code for your shared record" /></div>
            : <div className="notice" style={{ background: 'var(--bg)', color: 'var(--muted)' }}>{current.revokedAt ? 'You ended this share.' : 'This share has expired.'}</div>}
          {current.active && !expired && <p className="countdown">{timeLeft(current.expiresAt, now)}</p>}
          {current.firstOpenedAt
            ? <div className="notice">Opened by the clinic at {when(current.firstOpenedAt)}</div>
            : current.active && <p className="muted small">Waiting for the clinic to scan…</p>}
          <p className="muted small">Sharing: {current.categories.map((id) => meta.categories.find((c) => c.id === id)?.label).join(', ')}</p>
        </div>
        {current.active && current.link && (
          <div className="stack">
            <button className="btn btn-ghost" onClick={() => { navigator.clipboard?.writeText(current.link!); ctx.toast('Link copied'); }}>Copy link instead</button>
            <a className="btn btn-ghost" href={`/api/shares/${current.id}/pdf`}>Download PDF summary</a>
            <button className="btn btn-danger" onClick={() => revoke(current)}>End share now</button>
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
        <Field label="Facility">
          <select value={facility} onChange={(e) => setFacility(e.target.value)}>
            {meta.facilities.map((f) => <option key={f}>{f}</option>)}
            <option value={OTHER}>Somewhere else…</option>
          </select>
        </Field>
        {facility === OTHER && <Field label="Facility name"><input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="e.g. Ada Dental" /></Field>}
      </div>

      <div className="card">
        <h2>What to share</h2>
        <div>
          {meta.categories.map((c) => (
            <div key={c.id} className="toggle-row">
              <div><strong>{c.label}</strong>{c.sensitive && <><br /><span className="muted small">Off unless you turn it on</span></>}</div>
              <Toggle label={`Share ${c.label}`} checked={!!cats[c.id]} onChange={(v) => setCats({ ...cats, [c.id]: v })} />
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>For how long</h2>
        <div className="seg" role="group" aria-label="Share duration">
          {DURATIONS.map((d) => <button key={d.h} type="button" aria-pressed={hours === d.h} onClick={() => setHours(d.h)}>{d.label}</button>)}
        </div>
      </div>

      <ErrorBox error={error} />
      <button className="btn btn-primary btn-big" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create QR code'}</button>

      {shares.length > 0 && (
        <div className="card">
          <h2>Past shares</h2>
          <div className="list">
            {shares.map((s) => (
              <div key={s.id} className="item">
                <div className="row">
                  <button className="link-btn" style={{ color: 'inherit', textAlign: 'left' }} onClick={() => setCurrent(s)}><strong>{s.facility}</strong></button>
                  <span className={`pill ${s.active ? 'pill-good' : 'pill-muted'}`}>{s.active ? 'Active' : s.revokedAt ? 'Ended' : 'Expired'}</span>
                </div>
                <span className="muted small">{when(s.createdAt)}{s.firstOpenedAt ? ' · opened' : ''}</span>
                {s.active && <button className="link-btn small" style={{ justifySelf: 'start' }} onClick={() => revoke(s)}>End share</button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
