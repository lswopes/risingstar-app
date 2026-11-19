import { useEffect, useState, type FormEvent } from 'react';
import { api, type Connections } from '../api';
import type { Ctx } from '../App';
import { Badge, ErrorBox, Field, go } from '../ui';
import { accessLabel, initials, relationshipLabel, shortDate } from '../lib/format';

type Panel = null | 'child' | 'connect' | 'caregiver';

const LevelPicker = ({ value, onChange, name }: { value: string; onChange: (v: 'view' | 'full') => void; name: string }) => (
  <div className="choice-list" role="radiogroup" aria-label="Access level">
    <label><input type="radio" name={name} checked={value === 'view'} onChange={() => onChange('view')} /><span><strong>View only</strong><br /><span className="muted small">Can see the record and activity.</span></span></label>
    <label><input type="radio" name={name} checked={value === 'full'} onChange={() => onChange('full')} /><span><strong>Full access</strong><br /><span className="muted small">Can also add information, share with clinics, message clinics and sign forms.</span></span></label>
  </div>
);

export function PeopleScreen({ ctx, onSignOut }: { ctx: Ctx; onSignOut: () => void }) {
  const { me } = ctx;
  const [conn, setConn] = useState<Connections | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState<string | null>(null);
  const [approveLevel, setApproveLevel] = useState<Record<string, 'view' | 'full'>>({});

  // Child form
  const [given, setGiven] = useState(''); const [family, setFamily] = useState(''); const [birth, setBirth] = useState(''); const [authority, setAuthority] = useState(false);
  // Connect / caregiver forms
  const [email, setEmail] = useState(''); const [rel, setRel] = useState('parent'); const [level, setLevel] = useState<'view' | 'full'>('view');
  const ownedProfiles = me.profiles.filter((p) => p.access === 'owner');
  const [cgProfile, setCgProfile] = useState(ownedProfiles[0]?.id ?? '');

  const load = () => api.get<Connections>('/api/connections').then(setConn);
  useEffect(() => { load(); }, []);

  const open = (p: Panel) => { setPanel(panel === p ? null : p); setError(null); setEmail(''); setRel(p === 'caregiver' ? 'spouse' : 'parent'); setLevel('view'); };
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setError(null);
    try { await fn(); ctx.toast(done); setPanel(null); await Promise.all([load(), ctx.reloadMe()]); } catch (e: any) { setError(e.message); }
  };

  const addChild = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const p = await api.post<{ id: string }>('/api/profiles/child', { givenName: given, familyName: family, birthDate: birth, authorityConfirmed: authority });
      ctx.setProfileId(p.id);
      setGiven(''); setFamily(''); setBirth(''); setAuthority(false);
      go('home');
    }, `Added ${given}`);
  };
  const connect = (e: FormEvent) => { e.preventDefault(); run(() => api.post('/api/connections/request', { email, relationship: rel }), 'Request sent. They need to approve it in their RisingStar app.'); };
  const invite = (e: FormEvent) => { e.preventDefault(); run(() => api.post(`/api/profiles/${cgProfile}/caregivers`, { email, level, relationship: rel }), 'Invitation sent'); };

  const approve = (id: string) => run(() => api.post(`/api/connections/${id}/approve`, { level: approveLevel[id] ?? 'view' }), 'Access approved');
  const decline = (id: string) => run(() => api.post(`/api/connections/${id}/decline`), 'Declined');
  const accept = (id: string) => run(() => api.post(`/api/connections/${id}/accept`), 'You are now a caregiver on this record');
  const remove = (id: string, msg: string) => run(() => api.post(`/api/connections/${id}/remove`), msg);
  const changeLevel = (id: string, l: string) => run(() => api.post(`/api/connections/${id}/level`, { level: l }), 'Access updated');

  const waiting = (conn?.requestsToApprove.length ?? 0) + (conn?.invitesToAccept.length ?? 0);
  const myCaregivers = conn?.caregivers ?? [];
  const connectedTo = me.profiles.filter((p) => p.access !== 'owner');

  return (
    <>
      <ErrorBox error={panel ? null : error} />

      {waiting > 0 && conn && (
        <div className="card" style={{ borderColor: 'var(--coral)' }}>
          <h2>Waiting for you</h2>
          <div className="list">
            {conn.requestsToApprove.map((r) => (
              <div key={r.id} className="item">
                <strong>{r.fromName} wants access to your record</strong>
                <span className="muted small">{r.fromEmail} · says you are their {r.relationship} · {shortDate(r.createdAt)}</span>
                <p className="small" style={{ margin: '6px 0' }}>Choose what they can do. You can change or remove this any time.</p>
                <LevelPicker name={`lvl-${r.id}`} value={approveLevel[r.id] ?? 'view'} onChange={(v) => setApproveLevel({ ...approveLevel, [r.id]: v })} />
                <div className="btn-row" style={{ marginTop: 8 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => approve(r.id)}>Approve</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => decline(r.id)}>Decline</button>
                </div>
              </div>
            ))}
            {conn.invitesToAccept.map((r) => (
              <div key={r.id} className="item">
                <strong>{r.fromName} invited you to be a caregiver for {r.personName}</strong>
                <span className="muted small">{r.level === 'full' ? 'Full access' : 'View only'} · {shortDate(r.createdAt)}</span>
                <div className="btn-row" style={{ marginTop: 8 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => accept(r.id)}>Accept</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => decline(r.id)}>Decline</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <h3 className="section-title">Records you can open</h3>
      <div className="stack">
        {me.profiles.map((p) => {
          const n = p.badges.unreadMessages + p.badges.formsToSign + p.badges.updatesToReview;
          return (
            <button key={p.id} className="navrow" aria-pressed={p.id === ctx.profileId} onClick={() => { ctx.setProfileId(p.id); go('home'); }}
              style={p.id === ctx.profileId ? { borderColor: 'var(--coral)' } : undefined}>
              <span className="row" style={{ justifyContent: 'start' }}>
                <span className="avatar">{initials(p.givenName, p.familyName)}</span>
                <span>
                  <strong>{p.givenName} {p.familyName}</strong><br />
                  <span className="muted small">
                    {p.access === 'owner' ? (p.relationship === 'self' ? 'You' : 'Your child · you manage this record') : `${relationshipLabel[p.relationship] ?? 'Connected'} · ${accessLabel(p.access)}`}
                  </span>
                </span>
              </span>
              <span className="count">{n > 0 && <Badge n={n} />} {p.id === ctx.profileId ? 'Viewing' : '›'}</span>
            </button>
          );
        })}
      </div>

      <h3 className="section-title">Add someone</h3>
      <div className="stack">
        <button className="navrow" aria-expanded={panel === 'child'} onClick={() => open('child')}>
          <span><strong>Add a child</strong><br /><span className="muted small">Under 18. You manage their record as parent or guardian.</span></span><span className="count">{panel === 'child' ? '▴' : '▾'}</span>
        </button>
        {panel === 'child' && (
          <form className="card" onSubmit={addChild}>
            <div className="row" style={{ alignItems: 'start' }}>
              <Field label="First name"><input value={given} onChange={(e) => setGiven(e.target.value)} required /></Field>
              <Field label="Last name"><input value={family} onChange={(e) => setFamily(e.target.value)} /></Field>
            </div>
            <Field label="Date of birth"><input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} required /></Field>
            <label className="row small" style={{ justifyContent: 'start', alignItems: 'start' }}>
              <input type="checkbox" checked={authority} onChange={(e) => setAuthority(e.target.checked)} style={{ marginTop: 4 }} />
              <span>I am this child's parent or legal guardian.</span>
            </label>
            <ErrorBox error={error} />
            <button className="btn btn-primary">Add child</button>
          </form>
        )}

        <button className="navrow" aria-expanded={panel === 'connect'} onClick={() => open('connect')}>
          <span><strong>Connect to an adult's account</strong><br /><span className="muted small">A parent, spouse or anyone 18+. They approve it first.</span></span><span className="count">{panel === 'connect' ? '▴' : '▾'}</span>
        </button>
        {panel === 'connect' && (
          <form className="card" onSubmit={connect}>
            <p className="muted small">We'll send a request to their RisingStar account. Nothing is shared until they approve it, and they choose whether you can view or manage their record.</p>
            <Field label="Their email address"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="ruth@example.com" /></Field>
            <Field label="They are your">
              <select value={rel} onChange={(e) => setRel(e.target.value)}>
                <option value="parent">Parent</option><option value="spouse">Spouse or partner</option><option value="child">Adult child</option><option value="sibling">Sibling</option><option value="other">Someone else I care for</option>
              </select>
            </Field>
            <ErrorBox error={error} />
            <button className="btn btn-primary">Send request</button>
          </form>
        )}

        {ownedProfiles.length > 0 && <>
          <button className="navrow" aria-expanded={panel === 'caregiver'} onClick={() => open('caregiver')}>
            <span><strong>Add a caregiver</strong><br /><span className="muted small">Give someone you trust access to your record (or your child's).</span></span><span className="count">{panel === 'caregiver' ? '▴' : '▾'}</span>
          </button>
          {panel === 'caregiver' && (
            <form className="card" onSubmit={invite}>
              {ownedProfiles.length > 1 && (
                <Field label="Whose record">
                  <select value={cgProfile} onChange={(e) => setCgProfile(e.target.value)}>
                    {ownedProfiles.map((p) => <option key={p.id} value={p.id}>{p.relationship === 'self' ? `Mine (${p.givenName})` : `${p.givenName}'s`}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Caregiver's email address"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
              {ownedProfiles.find((p) => p.id === cgProfile)?.relationship === 'self' && (
                <Field label="They are your">
                  <select value={rel} onChange={(e) => setRel(e.target.value)}>
                    <option value="spouse">Spouse or partner</option><option value="child">Adult child</option><option value="parent">Parent</option><option value="sibling">Sibling</option><option value="other">Someone else</option>
                  </select>
                </Field>
              )}
              <LevelPicker name="cg-level" value={level} onChange={setLevel} />
              <p className="muted small">They'll need a RisingStar account with this email to accept. You can change or remove their access any time.</p>
              <ErrorBox error={error} />
              <button className="btn btn-primary">Send invitation</button>
            </form>
          )}
        </>}
      </div>

      {(myCaregivers.length > 0 || (conn?.sentRequests.length ?? 0) > 0 || connectedTo.length > 0) && <h3 className="section-title">Caregivers and connections</h3>}

      {myCaregivers.length > 0 && (
        <div className="card">
          <h2>People with access to your records</h2>
          <div className="list">
            {myCaregivers.map((c) => (
              <div key={c.id} className="item">
                <div className="row">
                  <span><strong>{c.name ?? c.email}</strong><br /><span className="muted small">{c.personName}'s record · {c.status === 'pending' ? 'Invitation not accepted yet' : `since ${shortDate(c.createdAt)}`}</span></span>
                  <select aria-label={`Access level for ${c.name ?? c.email}`} value={c.level} onChange={(e) => changeLevel(c.id, e.target.value)} style={{ width: 'auto', padding: '6px 8px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface)' }}>
                    <option value="view">View only</option><option value="full">Full access</option>
                  </select>
                </div>
                <button className="link-btn small" style={{ justifySelf: 'start' }} onClick={() => remove(c.id, c.status === 'pending' ? 'Invitation cancelled' : 'Access removed')}>
                  {c.status === 'pending' ? 'Cancel invitation' : 'Remove access'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {conn && conn.sentRequests.length > 0 && (
        <div className="card">
          <h2>Requests you sent</h2>
          <div className="list">
            {conn.sentRequests.map((r) => (
              <div key={r.id} className="item">
                <div className="row"><span>{r.toEmail}</span><span className="pill pill-muted">Waiting for approval</span></div>
                <button className="link-btn small" style={{ justifySelf: 'start' }} onClick={() => remove(r.id, 'Request withdrawn')}>Withdraw</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {connectedTo.length > 0 && (
        <div className="card">
          <h2>Records you help with</h2>
          <p className="muted small">Access to these records was given to you by their owners.</p>
          <div className="list">
            {connectedTo.map((p) => (
              <div key={p.id} className="item">
                <div className="row"><strong>{p.givenName} {p.familyName}</strong><span className="pill pill-muted">{accessLabel(p.access)}</span></div>
                {p.ownerName && p.ownerName !== `${p.givenName} ${p.familyName}` && <span className="muted small">Managed by {p.ownerName}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <h2>Your account</h2>
        <p className="muted small">{me.user.name} · {me.user.email} · {me.user.identityVerified ? 'Identity verified (demo)' : 'Identity not verified'}</p>
        <button className="btn btn-ghost" onClick={onSignOut}>Sign out</button>
      </div>
    </>
  );
}
