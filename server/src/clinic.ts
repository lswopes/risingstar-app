// What a clinic's front desk can see and do, and the messages and updates that flow
// between a clinic and a patient. A clinic can only reach a patient while at least one of
// that patient's shares with the clinic is still active.
import { nowIso, type DB } from './db.ts';
import { CATEGORIES, buildShareBundle, categorize, summarize, type ProfileRow, type Resource } from './fhir.ts';
import { ACTIVE_SQL, markSeen, rowsForCategories } from './shares.ts';
import { AppError, addResources, logEvent, newId, type Actor } from './store.ts';

export interface Clinic { id: string; name: string }

export function listClinics(db: DB) {
  return db.prepare('SELECT id, name FROM clinics ORDER BY name').all() as unknown as Clinic[];
}

/** Active shares between this clinic and this patient, merged: categories and the latest end time. */
function activeAccess(db: DB, clinicId: string, profileId: string) {
  const rows = db.prepare(`SELECT s.categories, s.exp, s.created_at FROM shares s WHERE s.clinic_id = ? AND s.profile_id = ? AND ${ACTIVE_SQL}`)
    .all(clinicId, profileId) as { categories: string; exp: number | null; created_at: string }[];
  if (!rows.length) return null;
  const categories = CATEGORIES.map((c) => c.id).filter((id) => rows.some((r) => JSON.parse(r.categories).includes(id)));
  const exp = rows.some((r) => r.exp === null) ? null : Math.max(...rows.map((r) => r.exp!));
  return { categories, expiresAt: exp === null ? null : new Date(exp * 1000).toISOString(), since: rows.map((r) => r.created_at).sort()[0] };
}

/** Throws unless the patient is currently sharing with this clinic. */
export function requireClinicAccess(db: DB, clinicId: string, profileId: string) {
  const access = activeAccess(db, clinicId, profileId);
  if (!access) throw new AppError(404, 'This patient is no longer sharing with your clinic.');
  return access;
}

function seenAt(db: DB, clinicId: string, profileId: string) {
  return (db.prepare('SELECT seen_at FROM clinic_patients WHERE clinic_id = ? AND profile_id = ?').get(clinicId, profileId) as { seen_at: string | null } | undefined)?.seen_at ?? null;
}

/** Items the clinic hasn't pulled yet. Things the clinic sent itself don't count. */
function newRows(db: DB, clinicId: string, profileId: string, categories: string[]) {
  const seen = seenAt(db, clinicId, profileId);
  return rowsForCategories(db, profileId, categories).filter((r) => r.origin_clinic_id !== clinicId && (!seen || r.created_at > seen));
}

export function listClinicPatients(db: DB, clinicId: string) {
  const ids = db.prepare(`SELECT DISTINCT s.profile_id FROM shares s WHERE s.clinic_id = ? AND ${ACTIVE_SQL}`).all(clinicId) as { profile_id: string }[];
  return ids
    .map(({ profile_id }) => {
      const p = db.prepare('SELECT id, given_name, family_name, birth_date FROM profiles WHERE id = ?').get(profile_id) as unknown as ProfileRow;
      const access = activeAccess(db, clinicId, profile_id)!;
      const count = (sql: string) => (db.prepare(sql).get(profile_id, clinicId) as { n: number }).n;
      return {
        profileId: p.id,
        name: `${p.given_name} ${p.family_name}`.trim(),
        givenName: p.given_name,
        familyName: p.family_name,
        birthDate: p.birth_date,
        categories: access.categories,
        expiresAt: access.expiresAt,
        sharingSince: access.since,
        lastPulledAt: seenAt(db, clinicId, profile_id),
        newItems: newRows(db, clinicId, profile_id, access.categories).length,
        unreadMessages: count("SELECT COUNT(*) AS n FROM messages WHERE profile_id = ? AND clinic_id = ? AND sender = 'patient' AND read_at IS NULL"),
        formsWaiting: count("SELECT COUNT(*) AS n FROM forms WHERE profile_id = ? AND clinic_id = ? AND status = 'assigned'")
      };
    })
    .sort((a, b) => b.newItems + b.unreadMessages - (a.newItems + a.unreadMessages) || a.familyName.localeCompare(b.familyName));
}

/** The patient's current shared record as a FHIR bundle, with the entries that are new since the last pull. */
export function clinicRecord(db: DB, clinic: Clinic, profileId: string) {
  const access = requireClinicAccess(db, clinic.id, profileId);
  const p = db.prepare('SELECT id, given_name, family_name, birth_date FROM profiles WHERE id = ?').get(profileId) as unknown as ProfileRow;
  const rows = rowsForCategories(db, profileId, access.categories);
  const fresh = new Set(newRows(db, clinic.id, profileId, access.categories).map((r) => r.id));
  const bundle = buildShareBundle(p, rows, { facility: clinic.name, sharedAt: nowIso() }) as any;
  const newEntries = rows.map((r, i) => (fresh.has(r.id) ? bundle.entry[i + 1].fullUrl : null)).filter(Boolean);
  return { access, bundle, newEntries, lastPulledAt: seenAt(db, clinic.id, profileId) };
}

export function markPulled(db: DB, clinicId: string, profileId: string) {
  requireClinicAccess(db, clinicId, profileId);
  markSeen(db, clinicId, profileId);
}

// ---------- Messages ----------

const MAX_MESSAGE = 2000;

export function clinicSendMessage(db: DB, clinic: Clinic, staffName: string, profileId: string, body: string) {
  requireClinicAccess(db, clinic.id, profileId);
  const text = String(body ?? '').trim().slice(0, MAX_MESSAGE);
  if (!text) throw new AppError(400, 'Write a message first.');
  db.prepare("INSERT INTO messages (id, profile_id, clinic_id, sender, sender_name, body, created_at) VALUES (?, ?, ?, 'clinic', ?, ?, ?)")
    .run(newId(), profileId, clinic.id, `${staffName}, ${clinic.name}`, text, nowIso());
}

export function patientSendMessage(db: DB, user: Actor, profileId: string, clinicId: string, body: string) {
  const clinic = db.prepare('SELECT id, name FROM clinics WHERE id = ?').get(clinicId) as Clinic | undefined;
  if (!clinic) throw new AppError(404, 'Clinic not found.');
  if (!activeAccess(db, clinicId, profileId)) throw new AppError(403, `You can message ${clinic.name} while you are sharing with them.`);
  const text = String(body ?? '').trim().slice(0, MAX_MESSAGE);
  if (!text) throw new AppError(400, 'Write a message first.');
  db.prepare("INSERT INTO messages (id, profile_id, clinic_id, sender, sender_name, body, created_at) VALUES (?, ?, ?, 'patient', ?, ?, ?)")
    .run(newId(), profileId, clinicId, user.name, text, nowIso());
}

export function thread(db: DB, profileId: string, clinicId: string) {
  return (db.prepare('SELECT id, sender, sender_name, body, created_at, read_at FROM messages WHERE profile_id = ? AND clinic_id = ? ORDER BY created_at').all(profileId, clinicId) as any[])
    .map((m) => ({ id: m.id, sender: m.sender, senderName: m.sender_name, body: m.body, createdAt: m.created_at, readAt: m.read_at }));
}

export function markRead(db: DB, profileId: string, clinicId: string, from: 'clinic' | 'patient') {
  db.prepare('UPDATE messages SET read_at = ? WHERE profile_id = ? AND clinic_id = ? AND sender = ? AND read_at IS NULL').run(nowIso(), profileId, clinicId, from);
}

/** The patient's inbox threads: every clinic they've messaged with or are sharing with. */
export function patientThreads(db: DB, profileId: string) {
  const clinicIds = new Set<string>([
    ...(db.prepare('SELECT DISTINCT clinic_id FROM messages WHERE profile_id = ?').all(profileId) as { clinic_id: string }[]).map((r) => r.clinic_id),
    ...(db.prepare(`SELECT DISTINCT s.clinic_id FROM shares s WHERE s.profile_id = ? AND s.clinic_id IS NOT NULL AND ${ACTIVE_SQL}`).all(profileId) as { clinic_id: string }[]).map((r) => r.clinic_id)
  ]);
  return [...clinicIds]
    .map((clinicId) => {
      const clinic = db.prepare('SELECT id, name FROM clinics WHERE id = ?').get(clinicId) as unknown as Clinic;
      const last = db.prepare('SELECT body, sender, created_at FROM messages WHERE profile_id = ? AND clinic_id = ? ORDER BY created_at DESC LIMIT 1').get(profileId, clinicId) as any;
      const unread = (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE profile_id = ? AND clinic_id = ? AND sender = 'clinic' AND read_at IS NULL").get(profileId, clinicId) as { n: number }).n;
      return {
        clinicId, clinicName: clinic.name, canReply: !!activeAccess(db, clinicId, profileId), unread,
        lastMessage: last ? { body: last.body, sender: last.sender, createdAt: last.created_at } : null
      };
    })
    .sort((a, b) => (b.lastMessage?.createdAt ?? '').localeCompare(a.lastMessage?.createdAt ?? ''));
}

// ---------- Updates a clinic sends to the patient ----------

/** A copy of a resource without ids or references to another record. */
function clean(r: Resource) {
  const copy = structuredClone(r);
  delete copy.id; delete copy.meta; delete copy.subject; delete copy.patient; delete copy.beneficiary;
  return copy;
}

export function clinicSendItems(db: DB, clinic: Clinic, staffName: string, profileId: string, resources: Resource[]) {
  requireClinicAccess(db, clinic.id, profileId);
  const usable = resources.filter((r) => categorize(r));
  if (!usable.length) throw new AppError(400, 'Nothing to send. Add at least one item.');
  if (usable.length > 100) throw new AppError(400, 'Send up to 100 items at a time.');
  const insert = db.prepare("INSERT INTO inbound (id, profile_id, clinic_id, sender_name, json, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)");
  // Provider notes go straight into the record (the patient can't read them to review them);
  // they stay locked until this clinic releases them.
  const notes = usable.filter((r) => categorize(r) === 'notes');
  const forReview = usable.filter((r) => categorize(r) !== 'notes');
  if (notes.length) {
    addResources(db, profileId, notes.map(clean), { name: clinic.name, kind: 'imported', originClinicId: clinic.id });
    logEvent(db, profileId, 'note', `${clinic.name} added ${notes.length} provider note${notes.length === 1 ? '' : 's'} to your record`);
  }
  for (const r of forReview) {
    insert.run(newId(), profileId, clinic.id, `${staffName}, ${clinic.name}`, JSON.stringify(clean(r)), nowIso());
  }
  if (forReview.length) logEvent(db, profileId, 'inbound', `${clinic.name} sent ${forReview.length} update${forReview.length === 1 ? '' : 's'} for your record`);
  return { sent: usable.length, notes: notes.length, forReview: forReview.length };
}

export function listInbound(db: DB, profileId: string, opts: { clinicId?: string; status?: string } = {}) {
  const rows = db.prepare(`SELECT i.*, c.name AS clinic_name FROM inbound i JOIN clinics c ON c.id = i.clinic_id
    WHERE i.profile_id = ? ${opts.clinicId ? 'AND i.clinic_id = ?' : ''} ${opts.status ? 'AND i.status = ?' : ''} ORDER BY i.created_at DESC`)
    .all(...[profileId, opts.clinicId, opts.status].filter(Boolean) as string[]) as any[];
  return rows.map((r) => {
    const res = JSON.parse(r.json);
    const cat = CATEGORIES.find((c) => c.id === categorize(res));
    return {
      id: r.id, clinicId: r.clinic_id, clinicName: r.clinic_name, senderName: r.sender_name, status: r.status,
      createdAt: r.created_at, decidedAt: r.decided_at, category: cat?.label ?? res.resourceType, ...summarize(res)
    };
  });
}

/** The patient (or a full-access caregiver) accepts or declines an update from a clinic. */
export function decideInbound(db: DB, user: Actor, id: string, accept: boolean) {
  const row = db.prepare("SELECT i.*, c.name AS clinic_name FROM inbound i JOIN clinics c ON c.id = i.clinic_id WHERE i.id = ?").get(id) as any;
  if (!row) throw new AppError(404, 'Update not found.');
  if (row.status !== 'pending') throw new AppError(409, 'This update was already handled.');
  db.prepare('UPDATE inbound SET status = ?, decided_at = ? WHERE id = ?').run(accept ? 'accepted' : 'declined', nowIso(), id);
  const { title } = summarize(JSON.parse(row.json));
  if (accept) addResources(db, row.profile_id, [JSON.parse(row.json)], { name: row.clinic_name, kind: 'imported', originClinicId: row.clinic_id });
  logEvent(db, row.profile_id, 'inbound', `${user.name} ${accept ? 'added' : 'declined'} "${title}" from ${row.clinic_name}`);
}

export const inboundProfile = (db: DB, id: string) =>
  (db.prepare('SELECT profile_id FROM inbound WHERE id = ?').get(id) as { profile_id: string } | undefined)?.profile_id;
