import { useEffect, useState } from 'react';
import { api, type ActivityEvent, type Share } from '../api';
import type { Ctx } from '../App';
import { canEdit, timeLeft, when } from '../lib/format';

const KIND_LABEL: Record<string, [string, string]> = {
  view: ['Opened', 'pill-good'], share: ['Shared', 'pill-coral'], revoke: ['Stopped', 'pill-muted'],
  import: ['Imported', 'pill-good'], intake: ['Added', 'pill-warn'], account: ['Account', 'pill-muted'],
  caregiver: ['Caregiver', 'pill-muted'], note: ['Note', 'pill-warn'], form: ['Form', 'pill-coral'], inbound: ['Update', 'pill-good']
};

export function ActivityScreen({ ctx }: { ctx: Ctx }) {
  const { profileId, profile, meta } = ctx;
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const edit = canEdit(profile.access);

  const load = () => {
    api.get<{ events: ActivityEvent[] }>(`/api/profiles/${profileId}/events`).then((r) => setEvents(r.events));
    api.get<{ shares: Share[] }>(`/api/profiles/${profileId}/shares`).then((r) => setShares(r.shares));
  };
  useEffect(load, [profileId]);

  async function stop(s: Share) {
    await api.post(`/api/shares/${s.id}/revoke`);
    setConfirm(null);
    ctx.toast(s.isCard ? 'Wallet card cancelled' : `Stopped sharing with ${s.facility}`);
    load();
    ctx.reloadMe();
  }

  const active = shares.filter((s) => s.active);
  const label = (ids: string[]) => ids.map((id) => meta.categories.find((c) => c.id === id)?.label).join(', ');

  return (
    <>
      <div className="card">
        <h2>Who has access now</h2>
        {!active.length && <p className="muted">No clinic has access to {profile.givenName}'s record right now.</p>}
        <div className="list">
          {active.map((s) => (
            <div key={s.id} className="item">
              <div className="row">
                <strong>{s.isCard ? 'Wallet card (anyone who scans it)' : s.facility}</strong>
                <span className={`pill ${s.firstOpenedAt ? 'pill-good' : 'pill-muted'}`}>{s.firstOpenedAt ? 'Opened' : 'Not opened'}</span>
              </div>
              <span className="muted small">{label(s.categories)}</span>
              <span className="muted small">Since {when(s.createdAt)} · {timeLeft(s.expiresAt)}</span>
              {edit && (confirm === s.id ? (
                <div className="btn-row" style={{ marginTop: 6 }}>
                  <button className="btn btn-danger btn-sm" onClick={() => stop(s)}>{s.isCard ? 'Yes, cancel card' : `Yes, stop sharing`}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                </div>
              ) : (
                <button className="link-btn small" style={{ justifySelf: 'start', marginTop: 4 }} onClick={() => setConfirm(s.id)}>
                  {s.isCard ? 'Cancel card' : 'Stop sharing'}
                </button>
              ))}
            </div>
          ))}
        </div>
        <p className="muted small">Stopping takes effect immediately: the QR code stops working and the clinic can no longer see updates, message you or send forms. What they already added to their own chart stays there.</p>
      </div>

      <h3 className="section-title">History</h3>
      <div className="card">
        <div className="list">
          {events?.map((e) => {
            const [l, cls] = KIND_LABEL[e.kind] ?? [e.kind, 'pill-muted'];
            return (
              <div key={e.id} className="item">
                <div className="row" style={{ justifyContent: 'start', alignItems: 'start' }}><span className={`pill ${cls}`}>{l}</span><span>{e.text}</span></div>
                <span className="muted small">{when(e.at)}</span>
              </div>
            );
          })}
          {events && !events.length && <p className="muted">Nothing yet.</p>}
          {!events && <p className="muted">Loading…</p>}
        </div>
      </div>
    </>
  );
}
