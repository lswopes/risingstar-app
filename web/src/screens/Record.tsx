import { useEffect, useState } from 'react';
import { api, type HealthRecord } from '../api';
import type { Ctx } from '../App';
import { SourcePill, ViewOnlyNote } from '../ui';
import { canEdit } from '../lib/format';

export function RecordScreen({ ctx }: { ctx: Ctx }) {
  const [record, setRecord] = useState<HealthRecord | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => api.get<HealthRecord>(`/api/profiles/${ctx.profileId}/record`).then(setRecord);
  useEffect(() => { load(); }, [ctx.profileId]);

  async function remove(id: string, title: string) {
    await api.del(`/api/profiles/${ctx.profileId}/resources/${id}`);
    ctx.toast(`Removed ${title}`);
    load();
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
            <h2>{c.label}{c.sensitive && <span className="pill pill-coral" style={{ marginLeft: 8 }}>Sensitive</span>}</h2>
            <span className="muted">{c.items.length} {open === c.id ? '▴' : '▾'}</span>
          </button>
          {open === c.id && (
            <div className="list">
              {c.items.map((i) => (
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
