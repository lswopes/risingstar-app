import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox } from '../ui';
import { when } from '../lib/format';

interface NoteRequest {
  id: string; status: 'pending' | 'released' | 'declined';
  patient: { name: string; birthDate: string | null }; requestedBy: string; requestedByRole: string;
  requestedAt: string; respondedAt: string | null; respondedBy: string | null; reason: string | null;
  note: { title: string; type: string; date: string; author: string | null; source: string; text: string };
}

function hoursSince(iso: string) {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3600e3);
  return h < 1 ? 'less than an hour' : h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.floor(h / 24)} days`;
}

function RequestCard({ q, onDone }: { q: NoteRequest; onDone: () => void }) {
  const [showNote, setShowNote] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const respond = async (decision: 'release' | 'decline') => {
    setError(null);
    try { await api.post(`/api/desk/note-requests/${q.id}/${decision}`, decision === 'decline' ? { reason } : {}); onDone(); }
    catch (e: any) { setError(e.message); }
  };
  return (
    <div className="card" style={q.status === 'pending' ? { borderColor: 'var(--coral)' } : undefined}>
      <div className="row" style={{ alignItems: 'start' }}>
        <div className="stack" style={{ gap: 2 }}>
          <strong style={{ fontSize: 17 }}>{q.patient.name}{q.patient.birthDate ? <span className="muted small"> · born {q.patient.birthDate}</span> : null}</strong>
          <span className="small">{q.note.title} · {q.note.date}{q.note.author ? ` · ${q.note.author}` : ''}</span>
          <span className="muted small">Asked by {q.requestedBy} ({q.requestedByRole}) · {when(q.requestedAt)}{q.status === 'pending' ? ` · waiting ${hoursSince(q.requestedAt)}` : ''}</span>
        </div>
        <span className={`pill ${q.status === 'pending' ? 'pill-warn' : q.status === 'released' ? 'pill-good' : 'pill-muted'}`}>
          {q.status === 'pending' ? 'Waiting for you' : q.status === 'released' ? 'Released' : 'Declined'}
        </span>
      </div>
      <button className="link-btn small" style={{ justifySelf: 'start' }} onClick={() => setShowNote(!showNote)} aria-expanded={showNote}>{showNote ? 'Hide note' : 'Show note'}</button>
      {showNote && <div className="note-text">{q.note.text || 'This note has no text content.'}</div>}
      {q.status !== 'pending' && (
        <span className="muted small">{q.status === 'released' ? 'Released' : 'Declined'} by {q.respondedBy} · {when(q.respondedAt!)}{q.reason ? ` · “${q.reason}”` : ''}</span>
      )}
      {q.status === 'pending' && !declining && (
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={() => respond('release')}>Release to patient</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setDeclining(true)}>Decline…</button>
        </div>
      )}
      {q.status === 'pending' && declining && (
        <div className="stack">
          <label className="field-label" htmlFor={`why-${q.id}`}>Reason the patient will see</label>
          <textarea id={`why-${q.id}`} className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Please schedule a visit so the doctor can go over this note with you." />
          <div className="btn-row">
            <button className="btn btn-danger btn-sm" onClick={() => respond('decline')}>Decline request</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setDeclining(false)}>Cancel</button>
          </div>
        </div>
      )}
      <ErrorBox error={error} />
    </div>
  );
}

export function NoteRequests({ onChanged }: { onChanged: () => void }) {
  const [requests, setRequests] = useState<NoteRequest[] | null>(null);
  const load = () => api.get<{ requests: NoteRequest[] }>('/api/desk/note-requests').then((r) => setRequests(r.requests));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  if (!requests) return <p className="muted">Loading…</p>;
  const pending = requests.filter((q) => q.status === 'pending');
  const done = requests.filter((q) => q.status !== 'pending');
  const after = () => { load(); onChanged(); };
  return (
    <div className="stack">
      <div className="card">
        <h2>Patients asking to read your notes</h2>
        <p className="muted small">These provider notes were written at your clinic. Patients can see that a note exists, but can only read it once you release it. Patients have a legal right to their records, so answer promptly; a decline needs a reason the patient will see.</p>
      </div>
      {!pending.length && <div className="card"><p className="muted">No requests waiting.</p></div>}
      {pending.map((q) => <RequestCard key={q.id} q={q} onDone={after} />)}
      {done.length > 0 && <h3 className="section-title">Answered</h3>}
      {done.map((q) => <RequestCard key={q.id} q={q} onDone={after} />)}
    </div>
  );
}
