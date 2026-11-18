import { useEffect, useState } from 'react';
import { api, type ActivityEvent } from '../api';
import type { Ctx } from '../App';
import { when } from '../lib/format';

const KIND_LABEL: Record<string, [string, string]> = {
  view: ['Opened', 'pill-good'], share: ['Shared', 'pill-coral'], revoke: ['Ended', 'pill-muted'],
  import: ['Imported', 'pill-good'], intake: ['Added', 'pill-warn'], account: ['Account', 'pill-muted']
};

export function ActivityScreen({ ctx }: { ctx: Ctx }) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  useEffect(() => { api.get<{ events: ActivityEvent[] }>(`/api/profiles/${ctx.profileId}/events`).then((r) => setEvents(r.events)); }, [ctx.profileId]);
  return (
    <>
      <p className="muted">Every time this record is shared or opened, it shows up here.</p>
      <div className="card">
        <div className="list">
          {events?.map((e) => {
            const [label, cls] = KIND_LABEL[e.kind] ?? [e.kind, 'pill-muted'];
            return (
              <div key={e.id} className="item">
                <div className="row" style={{ justifyContent: 'start' }}><span className={`pill ${cls}`}>{label}</span><span>{e.text}</span></div>
                <span className="muted small">{when(e.at)}</span>
              </div>
            );
          })}
          {events && !events.length && <p className="muted">Nothing yet.</p>}
          {!events && <p className="muted">Loading…</p>}
        </div>
      </div>
    </>
  );
}
