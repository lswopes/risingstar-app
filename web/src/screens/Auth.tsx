import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Star } from '../ui';

export function AuthScreen({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('dana@example.com');
  const [password, setPassword] = useState('risingstar-demo');
  const [name, setName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === 'login') await api.post('/api/auth/login', { email, password });
      else await api.post('/api/auth/register', { name, email, password, birthDate });
      onDone();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const switchTo = (m: 'login' | 'register') => {
    setMode(m); setError(null);
    if (m === 'register') { setEmail(''); setPassword(''); } else { setEmail('dana@example.com'); setPassword('risingstar-demo'); }
  };

  return (
    <div className="auth">
      <div className="brand"><Star /><span>Rising<b>Star</b></span></div>
      <h1 style={{ fontSize: 30 }}>{mode === 'login' ? 'Your health record, ready at every check-in.' : 'Create your account'}</h1>
      {mode === 'login' && (
        <div className="demo-box">
          This is a prototype with fictional data. The demo account is filled in for you:<br />
          <code>dana@example.com</code> / <code>risingstar-demo</code>
        </div>
      )}
      <form className="stack" onSubmit={submit}>
        {mode === 'register' && (
          <>
            <Field label="Full name"><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></Field>
            <Field label="Date of birth"><input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} /></Field>
          </>
        )}
        <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></Field>
        <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} required /></Field>
        <ErrorBox error={error} />
        <button className="btn btn-primary btn-big" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
      <p className="muted" style={{ textAlign: 'center' }}>
        {mode === 'login'
          ? <>New here? <button className="link-btn" onClick={() => switchTo('register')}>Create an account</button></>
          : <>Already have an account? <button className="link-btn" onClick={() => switchTo('login')}>Sign in</button></>}
      </p>
      <p className="muted small" style={{ textAlign: 'center' }}>Front desk staff: open the <a href="/desk">check-in console</a>.</p>
    </div>
  );
}
