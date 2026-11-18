import { useEffect, useState } from 'react';
import { api, type ActivityEvent, type HealthRecord, type Share } from '../api';
import type { Ctx } from '../App';
import { go } from '../ui';
import { timeLeft, when } from '../lib/format';

export function HomeScreen({ ctx }: { ctx: Ctx }) {
  const { profileId, me } = ctx;
  const profile = me.profiles.find((p) => p.id === profileId)!;
  const [shares, setShares] = useState<Share[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [record, setRecord] = useState<HealthRecord | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    api.get<{ shares: Share[] }>(`/api/profiles/${profileId}/shares`).then((r) => setShares(r.shares));
    api.get<{ events: ActivityEvent[] }>(`/api/profiles/${profileId}/events`).then((r) => setEvents(r.events.slice(0, 4)));
    api.get<HealthRecord>(`/api/profiles/${profileId}/record`).then(setRecord);
  }, [profileId]);

  const active = shares.filter((s) => s.active && !s.isCard);
  const count = record?.categories.reduce((n, c) => n + c.items.length, 0) ?? 0;

  async function verify() {
    setVerifying(true);
    await api.post('/api/me/verify-identity');
    await ctx.reloadMe();
    ctx.toast('Identity verified (demo)');
  }

  return (
    <>
      <section className="stack" style={{ gap: 6 }}>
        <p className="eyebrow">{profile.relationship === 'self' ? 'Welcome back' : 'Caregiver view'}</p>
        <h2 style={{ fontSize: 26 }}>{profile.relationship === 'self' ? `Hi, ${profile.givenName}.` : `${profile.givenName}'s record`}</h2>
        <p className="muted">{count} item{count === 1 ? '' : 's'} from {record?.sources.length ?? 0} provider{record?.sources.length === 1 ? '' : 's'}, plus anything you added.</p>
      </section>

      {!me.user.identityVerified && (
        <div className="card">
          <h2>Verify your identity</h2>
          <p className="muted">Clinics trust records more when your identity is verified. In the real app this uses a service like CLEAR or ID.me; here it is a stand-in.</p>
          <button className="btn btn-ghost" onClick={verify} disabled={verifying}>Verify (demo)</button>
        </div>
      )}

      <button className="btn btn-primary btn-big" onClick={() => go('share')}>Share at check-in</button>

      {active.length > 0 && (
        <div className="card">
          <h2>Active shares</h2>
          <div className="list">
            {active.map((s) => (
              <a key={s.id} className="item" href="#/share" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="row"><strong>{s.facility}</strong><span className={`pill ${s.firstOpenedAt ? 'pill-good' : 'pill-muted'}`}>{s.firstOpenedAt ? 'Opened' : 'Not opened yet'}</span></div>
                <span className="muted small">{timeLeft(s.expiresAt)}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="stack">
        <a className="navrow" href="#/record"><strong>View your record</strong><span className="count">{count} items ›</span></a>
        <a className="navrow" href="#/add"><strong>Add or import information</strong><span className="count">›</span></a>
        <a className="navrow" href="#/card"><strong>Wallet card for emergencies</strong><span className="count">›</span></a>
        <a className="navrow" href="#/profiles"><strong>People you manage</strong><span className="count">{me.profiles.length} ›</span></a>
      </div>

      <div className="card">
        <div className="row"><h2>Recent activity</h2><a href="#/activity" className="small">See all</a></div>
        <div className="list">
          {events.map((e) => (
            <div key={e.id} className="item"><span>{e.text}</span><span className="muted small">{when(e.at)}</span></div>
          ))}
          {!events.length && <p className="muted">Nothing yet.</p>}
        </div>
      </div>
    </>
  );
}
