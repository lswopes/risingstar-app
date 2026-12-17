// People, access and records. Routes call these; tests can too.
import crypto from 'node:crypto';
import { nowIso, type DB } from './db.ts';
import { hashPassword } from './auth.ts';
import { CATEGORIES, categorize, summarize, type ProfileRow, type Resource, type ResourceRow } from './fhir.ts';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const newId = () => crypto.randomUUID();
const normEmail = (e: unknown) => String(e ?? '').trim().toLowerCase();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type Access = 'owner' | 'full' | 'view';
export type Level = 'view' | 'full';
export interface FullProfile extends ProfileRow { owner_user_id: string; relationship: string }
export interface Actor { id: string; name: string; email: string }

/** Age in whole years on a given day. */
export function ageOn(birthDate: string, on = new Date()) {
  const [y, m, d] = birthDate.split('-').map(Number);
  let age = on.getUTCFullYear() - y;
  if (on.getUTCMonth() + 1 < m || (on.getUTCMonth() + 1 === m && on.getUTCDate() < d)) age--;
  return age;
}

// ---------- Users and profiles ----------

export function createUser(db: DB, input: { name: string; email: string; password: string; birthDate?: string }) {
  const name = input.name?.trim();
  const email = normEmail(input.email);
  if (!name) throw new AppError(400, 'Enter your name.');
  if (!EMAIL_RE.test(email)) throw new AppError(400, 'Enter a valid email address.');
  if (!input.password || input.password.length < 8) throw new AppError(400, 'Use a password of at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AppError(409, 'An account with this email already exists.');
  const userId = newId();
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, email, name, hashPassword(input.password), nowIso());
  const parts = name.split(/\s+/);
  const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
  const family = parts.length > 1 ? parts.at(-1)! : '';
  const pid = insertProfile(db, userId, { givenName: given, familyName: family, birthDate: input.birthDate, relationship: 'self' });
  logEvent(db, pid, 'account', 'Your RisingStar record was created');
  return { userId, profileId: pid };
}

function insertProfile(db: DB, ownerId: string, input: { givenName: string; familyName: string; birthDate?: string | null; relationship: 'self' | 'child' }) {
  const birth = input.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(input.birthDate) ? input.birthDate : null;
  const pid = newId();
  db.prepare('INSERT INTO profiles (id, owner_user_id, given_name, family_name, birth_date, relationship, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(pid, ownerId, input.givenName.trim(), input.familyName?.trim() || '', birth, input.relationship, nowIso());
  return pid;
}

/** A child's record, managed by the parent or guardian who creates it. Adults connect instead. */
export function createChildProfile(db: DB, owner: Actor, input: { givenName: string; familyName: string; birthDate: string; authorityConfirmed: boolean }) {
  const given = input.givenName?.trim();
  if (!given) throw new AppError(400, 'Enter a first name.');
  if (!input.birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) throw new AppError(400, "Enter the child's date of birth.");
  const age = ageOn(input.birthDate);
  if (age < 0) throw new AppError(400, 'That date of birth is in the future.');
  if (age >= 18) throw new AppError(400, 'This person is 18 or older. Ask them to approve a connection to their own RisingStar account instead.');
  if (!input.authorityConfirmed) throw new AppError(400, "Confirm that you are this child's parent or legal guardian.");
  const pid = insertProfile(db, owner.id, { givenName: given, familyName: input.familyName, birthDate: input.birthDate, relationship: 'child' });
  logEvent(db, pid, 'account', `${owner.name} created ${given}'s record as parent or guardian`);
  return { id: pid };
}

export function getProfile(db: DB, profileId: string) {
  return db.prepare('SELECT id, owner_user_id, given_name, family_name, birth_date, relationship FROM profiles WHERE id = ?').get(profileId) as FullProfile | undefined;
}

export function selfProfile(db: DB, userId: string) {
  return db.prepare("SELECT id, owner_user_id, given_name, family_name, birth_date, relationship FROM profiles WHERE owner_user_id = ? AND relationship = 'self'").get(userId) as FullProfile | undefined;
}

// ---------- Access ----------

export function accessFor(db: DB, userId: string, profileId: string): Access | null {
  const p = getProfile(db, profileId);
  if (!p) return null;
  if (p.owner_user_id === userId) return 'owner';
  const c = db.prepare("SELECT level FROM connections WHERE profile_id = ? AND caregiver_user_id = ? AND status = 'active'").get(profileId, userId) as { level: Level } | undefined;
  return c?.level ?? null;
}

const RANK: Record<Access, number> = { view: 1, full: 2, owner: 3 };

/**
 * Load a profile the user may use at the given level, or throw. A record the user cannot see
 * at all is reported as not found, so accounts never learn about each other's data.
 */
export function requireProfile(db: DB, userId: string, profileId: string, need: Access = 'view') {
  const access = accessFor(db, userId, profileId);
  if (!access) throw new AppError(404, 'Profile not found.');
  if (RANK[access] < RANK[need]) {
    throw new AppError(403, need === 'owner' ? 'Only the account holder can do that.' : 'You have view-only access to this record.');
  }
  return { profile: getProfile(db, profileId)!, access };
}

/** The account holder's role when signing for this person: patient, parent/guardian or caregiver. */
export function signerRole(db: DB, userId: string, profile: FullProfile): string {
  if (profile.owner_user_id === userId) return profile.relationship === 'self' ? 'Patient' : 'Parent or legal guardian';
  return 'Caregiver with full access';
}

/** Every record the user can open: their own, their children's, and people who connected them. */
export function listProfiles(db: DB, userId: string) {
  const owned = db.prepare("SELECT id, given_name, family_name, birth_date, relationship FROM profiles WHERE owner_user_id = ? ORDER BY relationship = 'self' DESC, created_at").all(userId) as any[];
  const connected = db.prepare(`
    SELECT p.id, p.given_name, p.family_name, p.birth_date, c.relationship, c.level, u.name AS owner_name
    FROM connections c JOIN profiles p ON p.id = c.profile_id JOIN users u ON u.id = p.owner_user_id
    WHERE c.caregiver_user_id = ? AND c.status = 'active' ORDER BY c.responded_at`).all(userId) as any[];
  return [
    ...owned.map((p) => ({ id: p.id, givenName: p.given_name, familyName: p.family_name, birthDate: p.birth_date, relationship: p.relationship, access: 'owner' as Access, ownerName: null as string | null })),
    ...connected.map((p) => ({ id: p.id, givenName: p.given_name, familyName: p.family_name, birthDate: p.birth_date, relationship: p.relationship, access: p.level as Access, ownerName: p.owner_name as string }))
  ];
}

// ---------- Connections (caregivers) ----------

const RELATIONSHIPS = ['parent', 'spouse', 'child', 'sibling', 'other'];
const REVERSE: Record<string, string> = { parent: 'child', child: 'parent', spouse: 'spouse', sibling: 'sibling', other: 'other' };
const cleanRel = (r: unknown) => (RELATIONSHIPS.includes(String(r)) ? String(r) : 'other');
const cleanLevel = (l: unknown): Level => (l === 'full' ? 'full' : 'view');

interface ConnectionRow {
  id: string; kind: 'request' | 'invite'; profile_id: string | null; caregiver_user_id: string | null; caregiver_email: string | null;
  target_email: string | null; relationship: string; level: Level | null; status: string; created_by_user_id: string; created_at: string; responded_at: string | null;
}

const getConnection = (db: DB, id: string) => db.prepare('SELECT * FROM connections WHERE id = ?').get(id) as ConnectionRow | undefined;

/**
 * Ask for access to another adult's record. Their owner must approve. We answer the same way
 * whether or not an account uses that email, so this can't be used to discover who has one.
 */
export function requestAccess(db: DB, caregiver: Actor, input: { email: string; relationship: string }) {
  const email = normEmail(input.email);
  if (!EMAIL_RE.test(email)) throw new AppError(400, 'Enter the email address they use for RisingStar.');
  if (email === caregiver.email) throw new AppError(400, 'That is your own email address.');
  const target = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
  if (target) {
    const self = selfProfile(db, target.id);
    if (self && accessFor(db, caregiver.id, self.id)) throw new AppError(409, 'You are already connected to this person.');
  }
  const dup = db.prepare("SELECT 1 FROM connections WHERE kind = 'request' AND caregiver_user_id = ? AND target_email = ? AND status = 'pending'").get(caregiver.id, email);
  if (dup) throw new AppError(409, 'You already have a request waiting for this person.');
  const id = newId();
  db.prepare(`INSERT INTO connections (id, kind, caregiver_user_id, target_email, relationship, status, created_by_user_id, created_at)
              VALUES (?, 'request', ?, ?, ?, 'pending', ?, ?)`).run(id, caregiver.id, email, cleanRel(input.relationship), caregiver.id, nowIso());
  return { id };
}

/** The record's owner invites someone to be a caregiver. That person must accept. */
export function inviteCaregiver(db: DB, owner: Actor, profile: FullProfile, input: { email: string; level: string; relationship: string }) {
  const email = normEmail(input.email);
  if (!EMAIL_RE.test(email)) throw new AppError(400, "Enter the caregiver's email address.");
  if (email === owner.email) throw new AppError(400, 'That is your own email address.');
  const existing = db.prepare(`SELECT 1 FROM connections c LEFT JOIN users u ON u.id = c.caregiver_user_id
    WHERE c.profile_id = ? AND c.status IN ('pending', 'active') AND (c.caregiver_email = ? OR u.email = ?)`).get(profile.id, email, email);
  if (existing) throw new AppError(409, 'That person already has access or an invitation.');
  const id = newId();
  // The owner says who the caregiver is to the patient ("my spouse"); we store it the caregiver's way round.
  const relationship = profile.relationship === 'child' ? 'child' : REVERSE[cleanRel(input.relationship)];
  db.prepare(`INSERT INTO connections (id, kind, profile_id, caregiver_email, relationship, level, status, created_by_user_id, created_at)
              VALUES (?, 'invite', ?, ?, ?, ?, 'pending', ?, ?)`).run(id, profile.id, email, relationship, cleanLevel(input.level), owner.id, nowIso());
  logEvent(db, profile.id, 'caregiver', `Caregiver invitation sent to ${email} (${cleanLevel(input.level) === 'full' ? 'full access' : 'view only'})`);
  return { id };
}

export function listConnections(db: DB, user: Actor) {
  const self = selfProfile(db, user.id);
  const requestsToApprove = db.prepare(`
    SELECT c.id, u.name AS from_name, u.email AS from_email, c.relationship, c.created_at FROM connections c JOIN users u ON u.id = c.caregiver_user_id
    WHERE c.kind = 'request' AND c.target_email = ? AND c.status = 'pending' ORDER BY c.created_at`).all(user.email) as any[];
  const invitesToAccept = db.prepare(`
    SELECT c.id, c.level, c.relationship, c.created_at, p.given_name, p.family_name, u.name AS from_name FROM connections c
    JOIN profiles p ON p.id = c.profile_id JOIN users u ON u.id = c.created_by_user_id
    WHERE c.kind = 'invite' AND c.caregiver_email = ? AND c.status = 'pending' ORDER BY c.created_at`).all(user.email) as any[];
  const sentRequests = db.prepare(`SELECT id, target_email, relationship, created_at FROM connections
    WHERE kind = 'request' AND caregiver_user_id = ? AND status = 'pending' ORDER BY created_at`).all(user.id) as any[];
  const caregivers = db.prepare(`
    SELECT c.id, c.profile_id, c.level, c.status, c.kind, c.caregiver_email, c.created_at, u.name AS caregiver_name, u.email AS caregiver_user_email, p.given_name
    FROM connections c JOIN profiles p ON p.id = c.profile_id LEFT JOIN users u ON u.id = c.caregiver_user_id
    WHERE p.owner_user_id = ? AND c.status IN ('pending', 'active') ORDER BY c.created_at`).all(user.id) as any[];
  return {
    selfProfileId: self?.id ?? null,
    requestsToApprove: requestsToApprove.map((r) => ({ id: r.id, fromName: r.from_name, fromEmail: r.from_email, relationship: r.relationship, createdAt: r.created_at })),
    invitesToAccept: invitesToAccept.map((r) => ({ id: r.id, fromName: r.from_name, personName: `${r.given_name} ${r.family_name}`.trim(), level: r.level, createdAt: r.created_at })),
    sentRequests: sentRequests.map((r) => ({ id: r.id, toEmail: r.target_email, relationship: r.relationship, createdAt: r.created_at })),
    caregivers: caregivers.map((r) => ({
      id: r.id, profileId: r.profile_id, personName: r.given_name, level: r.level, status: r.status,
      name: r.caregiver_name ?? null, email: r.caregiver_user_email ?? r.caregiver_email, createdAt: r.created_at
    }))
  };
}

/** The adult whose record was requested approves, choosing view-only or full access. */
export function approveRequest(db: DB, user: Actor, id: string, level: string) {
  const c = getConnection(db, id);
  if (!c || c.kind !== 'request' || c.target_email !== user.email || c.status !== 'pending') throw new AppError(404, 'Request not found.');
  const self = selfProfile(db, user.id)!;
  if (accessFor(db, c.caregiver_user_id!, self.id)) throw new AppError(409, 'This person already has access.');
  db.prepare("UPDATE connections SET profile_id = ?, level = ?, status = 'active', responded_at = ? WHERE id = ?").run(self.id, cleanLevel(level), nowIso(), id);
  const who = db.prepare('SELECT name FROM users WHERE id = ?').get(c.caregiver_user_id!) as { name: string };
  logEvent(db, self.id, 'caregiver', `You gave ${who.name} ${cleanLevel(level) === 'full' ? 'full access' : 'view-only access'} to your record`);
}

/** The invited caregiver accepts. */
export function acceptInvite(db: DB, user: Actor, id: string) {
  const c = getConnection(db, id);
  if (!c || c.kind !== 'invite' || c.caregiver_email !== user.email || c.status !== 'pending') throw new AppError(404, 'Invitation not found.');
  if (accessFor(db, user.id, c.profile_id!)) throw new AppError(409, 'You already have access to this record.');
  db.prepare("UPDATE connections SET caregiver_user_id = ?, status = 'active', responded_at = ? WHERE id = ?").run(user.id, nowIso(), id);
  logEvent(db, c.profile_id!, 'caregiver', `${user.name} accepted the caregiver invitation`);
}

export function declineConnection(db: DB, user: Actor, id: string) {
  const c = getConnection(db, id);
  const mine = c && c.status === 'pending' && ((c.kind === 'request' && c.target_email === user.email) || (c.kind === 'invite' && c.caregiver_email === user.email));
  if (!mine) throw new AppError(404, 'Request not found.');
  db.prepare("UPDATE connections SET status = 'declined', responded_at = ? WHERE id = ?").run(nowIso(), id);
}

/** End a connection: the record's owner removes a caregiver, a caregiver steps away, or a pending request is withdrawn. */
export function removeConnection(db: DB, user: Actor, id: string) {
  const c = getConnection(db, id);
  if (!c || !['pending', 'active'].includes(c.status)) throw new AppError(404, 'Connection not found.');
  const profile = c.profile_id ? getProfile(db, c.profile_id) : undefined;
  const isOwner = profile?.owner_user_id === user.id;
  const isCaregiver = c.caregiver_user_id === user.id;
  if (!isOwner && !isCaregiver) throw new AppError(404, 'Connection not found.');
  db.prepare("UPDATE connections SET status = 'removed', responded_at = ? WHERE id = ?").run(nowIso(), id);
  if (profile && c.status === 'active') {
    const who = db.prepare('SELECT name FROM users WHERE id = ?').get(c.caregiver_user_id!) as { name: string };
    logEvent(db, profile.id, 'caregiver', isOwner ? `You removed ${who.name}'s access` : `${who.name} stopped being a caregiver`);
  }
}

export function setConnectionLevel(db: DB, user: Actor, id: string, level: string) {
  const c = getConnection(db, id);
  const profile = c?.profile_id ? getProfile(db, c.profile_id) : undefined;
  if (!c || !profile || profile.owner_user_id !== user.id || !['pending', 'active'].includes(c.status)) throw new AppError(404, 'Connection not found.');
  db.prepare('UPDATE connections SET level = ? WHERE id = ?').run(cleanLevel(level), id);
}

// ---------- Records ----------

export function addResources(
  db: DB, profileId: string, resources: Resource[],
  source: { name: string; kind: 'imported' | 'patient'; originClinicId?: string }
) {
  const insert = db.prepare('INSERT INTO resources (id, profile_id, category, resource_type, json, source_name, source_kind, origin_clinic_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  let added = 0;
  for (const r of resources) {
    const category = categorize(r);
    if (!category) continue;
    const copy = structuredClone(r);
    delete copy.id;
    delete copy.meta;
    insert.run(newId(), profileId, category, r.resourceType, JSON.stringify(copy), source.name, source.kind, source.originClinicId ?? null, nowIso());
    added++;
  }
  return added;
}

/** Resources from a FHIR Bundle (or a bare array of resources). */
export function resourcesFromBundle(body: any): Resource[] {
  if (Array.isArray(body)) return body.filter((r) => r && typeof r.resourceType === 'string');
  if (body?.resourceType === 'Bundle' && Array.isArray(body.entry)) {
    return body.entry.map((e: any) => e?.resource).filter((r: any) => r && typeof r.resourceType === 'string');
  }
  throw new AppError(400, 'Expected a FHIR Bundle.');
}

/**
 * The record as the patient sees it. Provider notes are listed without their content: only
 * that a note exists, when, where it came from, and (via noteInfo) whether it was released.
 */
export function getRecord(db: DB, profileId: string, noteInfo: (row: { id: string; origin_clinic_id: string | null }) => object = () => ({})) {
  const rows = db.prepare('SELECT id, category, json, source_name, source_kind, origin_clinic_id, created_at FROM resources WHERE profile_id = ? ORDER BY created_at').all(profileId) as unknown as (ResourceRow & { created_at: string; origin_clinic_id: string | null })[];
  const categories = CATEGORIES.map((c) => ({
    ...c,
    items: rows
      .filter((r) => r.category === c.id)
      .map((r) => {
        const base = { id: r.id, sourceName: r.source_name, sourceKind: r.source_kind, addedAt: r.created_at };
        if (c.restricted) {
          const res = JSON.parse(r.json);
          return { ...base, title: 'Provider note', detail: res.date ? String(res.date).slice(0, 10) : '', ...noteInfo(r) };
        }
        return { ...base, ...summarize(JSON.parse(r.json)) };
      })
  }));
  const sources = [...new Set(rows.filter((r) => r.source_kind === 'imported').map((r) => r.source_name))];
  return { categories, sources };
}

export function deleteResource(db: DB, profileId: string, resourceId: string) {
  const row = db.prepare('SELECT category FROM resources WHERE id = ? AND profile_id = ?').get(resourceId, profileId) as { category: string } | undefined;
  if (row?.category === 'notes') throw new AppError(400, "Provider notes can't be removed. You can choose not to include them when you share.");
  const res = db.prepare('DELETE FROM resources WHERE id = ? AND profile_id = ?').run(resourceId, profileId);
  if (!res.changes) throw new AppError(404, 'Item not found.');
}

// ---------- Activity ----------

export function logEvent(db: DB, profileId: string, kind: string, text: string, shareId?: string) {
  db.prepare('INSERT INTO events (profile_id, at, kind, text, share_id) VALUES (?, ?, ?, ?, ?)').run(profileId, nowIso(), kind, text, shareId ?? null);
}

export function listEvents(db: DB, profileId: string, limit = 100) {
  return db.prepare('SELECT id, at, kind, text FROM events WHERE profile_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(profileId, limit);
}
