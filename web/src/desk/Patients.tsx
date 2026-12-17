import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type FormSummary, type InboundItem, type Message } from '../api';
import { Badge, ErrorBox, Field } from '../ui';
import { timeLeft, when } from '../lib/format';
import { RecordReview, splitBundle } from './RecordReview';

export interface DeskPatient {
  profileId: string; name: string; givenName: string; familyName: string; birthDate: string | null; categories: string[];
  expiresAt: string | null; sharingSince: string; lastPulledAt: string | null; newItems: number; unreadMessages: number; formsWaiting: number;
}
export interface DeskMe { user: { name: string; email: string }; clinic: { id: string; name: string }; pendingNoteRequests: number; templates: { id: string; title: string; summary: string }[] }

const CATEGORY_LABEL: Record<string, string> = {
  medications: 'Medications', allergies: 'Allergies', conditions: 'Conditions', labs: 'Lab results', vitals: 'Vital signs',
  immunizations: 'Immunizations', procedures: 'Procedures', insurance: 'Insurance', summaries: 'Visit summaries', notes: 'Provider notes'
};

export function PatientList({ patients, onOpen }: { patients: DeskPatient[] | null; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  if (!patients) return <p className="muted">Loading…</p>;
  const shown = patients.filter((p) => `${p.name} ${p.birthDate ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="stack">
      <div className="card">
        <h2>Patients sharing with your clinic</h2>
        <p className="muted small">Only patients who are currently sharing appear here. When a patient stops sharing or the share ends, they disappear and you can no longer message them or see updates.</p>
        {patients.length > 4 && <Field label="Find a patient"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or date of birth" /></Field>}
      </div>
      {!patients.length && <div className="card"><p className="muted">No patients are sharing with your clinic right now.</p></div>}
      {shown.map((p) => (
        <button key={p.profileId} className="navrow" onClick={() => onOpen(p.profileId)} aria-label={`Open ${p.name}`}>
          <span className="stack" style={{ gap: 2 }}>
            <strong style={{ fontSize: 17 }}>{p.name}</strong>
            <span className="muted small">{p.birthDate ? `Born ${p.birthDate} · ` : ''}Sharing since {new Date(p.sharingSince).toLocaleDateString()} · {timeLeft(p.expiresAt)}</span>
          </span>
          <span className="desk-flags">
            {p.newItems > 0 && <span className="pill pill-coral">{p.newItems} new to upload</span>}
            {p.unreadMessages > 0 && <span className="pill pill-good">{p.unreadMessages} new message{p.unreadMessages === 1 ? '' : 's'}</span>}
            {p.formsWaiting > 0 && <span className="pill pill-muted">{p.formsWaiting} form{p.formsWaiting === 1 ? '' : 's'} unsigned</span>}
            {!p.newItems && !p.unreadMessages && !p.formsWaiting && <span className="muted small">Up to date</span>}
            <span className="count">›</span>
          </span>
        </button>
      ))}
    </div>
  );
}

type Tab = 'record' | 'messages' | 'forms' | 'send';

interface Detail {
  patient: DeskPatient; bundle: any; newEntries: string[]; lastPulledAt: string | null;
  messages: Message[]; forms: FormSummary[]; sent: InboundItem[];
}

export function PatientDetail({ me, profileId, onBack, onChanged }: { me: DeskMe; profileId: string; onBack: () => void; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [gone, setGone] = useState(false);
  const [tab, setTab] = useState<Tab>('record');
  const [version, setVersion] = useState(0);

  const load = async (fresh = false) => {
    try {
      const next = await api.get<Detail>(`/api/desk/patients/${profileId}`);
      setD(next);
      if (fresh) setVersion((v) => v + 1);
    } catch (e) { if (e instanceof ApiError && e.status === 404) setGone(true); else throw e; }
  };
  useEffect(() => { load(true); }, [profileId]);
  // Keep messages and form status current while the screen is open.
  useEffect(() => { const t = setInterval(() => load(false), 10000); return () => clearInterval(t); }, [profileId]);
  useEffect(() => {
    if (tab === 'messages' && d?.patient.unreadMessages) api.post(`/api/desk/patients/${profileId}/read`).then(() => { load(false); onChanged(); });
  }, [tab, d?.patient.unreadMessages]);

  if (gone) return (
    <div className="card">
      <h2>No longer sharing</h2>
      <p className="muted">This patient stopped sharing with your clinic, or the share ended. You can't see their record, message them or send forms until they share again.</p>
      <button className="btn btn-ghost" onClick={onBack}>Back to patients</button>
    </div>
  );
  if (!d) return <p className="muted">Loading…</p>;

  const p = d.patient;
  const { patientEntry, entries } = splitBundle([d.bundle]);
  const tabs: [Tab, string, number][] = [['record', 'Record', p.newItems], ['messages', 'Messages', p.unreadMessages], ['forms', 'Consent forms', 0], ['send', 'Send to patient', 0]];

  return (
    <div className="stack">
      <button className="link-btn no-print" style={{ justifySelf: 'start' }} onClick={onBack}>‹ All patients</button>
      <div className="card patient">
        <p className="eyebrow">Sharing with {me.clinic.name}</p>
        <h2>{p.name}</h2>
        <p className="muted">{p.birthDate ? `Born ${p.birthDate} · ` : ''}{timeLeft(p.expiresAt)}{p.lastPulledAt ? ` · last downloaded ${when(p.lastPulledAt)}` : ' · not downloaded yet'}</p>
        <p className="small">Sharing: {p.categories.map((c) => CATEGORY_LABEL[c] ?? c).join(', ')}</p>
      </div>

      <div className="desk-tabs no-print" role="tablist">
        {tabs.map(([id, label, n]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label} <Badge n={n} /></button>
        ))}
      </div>

      {tab === 'record' && (
        <RecordReview key={version} patientEntry={patientEntry} entries={entries} receiver={`${me.user.name}, ${me.clinic.name}`}
          newUrls={new Set(d.newEntries)}
          onExported={() => api.post(`/api/desk/patients/${profileId}/pulled`).then(() => { load(false); onChanged(); })}
          extraActions={d.newEntries.length > 0 && (
            <button className="btn btn-ghost" onClick={() => api.post(`/api/desk/patients/${profileId}/pulled`).then(() => { load(true); onChanged(); })}>Mark new items as added</button>
          )} />
      )}
      {tab === 'messages' && <DeskMessages me={me} profileId={profileId} name={p.givenName} messages={d.messages} onSent={() => load(false)} />}
      {tab === 'forms' && <DeskForms me={me} profileId={profileId} forms={d.forms} onSent={() => { load(false); onChanged(); }} />}
      {tab === 'send' && <DeskSend profileId={profileId} name={p.givenName} sent={d.sent} onSent={() => load(false)} />}
    </div>
  );
}

function DeskMessages({ me, profileId, name, messages, onSent }: { me: DeskMe; profileId: string; name: string; messages: Message[]; onSent: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [messages.length]);
  async function send(e: FormEvent) {
    e.preventDefault(); setError(null);
    try { await api.post(`/api/desk/patients/${profileId}/messages`, { body: text }); setText(''); onSent(); } catch (err: any) { setError(err.message); }
  }
  return (
    <div className="card">
      <h2>Messages with {name}</h2>
      <div className="thread">
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.sender === 'clinic' ? 'me' : 'them'}`}>
            <span>{m.body}</span>
            <span className="meta">{m.senderName} · {when(m.createdAt)}{m.sender === 'clinic' && m.readAt ? ' · read' : ''}</span>
          </div>
        ))}
        {!messages.length && <p className="muted">No messages yet.</p>}
        <div ref={end} />
      </div>
      <form className="compose" onSubmit={send}>
        <textarea className="input" aria-label={`Message to ${name}`} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Message ${name} as ${me.user.name}`} maxLength={2000} />
        <button className="btn btn-primary" disabled={!text.trim()}>Send</button>
      </form>
      <ErrorBox error={error} />
      <p className="muted small">The patient gets this in the Inbox of their RisingStar app. Don't use messages for urgent results; call the patient.</p>
    </div>
  );
}

function DeskForms({ me, profileId, forms, onSent }: { me: DeskMe; profileId: string; forms: FormSummary[]; onSent: () => void }) {
  const [templateId, setTemplateId] = useState(me.templates[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  async function send(e: FormEvent) {
    e.preventDefault(); setError(null); setNotice(null);
    try { await api.post(`/api/desk/patients/${profileId}/forms`, { templateId }); setNotice('Sent. The patient can fill it in and sign from their app.'); onSent(); }
    catch (err: any) { setError(err.message); }
  }
  return (
    <>
      <form className="card" onSubmit={send}>
        <h2>Send a form to sign</h2>
        <Field label="Form">
          <select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            {me.templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </Field>
        <p className="muted small">{me.templates.find((t) => t.id === templateId)?.summary}</p>
        <ErrorBox error={error} />
        {notice && <div className="notice">{notice}</div>}
        <button className="btn btn-primary">Send form</button>
      </form>
      <div className="card">
        <h2>Forms for this patient</h2>
        <div className="list">
          {forms.map((f) => (
            <div key={f.id} className="item">
              <div className="row">
                <strong>{f.title}</strong>
                <span className={`pill ${f.status === 'signed' ? 'pill-good' : 'pill-warn'}`}>{f.status === 'signed' ? 'Signed' : 'Waiting for patient'}</span>
              </div>
              <span className="muted small">
                Sent {when(f.assignedAt)} by {f.assignedBy}{f.signedAt ? ` · signed ${when(f.signedAt)} by ${f.signedByName} (${f.signerRole})` : ''}
              </span>
              <a className="small" href={`/api/desk/forms/${f.id}/pdf`} target="_blank" rel="noopener" style={{ justifySelf: 'start' }}>{f.status === 'signed' ? 'Open signed copy (PDF)' : 'Preview (PDF)'}</a>
            </div>
          ))}
          {!forms.length && <p className="muted">No forms sent yet.</p>}
        </div>
      </div>
    </>
  );
}

type Kind = 'lab' | 'medication' | 'allergy' | 'condition' | 'note' | 'providerNote';
const KINDS: [Kind, string][] = [['providerNote', 'Provider note'], ['note', 'Visit summary'], ['lab', 'Lab result'], ['medication', 'Medication'], ['allergy', 'Allergy'], ['condition', 'Condition']];

function DeskSend({ profileId, name, sent, onSent }: { profileId: string; name: string; sent: InboundItem[]; onSent: () => void }) {
  const [kind, setKind] = useState<Kind>('providerNote');
  const [f, setF] = useState<Record<string, string>>({});
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  function addItem(e: FormEvent) {
    e.preventDefault();
    const item =
      kind === 'providerNote' ? { kind, noteType: f.noteType || 'progress', title: f.title, text: f.text, author: f.author, date: f.date } :
      kind === 'note' ? { kind, title: f.title, text: f.text, date: f.date } :
      kind === 'lab' ? { kind, name: f.name, value: f.value, unit: f.unit, date: f.date } :
      kind === 'medication' ? { kind, name: f.name, dose: f.dose, frequency: f.frequency } :
      kind === 'allergy' ? { kind, substance: f.substance, reaction: f.reaction } :
      { kind, name: f.name, since: f.since };
    setItems([...items, item]); setF({});
  }
  const describe = (i: any) => i.title || i.name || i.substance || 'Provider note';

  async function send() {
    setError(null); setNotice(null);
    try {
      const r = await api.post<{ sent: number }>(`/api/desk/patients/${profileId}/send`, { items });
      const res = r as { sent: number; notes?: number; forReview?: number };
      setItems([]);
      setNotice([res.notes ? `${res.notes} provider note${res.notes === 1 ? '' : 's'} added to ${name}'s record (locked until released).` : '',
        res.forReview ? `${res.forReview} item${res.forReview === 1 ? '' : 's'} sent for ${name} to review.` : ''].filter(Boolean).join(' '));
      onSent();
    } catch (err: any) { setError(err.message); }
  }
  async function upload(file: File) {
    setError(null); setNotice(null);
    try {
      const r = await api.post<{ sent: number }>(`/api/desk/patients/${profileId}/send`, { bundle: JSON.parse(await file.text()) });
      setNotice(`Sent ${r.sent} item${r.sent === 1 ? '' : 's'} from ${file.name}.`); onSent();
    } catch (err: any) { setError(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message); }
  }

  return (
    <>
      <form className="card" onSubmit={addItem}>
        <h2>Send updates from your chart</h2>
        <p className="muted small">Send {name} new information from today's visit. It goes to their Inbox, and they choose whether to add it to their RisingStar record.</p>
        <div className="seg" style={{ gridTemplateColumns: 'repeat(6, 1fr)' }} role="group" aria-label="Type of item">
          {KINDS.map(([id, label]) => <button type="button" key={id} aria-pressed={kind === id} onClick={() => { setKind(id); setF({}); }}>{label}</button>)}
        </div>
        {kind === 'providerNote' && <>
          <p className="notice-muted">A provider note goes straight into {name}'s record and travels to the clinics {name} shares with. {name} can see that it exists, but can only read it after your front desk releases it.</p>
          <div className="row" style={{ alignItems: 'start' }}>
            <Field label="Note type">
              <select value={f.noteType ?? 'progress'} onChange={set('noteType')}>
                <option value="progress">Progress note</option><option value="consult">Consult note</option><option value="hp">History and physical</option>
                <option value="procedure">Procedure note</option><option value="discharge">Discharge summary</option>
              </select>
            </Field>
            <Field label="Date"><input type="date" value={f.date ?? ''} onChange={set('date')} /></Field>
          </div>
          <Field label="Title"><input value={f.title ?? ''} onChange={set('title')} placeholder="Diabetes follow-up" /></Field>
          <Field label="Author"><input value={f.author ?? ''} onChange={set('author')} placeholder="Dr. A. Brooks" /></Field>
          <Field label="Note"><textarea className="input" style={{ minHeight: 140 }} value={f.text ?? ''} onChange={set('text')} required /></Field>
        </>}
        {kind === 'note' && <>
          <p className="muted small">A visit summary is written for the patient: they read it and choose whether to add it to their record.</p>
          <Field label="Title"><input value={f.title ?? ''} onChange={set('title')} required placeholder="Visit summary: annual physical" /></Field>
          <Field label="Summary"><textarea className="input" value={f.text ?? ''} onChange={set('text')} required placeholder="What was done, what changed, next steps" /></Field>
          <Field label="Visit date"><input type="date" value={f.date ?? ''} onChange={set('date')} /></Field>
        </>}
        {kind === 'lab' && <>
          <Field label="Test"><input value={f.name ?? ''} onChange={set('name')} required placeholder="Hemoglobin A1c" /></Field>
          <div className="row" style={{ alignItems: 'start' }}>
            <Field label="Result"><input value={f.value ?? ''} onChange={set('value')} required placeholder="6.8" /></Field>
            <Field label="Unit"><input value={f.unit ?? ''} onChange={set('unit')} placeholder="%" /></Field>
            <Field label="Date"><input type="date" value={f.date ?? ''} onChange={set('date')} /></Field>
          </div>
        </>}
        {kind === 'medication' && <>
          <Field label="Medication"><input value={f.name ?? ''} onChange={set('name')} required placeholder="Lisinopril" /></Field>
          <div className="row" style={{ alignItems: 'start' }}>
            <Field label="Dose"><input value={f.dose ?? ''} onChange={set('dose')} placeholder="20 mg" /></Field>
            <Field label="How often"><input value={f.frequency ?? ''} onChange={set('frequency')} placeholder="Once daily" /></Field>
          </div>
        </>}
        {kind === 'allergy' && <>
          <Field label="Allergic to"><input value={f.substance ?? ''} onChange={set('substance')} required /></Field>
          <Field label="Reaction"><input value={f.reaction ?? ''} onChange={set('reaction')} /></Field>
        </>}
        {kind === 'condition' && <>
          <Field label="Condition"><input value={f.name ?? ''} onChange={set('name')} required /></Field>
          <Field label="Since (year)"><input value={f.since ?? ''} onChange={set('since')} inputMode="numeric" /></Field>
        </>}
        <button className="btn btn-ghost">+ Add to list</button>
        {items.length > 0 && (
          <div className="list">
            {items.map((i, n) => (
              <div key={n} className="item">
                <div className="row"><span><span className="pill pill-muted">{KINDS.find((k) => k[0] === i.kind)?.[1]}</span> {describe(i)}</span>
                  <button type="button" className="link-btn small" onClick={() => setItems(items.filter((_, j) => j !== n))}>Remove</button></div>
              </div>
            ))}
          </div>
        )}
        <ErrorBox error={error} />
        {notice && <div className="notice">{notice}</div>}
        <button type="button" className="btn btn-primary" disabled={!items.length} onClick={send}>Send {items.length || ''} to {name}</button>
        <label className="muted small" style={{ cursor: 'pointer' }}>
          Or send a FHIR R4 Bundle exported from your EHR: <input type="file" accept=".json,application/json,application/fhir+json" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </label>
      </form>

      <div className="card">
        <h2>Sent to {name}</h2>
        <div className="list">
          {sent.map((s) => (
            <div key={s.id} className="item">
              <div className="row"><span><strong>{s.title}</strong> <span className="muted small">{s.category}</span></span>
                <span className={`pill ${s.status === 'accepted' ? 'pill-good' : s.status === 'declined' ? 'pill-muted' : 'pill-warn'}`}>{s.status === 'accepted' ? 'Added by patient' : s.status === 'declined' ? 'Declined' : 'Waiting for patient'}</span></div>
              <span className="muted small">{when(s.createdAt)} · {s.senderName}</span>
            </div>
          ))}
          {!sent.length && <p className="muted">Nothing sent yet.</p>}
        </div>
      </div>
    </>
  );
}
