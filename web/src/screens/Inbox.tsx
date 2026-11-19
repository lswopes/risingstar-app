import { useEffect, useState } from 'react';
import { api, type FormSummary, type InboundItem, type Thread } from '../api';
import type { Ctx } from '../App';
import { Badge, ViewOnlyNote } from '../ui';
import { canEdit, shortDate, when } from '../lib/format';

export function InboxScreen({ ctx }: { ctx: Ctx }) {
  const { profileId, profile } = ctx;
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [forms, setForms] = useState<FormSummary[]>([]);
  const [inbound, setInbound] = useState<InboundItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const edit = canEdit(profile.access);

  const load = () => {
    api.get<{ threads: Thread[] }>(`/api/profiles/${profileId}/messages`).then((r) => setThreads(r.threads));
    api.get<{ forms: FormSummary[] }>(`/api/profiles/${profileId}/forms`).then((r) => setForms(r.forms));
    api.get<{ items: InboundItem[] }>(`/api/profiles/${profileId}/inbound`).then((r) => setInbound(r.items));
  };
  useEffect(load, [profileId]);

  async function decide(item: InboundItem, accept: boolean) {
    setBusy(item.id);
    try {
      await api.post(`/api/inbound/${item.id}/${accept ? 'accept' : 'decline'}`);
      ctx.toast(accept ? `Added ${item.title} to the record` : 'Declined');
      load(); ctx.reloadMe();
    } finally { setBusy(null); }
  }

  const toSign = forms.filter((f) => f.status === 'assigned');
  const signed = forms.filter((f) => f.status === 'signed');
  const pending = inbound.filter((i) => i.status === 'pending');
  const decided = inbound.filter((i) => i.status !== 'pending').slice(0, 5);
  const empty = threads && !threads.length && !forms.length && !inbound.length;

  return (
    <>
      {profile.access === 'view' && <ViewOnlyNote name={profile.givenName} />}
      {empty && <div className="card"><h2>Nothing here yet</h2><p className="muted">When {profile.access === 'owner' && profile.relationship === 'self' ? 'you share' : `${profile.givenName} shares`} with a clinic on RisingStar, that clinic can send messages, forms to sign and updates for the record. They show up here.</p></div>}

      {toSign.length > 0 && <>
        <h3 className="section-title">Forms to sign</h3>
        <div className="stack">
          {toSign.map((f) => (
            <a key={f.id} className="navrow" href={`#/inbox/form/${f.id}`} style={{ borderColor: 'var(--coral)' }}>
              <span><strong>{f.title}</strong><br /><span className="muted small">{f.clinicName} · sent {shortDate(f.assignedAt)}</span></span>
              <span className="count">{edit ? 'Fill in ›' : 'View ›'}</span>
            </a>
          ))}
        </div>
      </>}

      {pending.length > 0 && <>
        <h3 className="section-title">Updates to review</h3>
        <div className="card">
          <p className="muted small">Clinics sent these for {profile.givenName}'s record. Nothing is added until {edit ? 'you accept it' : 'someone with full access accepts it'}.</p>
          <div className="list">
            {pending.map((i) => (
              <div key={i.id} className="item">
                <span className="eyebrow" style={{ color: 'var(--muted)' }}>{i.category} · from {i.clinicName}</span>
                <strong>{i.title}</strong>
                {i.detail && <span className="small">{i.detail}</span>}
                <span className="muted small">Sent by {i.senderName} · {when(i.createdAt)}</span>
                {edit && (
                  <div className="btn-row" style={{ marginTop: 6 }}>
                    <button className="btn btn-primary btn-sm" disabled={busy === i.id} onClick={() => decide(i, true)}>Add to record</button>
                    <button className="btn btn-ghost btn-sm" disabled={busy === i.id} onClick={() => decide(i, false)}>Decline</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </>}

      {threads && threads.length > 0 && <>
        <h3 className="section-title">Messages</h3>
        <div className="stack">
          {threads.map((t) => (
            <a key={t.clinicId} className="navrow" href={`#/inbox/thread/${t.clinicId}`}>
              <span style={{ minWidth: 0 }}>
                <strong>{t.clinicName}</strong><br />
                <span className="muted small" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.lastMessage ? `${t.lastMessage.sender === 'patient' ? 'You: ' : ''}${t.lastMessage.body}` : t.canReply ? 'No messages yet. You can write to them.' : 'No messages'}
                </span>
              </span>
              <span className="count" style={{ flex: 'none' }}><Badge n={t.unread} /> ›</span>
            </a>
          ))}
        </div>
      </>}

      {signed.length > 0 && <>
        <h3 className="section-title">Signed forms</h3>
        <div className="card">
          <div className="list">
            {signed.map((f) => (
              <div key={f.id} className="item">
                <div className="row"><strong>{f.title}</strong><a className="small" href={`/api/forms/${f.id}/pdf`} target="_blank" rel="noopener">Open copy (PDF)</a></div>
                <span className="muted small">{f.clinicName} · signed by {f.signedByName} on {shortDate(f.signedAt!)}</span>
              </div>
            ))}
          </div>
        </div>
      </>}

      {decided.length > 0 && <>
        <h3 className="section-title">Recent updates</h3>
        <div className="card">
          <div className="list">
            {decided.map((i) => (
              <div key={i.id} className="item">
                <div className="row"><span>{i.title}</span><span className={`pill ${i.status === 'accepted' ? 'pill-good' : 'pill-muted'}`}>{i.status === 'accepted' ? 'Added' : 'Declined'}</span></div>
                <span className="muted small">{i.clinicName} · {shortDate(i.decidedAt!)}</span>
              </div>
            ))}
          </div>
        </div>
      </>}
    </>
  );
}
