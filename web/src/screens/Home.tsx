import { useEffect, useState } from 'react';
import { api, type ActivityEvent, type HealthRecord, type Share } from '../api';
import type { Ctx } from '../App';
import { Badge, ViewOnlyNote, go } from '../ui';
import { canEdit, relationshipLabel, timeLeft, when } from '../lib/format';

export function HomeScreen({ ctx }: { ctx: Ctx }) {
  const { profileId, me, profile } = ctx;
  const [shares, setShares] = useState<Share[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [record, setRecord] = useState<HealthRecord | null>(null);
  const [verifying, setVerifying] = useState(false);
  const isSelf = profile.access === 'owner' && profile.relationship === 'self';
  const edit = canEdit(profile.access);

  useEffect(() => {
    api.get<{ shares: Share[] }>(`/api/profiles/${profileId}/shares`).then((r) => setShares(r.shares));
    api.get<{ events: ActivityEvent[] }>(`/api/profiles/${profileId}/events`).then((r) => setEvents(r.events.slice(0, 4)));
    api.get<HealthRecord>(`/api/profiles/${profileId}/record`).then(setRecord);
  }, [profileId]);

  const active = shares.filter((s) => s.active && !s.isCard);
  const count = record?.categories.reduce((n, c) => n + c.items.length, 0) ?? 0;
  const b = profile.badges;
  const inbox = b.unreadMessages + b.formsToSign + b.updatesToReview;

  async function verify() {
    setVerifying(true);
    await api.post('/api/me/verify-identity');
    await ctx.reloadMe();
    ctx.toast('Identity verified (demo)');
  }

  return (
    <>
      <section className="stack" style={{ gap: 6 }}>
        <p className="eyebrow">{isSelf ? 'Welcome back' : `${relationshipLabel[profile.relationship] ?? 'Caregiver view'} · ${profile.access === 'view' ? 'view only' : 'you can manage'}`}</p>
        <h2 style={{ fontSize: 26 }}>{isSelf ? `Hi, ${profile.givenName}.` : `${profile.givenName}'s record`}</h2>
        <p className="muted">{count} item{count === 1 ? '' : 's'} from {record?.sources.length ?? 0} provider{record?.sources.length === 1 ? '' : 's'}, plus anything added by hand.</p>
      </section>

      {me.pendingConnections > 0 && (
        <a className="navrow" href="#/people" style={{ borderColor: 'var(--coral)' }}>
          <strong>{me.pendingConnections} caregiver request{me.pendingConnections === 1 ? '' : 's'} waiting for you</strong>
          <span className="count">Review ›</span>
        </a>
      )}

      {isSelf && !me.user.identityVerified && (
        <div className="card">
          <h2>Verify your identity</h2>
          <p className="muted">Clinics trust records more when your identity is verified. In the real app this uses a service like CLEAR or ID.me; here it is a stand-in.</p>
          <button className="btn btn-ghost" onClick={verify} disabled={verifying}>Verify (demo)</button>
        </div>
      )}

      {profile.access === 'view' && <ViewOnlyNote name={profile.givenName} />}
      {edit && <button className="btn btn-primary btn-big" onClick={() => go('share')}>Share at check-in</button>}

      {inbox > 0 && (
        <a className="navrow" href="#/inbox">
          <span className="stack" style={{ gap: 2 }}>
            <strong>Inbox</strong>
            <span className="muted small">
              {[b.formsToSign && `${b.formsToSign} form${b.formsToSign === 1 ? '' : 's'} to sign`,
                b.updatesToReview && `${b.updatesToReview} update${b.updatesToReview === 1 ? '' : 's'} to review`,
                b.unreadMessages && `${b.unreadMessages} new message${b.unreadMessages === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="count"><Badge n={inbox} /> ›</span>
        </a>
      )}

      {active.length > 0 && (
        <div className="card">
          <div className="row"><h2>Sharing with</h2><a href="#/activity" className="small">Manage</a></div>
          <div className="list">
            {active.map((s) => (
              <a key={s.id} className="item" href="#/activity" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div className="row"><strong>{s.facility}</strong><span className={`pill ${s.firstOpenedAt ? 'pill-good' : 'pill-muted'}`}>{s.firstOpenedAt ? 'Opened' : 'Not opened yet'}</span></div>
                <span className="muted small">{timeLeft(s.expiresAt)}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="stack">
        <a className="navrow" href="#/record"><strong>View the record</strong><span className="count">{count} items ›</span></a>
        {edit && <a className="navrow" href="#/add"><strong>Add or import information</strong><span className="count">›</span></a>}
        <a className="navrow" href="#/card"><strong>Wallet card for emergencies</strong><span className="count">›</span></a>
        <a className="navrow" href="#/people"><strong>People and caregivers</strong><span className="count">{me.profiles.length} ›</span></a>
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
