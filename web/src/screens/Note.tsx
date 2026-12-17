import { useEffect, useState } from 'react';
import { api, type NoteText } from '../api';
import type { Ctx } from '../App';
import { ErrorBox } from '../ui';
import { when } from '../lib/format';

export function NoteScreen({ ctx, noteId }: { ctx: Ctx; noteId: string }) {
  const [note, setNote] = useState<NoteText | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get<NoteText>(`/api/profiles/${ctx.profileId}/notes/${noteId}`).then(setNote).catch((e) => setError(e.message)); }, [noteId, ctx.profileId]);

  return (
    <>
      <a href="#/record" className="link-btn small" style={{ textDecoration: 'none' }}>‹ Record</a>
      <ErrorBox error={error} />
      {!note && !error && <p className="muted">Loading…</p>}
      {note && (
        <>
          <div className="stack" style={{ gap: 4 }}>
            <p className="eyebrow">{note.type}</p>
            <h2 style={{ fontSize: 24 }}>{note.title}</h2>
            <span className="muted small">{[note.date, note.author, note.source].filter(Boolean).join(' · ')}</span>
          </div>
          <div className="card"><p style={{ whiteSpace: 'pre-wrap' }}>{note.text}</p></div>
          <div className="notice-muted">Released by {note.releasedBy} on {when(note.releasedAt)}. If something here is unclear, message the clinic or ask about it at your next visit.</div>
        </>
      )}
    </>
  );
}
