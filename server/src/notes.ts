// Provider notes. They travel with the patient's record to every clinic the patient shares
// them with, and signed-in clinic staff can read them. The patient (and their caregivers)
// can see that a note exists, but its content stays hidden until the front desk of the
// clinic it came from releases it.
//
// Legal note for the pilot: patients have a right of access to their records (HIPAA) and
// the 21st Century Cures Act information-blocking rule limits delaying access to clinical
// notes. Every request and response is time-stamped so delays can be measured; the
// approach needs review by counsel before real use.
import { nowIso, type DB } from './db.ts';
import { noteText, type Resource } from './fhir.ts';
import { AppError, logEvent, newId, signerRole, getProfile, type Actor } from './store.ts';

export type NoteStatus = 'locked' | 'requested' | 'released' | 'declined' | 'unavailable';

interface NoteRow { id: string; profile_id: string; json: string; source_name: string; origin_clinic_id: string | null; created_at: string; category: string }
interface RequestRow {
  id: string; profile_id: string; resource_id: string; clinic_id: string; requested_by_user_id: string; status: 'pending' | 'released' | 'declined';
  reason: string | null; created_at: string; responded_at: string | null; responded_by: string | null;
}

const noteRow = (db: DB, profileId: string, resourceId: string) => {
  const r = db.prepare("SELECT id, profile_id, json, source_name, origin_clinic_id, created_at, category FROM resources WHERE id = ? AND profile_id = ? AND category = 'notes'")
    .get(resourceId, profileId) as NoteRow | undefined;
  if (!r) throw new AppError(404, 'Note not found.');
  return r;
};

const latestRequest = (db: DB, resourceId: string) =>
  db.prepare('SELECT * FROM note_requests WHERE resource_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(resourceId) as RequestRow | undefined;

const clinicName = (db: DB, id: string | null) => (id ? (db.prepare('SELECT name FROM clinics WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? null : null);

/** What the patient may know about a note without reading it. */
export function noteStatus(db: DB, row: { id: string; origin_clinic_id: string | null }) {
  const req = latestRequest(db, row.id);
  const clinic = clinicName(db, row.origin_clinic_id);
  let status: NoteStatus;
  if (req?.status === 'released') status = 'released';
  else if (!clinic) status = 'unavailable';
  else if (req?.status === 'pending') status = 'requested';
  else if (req?.status === 'declined') status = 'declined';
  else status = 'locked';
  return {
    noteStatus: status,
    noteClinic: clinic,
    requestedAt: req?.created_at ?? null,
    respondedAt: req?.responded_at ?? null,
    declineReason: req?.status === 'declined' ? req.reason : null
  };
}

const noteDate = (r: Resource) => (r.date ? String(r.date).slice(0, 10) : '');

/** Ask the clinic the note came from to release it. Needs full access to the record. */
export function requestNote(db: DB, user: Actor, profileId: string, resourceId: string) {
  const row = noteRow(db, profileId, resourceId);
  const clinic = clinicName(db, row.origin_clinic_id);
  if (!clinic) throw new AppError(400, `This note came from ${row.source_name}, which isn't on RisingStar. Ask them directly for a copy.`);
  const last = latestRequest(db, resourceId);
  if (last?.status === 'pending') throw new AppError(409, `You already asked ${clinic}. They'll respond soon.`);
  if (last?.status === 'released') throw new AppError(409, 'This note has already been released to you.');
  const id = newId();
  db.prepare("INSERT INTO note_requests (id, profile_id, resource_id, clinic_id, requested_by_user_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)")
    .run(id, profileId, resourceId, row.origin_clinic_id!, user.id, nowIso());
  const date = noteDate(JSON.parse(row.json));
  logEvent(db, profileId, 'note', `${user.name} asked ${clinic} to release a provider note${date ? ` from ${date}` : ''}`);
  return { id };
}

/** The text of a released note. */
export function readNote(db: DB, profileId: string, resourceId: string) {
  const row = noteRow(db, profileId, resourceId);
  const req = latestRequest(db, resourceId);
  if (req?.status !== 'released') throw new AppError(403, 'This note has not been released to you yet. Ask the clinic it came from to release it.');
  const r = JSON.parse(row.json) as Resource;
  return {
    id: row.id,
    title: r.description || r.type?.text || 'Provider note',
    type: r.type?.text || r.type?.coding?.[0]?.display || 'Provider note',
    date: noteDate(r),
    author: r.author?.[0]?.display ?? null,
    source: row.source_name,
    text: noteText(r) || 'This note has no text content.',
    releasedAt: req.responded_at,
    releasedBy: req.responded_by
  };
}

// ---------- Front desk ----------

export function listNoteRequests(db: DB, clinicId: string) {
  const rows = db.prepare(`
    SELECT q.*, r.json, r.source_name, p.given_name, p.family_name, p.birth_date, p.owner_user_id, p.relationship, u.name AS requester
    FROM note_requests q JOIN resources r ON r.id = q.resource_id JOIN profiles p ON p.id = q.profile_id JOIN users u ON u.id = q.requested_by_user_id
    WHERE q.clinic_id = ? ORDER BY q.status = 'pending' DESC, q.created_at DESC LIMIT 200`).all(clinicId) as any[];
  return rows.map((q) => {
    const r = JSON.parse(q.json) as Resource;
    const profile = getProfile(db, q.profile_id)!;
    return {
      id: q.id,
      status: q.status as RequestRow['status'],
      patient: { name: `${q.given_name} ${q.family_name}`.trim(), birthDate: q.birth_date },
      requestedBy: q.requester,
      requestedByRole: signerRole(db, q.requested_by_user_id, profile),
      requestedAt: q.created_at,
      respondedAt: q.responded_at,
      respondedBy: q.responded_by,
      reason: q.reason,
      note: {
        title: r.description || r.type?.text || 'Provider note',
        type: r.type?.text || r.type?.coding?.[0]?.display || 'Provider note',
        date: noteDate(r),
        author: r.author?.[0]?.display ?? null,
        source: q.source_name,
        text: noteText(r)
      }
    };
  });
}

export const pendingNoteRequests = (db: DB, clinicId: string) =>
  (db.prepare("SELECT COUNT(*) AS n FROM note_requests WHERE clinic_id = ? AND status = 'pending'").get(clinicId) as { n: number }).n;

/** The front desk releases a note to the patient, or declines with a reason the patient sees. */
export function respondToNoteRequest(db: DB, clinic: { id: string; name: string }, staffName: string, id: string, release: boolean, reason?: string) {
  const q = db.prepare('SELECT * FROM note_requests WHERE id = ? AND clinic_id = ?').get(id, clinic.id) as RequestRow | undefined;
  if (!q) throw new AppError(404, 'Request not found.');
  if (q.status !== 'pending') throw new AppError(409, 'This request was already answered.');
  const why = String(reason ?? '').trim().slice(0, 1000);
  if (!release && why.length < 5) throw new AppError(400, 'Give the patient a reason for declining.');
  db.prepare('UPDATE note_requests SET status = ?, reason = ?, responded_at = ?, responded_by = ? WHERE id = ?')
    .run(release ? 'released' : 'declined', release ? null : why, nowIso(), `${staffName}, ${clinic.name}`, id);
  logEvent(db, q.profile_id, 'note', release ? `${clinic.name} released a provider note to you` : `${clinic.name} declined to release a provider note: ${why}`);
}
