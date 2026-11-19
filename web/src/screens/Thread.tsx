import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Message, type Thread } from '../api';
import type { Ctx } from '../App';
import { ErrorBox } from '../ui';
import { canEdit, when } from '../lib/format';

export function ThreadScreen({ ctx, clinicId }: { ctx: Ctx; clinicId: string }) {
  const { profileId, profile } = ctx;
  const [data, setData] = useState<(Thread & { messages: Message[] }) | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const load = () => api.get<Thread & { messages: Message[] }>(`/api/profiles/${profileId}/messages/${clinicId}`).then((d) => { setData(d); ctx.reloadMe(); }).catch((e) => setError(e.message));
  useEffect(() => { load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, [profileId, clinicId]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data?.messages.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    setSending(true); setError(null);
    try { await api.post(`/api/profiles/${profileId}/messages/${clinicId}`, { body: text }); setText(''); await load(); }
    catch (err: any) { setError(err.message); } finally { setSending(false); }
  }

  if (!data) return error ? <ErrorBox error={error} /> : <p className="muted">Loading…</p>;
  return (
    <>
      <a href="#/inbox" className="link-btn small" style={{ textDecoration: 'none' }}>‹ Inbox</a>
      <div className="stack" style={{ gap: 2 }}>
        <h2 style={{ fontSize: 22 }}>{data.clinicName}</h2>
        <span className="muted small">About {profile.givenName}'s care</span>
      </div>
      <div className="thread" aria-live="polite">
        {data.messages.map((m) => (
          <div key={m.id} className={`bubble ${m.sender === 'patient' ? 'me' : 'them'}`}>
            <span>{m.body}</span>
            <span className="meta">{m.sender === 'patient' ? m.senderName : m.senderName} · {when(m.createdAt)}</span>
          </div>
        ))}
        {!data.messages.length && <p className="muted">No messages yet.</p>}
        <div ref={end} />
      </div>
      <ErrorBox error={error} />
      {data.canReply && canEdit(profile.access) ? (
        <form className="compose" onSubmit={send}>
          <textarea className="input" aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Message ${data.clinicName}`} maxLength={2000} />
          <button className="btn btn-primary" disabled={sending || !text.trim()}>Send</button>
        </form>
      ) : (
        <div className="notice-muted">
          {!data.canReply ? `You can message ${data.clinicName} while you're sharing with them. Share again to reopen the conversation.` : 'You have view-only access, so you can read but not send messages.'}
        </div>
      )}
      <p className="muted small">For anything urgent, call the clinic. In an emergency, call 911.</p>
    </>
  );
}
