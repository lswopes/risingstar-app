import { useEffect, useState } from 'react';
import { api, type HealthRecord, type RecordItem } from '../api';
import type { Ctx } from '../App';
import { ErrorBox, SourcePill, ViewOnlyNote } from '../ui';
import { canEdit, shortDate } from '../lib/format';

/** One provider note as the patient sees it: that it exists, where from, and whether it can be read. */
function NoteItem({ i, edit, onRequest, busy }: { i: RecordItem; edit: boolean; onRequest: (i: RecordItem) => void; busy: boolean }) {
  const from = i.noteClinic ?? i.sourceName;
  return (
    <div className="item">
      <div className="row">
        <strong>Provider note{i.detail ? ` · ${i.detail}` : ''}</strong>
        {i.noteStatus === 'released' && <span className="pill pill-good">Released</span>}
        {i.noteStatus === 'requested' && <span className="pill pill-warn">Requested</span>}
        {i.noteStatus === 'declined' && <span className="pill pill-muted">Declined</span>}
        {(i.noteStatus === 'locked' || i.noteStatus === 'unavailable') && <span className="pill pill-muted">🔒 Locked</span>}
      </div>
      <span className="src">From {i.sourceName}</span>
      {i.noteStatus === 'released' && <a className="btn btn-ghost btn-sm" style={{ justifySelf: 'start', marginTop: 4 }} href={`#/record/note/${i.id}`}>Read note</a>}
      {i.noteStatus === 'requested' && <span className="muted small">You asked {from} on {shortDate(i.requestedAt!)}. Their front desk will release it or let you know.</span>}
      {i.noteStatus === 'declined' && (
        <span className="small">{from} declined on {shortDate(i.respondedAt!)}: “{i.declineReason}”</span>
      )}
      {i.noteStatus === 'unavailable' && <span className="muted small">{i.sourceName} isn't on RisingStar yet, so ask them directly for a copy.</span>}
      {edit && (i.noteStatus === 'locked' || i.noteStatus === 'declined') && (
        <button className="btn btn-ghost btn-sm" style={{ justifySelf: 'start', marginTop: 4 }} disabled={busy} onClick={() => onRequest(i)}>
          {i.noteStatus === 'declined' ? 'Ask again' : `Ask ${from} to release it`}
        </button>
      )}
    </div>
  );
}

export function RecordScreen({ ctx }: { ctx: Ctx }) {
  const [record, setRecord] = useState<HealthRecord | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.get<HealthRecord>(`/api/profiles/${ctx.profileId}/record`).then(setRecord);
  useEffect(() => { load(); }, [ctx.profileId]);

  async function remove(id: string, title: string) {
    await api.del(`/api/profiles/${ctx.profileId}/resources/${id}`);
    ctx.toast(`Removed ${title}`);
    load();
  }
  async function request(i: RecordItem) {
    setBusy(true); setError(null);
    try {
      await api.post(`/api/profiles/${ctx.profileId}/notes/${i.id}/request`);
      ctx.toast(`Request sent to ${i.noteClinic}`);
      await load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  const edit = canEdit(ctx.profile.access);
  if (!record) return <p className="muted">Loading…</p>;
  return (
    <>
      <p className="muted">Everything RisingStar holds for {ctx.profile.givenName}. Green items came from a provider or clinic; yellow items were entered by hand.</p>
      {edit ? <a className="btn btn-ghost" href="#/add">+ Add or import information</a> : <ViewOnlyNote name={ctx.profile.givenName} />}
      {record.categories.map((c) => (
        <div key={c.id} className="card">
          <button className="row link-btn" style={{ color: 'inherit', width: '100%' }} aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
            <h2>{c.label}</h2>
            <span className="muted">{c.items.length} {open === c.id ? '▴' : '▾'}</span>
          </button>
          {open === c.id && c.restricted && (
            <p className="muted small">Notes your doctors wrote. They go with your record to the clinics you share with, and those clinics can read them. To read one yourself, ask the clinic it came from to release it.</p>
          )}
          {open === c.id && c.restricted && <ErrorBox error={error} />}
          {open === c.id && (
            <div className="list">
              {c.items.map((i) => c.restricted ? <NoteItem key={i.id} i={i} edit={edit} onRequest={request} busy={busy} /> : (
                <div key={i.id} className="item">
                  <div className="row"><strong>{i.title}</strong>{edit && <button className="link-btn small" onClick={() => remove(i.id, i.title)} aria-label={`Remove ${i.title}`}>Remove</button>}</div>
                  {i.detail && <span className="muted small">{i.detail}</span>}
                  <SourcePill kind={i.sourceKind} name={i.sourceName} />
                </div>
              ))}
              {!c.items.length && <p className="muted">Nothing here yet.</p>}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
