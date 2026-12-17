import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Field, Star } from '../ui';
import { Scan } from './Scan';
import { PatientDetail, PatientList, type DeskMe, type DeskPatient } from './Patients';
import { NoteRequests } from './NoteRequests';

type View = 'scan' | 'patients' | 'notes';

function SignIn({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [email, setEmail] = useState('desk@prairievalley.example');
  const [password, setPassword] = useState('risingstar-demo');
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null);
    try { await api.post('/api/desk/login', { email, password }); onDone(); } catch (err: any) { setError(err.message); }
  }
  return (
    <form className="card" onSubmit={submit} style={{ maxWidth: 440 }}>
      <h2>Clinic sign-in</h2>
      <p className="muted small">Sign in to see patients sharing with your clinic, message them, send forms and send updates. Scanning a QR code doesn't need a sign-in.</p>
      <div className="demo-box">Demo front desks (password <code>risingstar-demo</code>): <code>desk@prairievalley.example</code>, <code>desk@regional.example</code>, <code>desk@townfamily.example</code>, <code>desk@lakeside.example</code>, <code>desk@countyer.example</code></div>
      <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></Field>
      <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
      <ErrorBox error={error} />
      <div className="btn-row"><button className="btn btn-primary">Sign in</button><button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

export function Desk() {
  // A phone camera that scans the patient's QR opens /desk#shlink:/… directly.
  const initialLink = useRef<string | null>(location.hash.includes('shlink:/') ? location.hash : null);
  useEffect(() => { if (initialLink.current) history.replaceState(null, '', location.pathname); }, []); // keep the key out of the address bar

  const [me, setMe] = useState<DeskMe | null | undefined>(undefined);
  const [view, setView] = useState<View>('scan');
  const [signingIn, setSigningIn] = useState(false);
  const [patients, setPatients] = useState<DeskPatient[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try { const m = await api.get<DeskMe>('/api/desk/me'); setMe(m); if (!initialLink.current) setView('patients'); }
    catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); else throw e; }
  }, []);
  const loadPatients = useCallback(() => {
    api.get<DeskMe>('/api/desk/me').then(setMe).catch(() => {}); // keeps the note-request count current
    return api.get<{ patients: DeskPatient[] }>('/api/desk/patients').then((r) => setPatients(r.patients)).catch(() => {});
  }, []);
  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => { if (!me) return; loadPatients(); const t = setInterval(loadPatients, 15000); return () => clearInterval(t); }, [!!me, loadPatients]);

  const signOut = async () => { await api.post('/api/desk/logout'); setMe(null); setPatients(null); setOpen(null); setView('scan'); };
  const waiting = patients?.reduce((n, p) => n + (p.newItems ? 1 : 0) + p.unreadMessages, 0) ?? 0;

  return (
    <div className="desk">
      <header className="desk-head">
        <div className="brand"><Star size={34} /><span style={{ fontSize: 22 }}>Rising<b>Star</b> <span className="muted" style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 15 }}>{me ? me.clinic.name : 'Front desk'}</span></span></div>
        <div className="row no-print" style={{ gap: 12 }}>
          <span className="pill pill-warn">Prototype · fictional data</span>
          {me ? <button className="link-btn small" onClick={signOut}>Sign out {me.user.name}</button>
            : me === null && !signingIn && <button className="btn btn-ghost btn-sm" onClick={() => setSigningIn(true)}>Clinic sign-in</button>}
        </div>
      </header>

      <nav className="desk-tabs no-print" role="tablist" aria-label="Front desk">
        <button role="tab" aria-selected={view === 'scan'} onClick={() => setView('scan')}>Scan QR code</button>
        <button role="tab" aria-selected={view === 'patients'} onClick={() => { setView('patients'); if (!me) setSigningIn(true); }}>
          Patients{patients ? ` (${patients.length})` : ''} <Badge n={waiting} label="patients with updates or messages" />
        </button>
        <button role="tab" aria-selected={view === 'notes'} onClick={() => { setView('notes'); if (!me) setSigningIn(true); }}>
          Note requests <Badge n={me?.pendingNoteRequests ?? 0} label="note requests waiting" />
        </button>
      </nav>

      {signingIn && !me && <SignIn onDone={() => { setSigningIn(false); loadMe(); setView('patients'); }} onCancel={() => { setSigningIn(false); setView('scan'); }} />}

      {me !== undefined && (
        <div hidden={view !== 'scan'}>
          <Scan staffLabel={me ? `${me.user.name}, ${me.clinic.name}` : null} initialLink={initialLink.current} onOpened={() => me && loadPatients()} />
        </div>
      )}
      {view === 'patients' && me && (open
        ? <PatientDetail me={me} profileId={open} onBack={() => { setOpen(null); loadPatients(); }} onChanged={loadPatients} />
        : <PatientList patients={patients} onOpen={setOpen} />)}
      {view === 'notes' && me && <NoteRequests onChanged={loadPatients} />}
      {view !== 'scan' && me === null && !signingIn && <div className="card"><p className="muted">Sign in to see patients sharing with your clinic and requests to read your notes.</p></div>}
    </div>
  );
}
