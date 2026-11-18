import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { Ctx } from '../App';
import { ErrorBox, Field, go } from '../ui';
import { initials, relationshipLabel } from '../lib/format';

export function ProfilesScreen({ ctx, onSignOut }: { ctx: Ctx; onSignOut: () => void }) {
  const { me } = ctx;
  const [adding, setAdding] = useState(false);
  const [givenName, setGiven] = useState('');
  const [familyName, setFamily] = useState('');
  const [birthDate, setBirth] = useState('');
  const [relationship, setRel] = useState('child');
  const [authority, setAuthority] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault(); setError(null);
    try {
      const p = await api.post<{ id: string }>('/api/profiles', { givenName, familyName, birthDate, relationship, authorityConfirmed: authority });
      await ctx.reloadMe();
      ctx.setProfileId(p.id);
      ctx.toast(`Added ${givenName}`);
      go('home');
    } catch (err: any) { setError(err.message); }
  }

  return (
    <>
      <p className="muted">Switch between your own record and the people you care for.</p>
      <div className="stack">
        {me.profiles.map((p) => (
          <button key={p.id} className="navrow" aria-pressed={p.id === ctx.profileId} onClick={() => { ctx.setProfileId(p.id); go('home'); }}
            style={p.id === ctx.profileId ? { borderColor: 'var(--coral)' } : undefined}>
            <span className="row" style={{ justifyContent: 'start' }}>
              <span className="avatar">{initials(p.givenName, p.familyName)}</span>
              <span><strong>{p.givenName} {p.familyName}</strong><br /><span className="muted small">{relationshipLabel[p.relationship]}{p.birthDate ? ` · born ${p.birthDate}` : ''}</span></span>
            </span>
            <span className="count">{p.id === ctx.profileId ? 'Viewing' : '›'}</span>
          </button>
        ))}
      </div>

      {!adding ? (
        <button className="btn btn-ghost" onClick={() => setAdding(true)}>+ Add someone you care for</button>
      ) : (
        <form className="card" onSubmit={add}>
          <h2>Add a person</h2>
          <div className="row" style={{ alignItems: 'start' }}>
            <Field label="First name"><input value={givenName} onChange={(e) => setGiven(e.target.value)} required /></Field>
            <Field label="Last name"><input value={familyName} onChange={(e) => setFamily(e.target.value)} /></Field>
          </div>
          <Field label="Date of birth"><input type="date" value={birthDate} onChange={(e) => setBirth(e.target.value)} /></Field>
          <Field label="They are your">
            <select value={relationship} onChange={(e) => setRel(e.target.value)}>
              <option value="child">Child</option><option value="parent">Parent</option><option value="spouse">Spouse</option><option value="other">Someone else I care for</option>
            </select>
          </Field>
          <label className="row small" style={{ justifyContent: 'start', alignItems: 'start' }}>
            <input type="checkbox" checked={authority} onChange={(e) => setAuthority(e.target.checked)} style={{ marginTop: 4 }} />
            <span>I am this person's parent, legal guardian, or have their permission (or a health care power of attorney) to manage their health information.</span>
          </label>
          <ErrorBox error={error} />
          <button className="btn btn-primary">Add person</button>
          <button type="button" className="link-btn" onClick={() => setAdding(false)}>Cancel</button>
        </form>
      )}

      <div className="card">
        <h2>Account</h2>
        <p className="muted small">{me.user.name} · {me.user.email} · {me.user.identityVerified ? 'Identity verified (demo)' : 'Identity not verified'}</p>
        <button className="btn btn-ghost" onClick={onSignOut}>Sign out</button>
      </div>
    </>
  );
}
