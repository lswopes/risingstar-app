// Data access and business rules. Routes call these; tests can too.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { nowIso, type DB } from './db.ts';
import { hashPassword } from './auth.ts';
import {
  CATEGORIES,
  CATEGORY_IDS,
  buildShareBundle,
  categorize,
  summarize,
  type ProfileRow,
  type Resource,
  type ResourceRow
} from './fhir.ts';
import { encodeShl, encrypt, newKey, newShareId } from './shl.ts';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const id = () => crypto.randomUUID();

// ---------- Users and profiles ----------

export function createUser(db: DB, input: { name: string; email: string; password: string; birthDate?: string }) {
  const name = input.name?.trim();
  const email = input.email?.trim().toLowerCase();
  if (!name) throw new AppError(400, 'Enter your name.');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AppError(400, 'Enter a valid email address.');
  if (!input.password || input.password.length < 8) throw new AppError(400, 'Use a password of at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AppError(409, 'An account with this email already exists.');
  const userId = id();
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, email, name, hashPassword(input.password), nowIso());
  const parts = name.split(/\s+/);
  const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
  const family = parts.length > 1 ? parts.at(-1)! : '';
  const profile = createProfile(db, userId, { givenName: given, familyName: family, birthDate: input.birthDate, relationship: 'self' });
  return { userId, profileId: profile.id };
}

export function createProfile(
  db: DB,
  ownerId: string,
  input: { givenName: string; familyName: string; birthDate?: string; relationship: string }
) {
  const given = input.givenName?.trim();
  if (!given) throw new AppError(400, 'Enter a first name.');
  const relationship = ['self', 'child', 'parent', 'spouse', 'other'].includes(input.relationship) ? input.relationship : 'other';
  const birth = input.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(input.birthDate) ? input.birthDate : null;
  const pid = id();
  db.prepare('INSERT INTO profiles (id, owner_user_id, given_name, family_name, birth_date, relationship, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(pid, ownerId, given, input.familyName?.trim() || '', birth, relationship, nowIso());
  logEvent(db, pid, 'account', relationship === 'self' ? 'Your RisingStar record was created' : `Caregiver profile created for ${given}`);
  return { id: pid };
}

export function listProfiles(db: DB, ownerId: string) {
  return db.prepare('SELECT id, given_name, family_name, birth_date, relationship FROM profiles WHERE owner_user_id = ? ORDER BY relationship = \'self\' DESC, created_at').all(ownerId) as unknown as (ProfileRow & { relationship: string })[];
}

/** Load a profile the user owns, or throw 404 (never reveal other people's profiles). */
export function ownedProfile(db: DB, ownerId: string, profileId: string) {
  const p = db.prepare('SELECT id, given_name, family_name, birth_date, relationship FROM profiles WHERE id = ? AND owner_user_id = ?').get(profileId, ownerId) as
    | (ProfileRow & { relationship: string })
    | undefined;
  if (!p) throw new AppError(404, 'Profile not found.');
  return p;
}

// ---------- Records ----------

export function addResources(db: DB, profileId: string, resources: Resource[], source: { name: string; kind: 'imported' | 'patient' }) {
  const insert = db.prepare('INSERT INTO resources (id, profile_id, category, resource_type, json, source_name, source_kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  let added = 0;
  for (const r of resources) {
    const category = categorize(r);
    if (!category) continue;
    const copy = structuredClone(r);
    delete copy.id;
    insert.run(id(), profileId, category, r.resourceType, JSON.stringify(copy), source.name, source.kind, nowIso());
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

export function getRecord(db: DB, profileId: string) {
  const rows = db.prepare('SELECT id, category, json, source_name, source_kind, created_at FROM resources WHERE profile_id = ? ORDER BY created_at').all(profileId) as unknown as (ResourceRow & { created_at: string })[];
  const categories = CATEGORIES.map((c) => ({
    ...c,
    items: rows
      .filter((r) => r.category === c.id)
      .map((r) => ({ id: r.id, ...summarize(JSON.parse(r.json)), sourceName: r.source_name, sourceKind: r.source_kind, addedAt: r.created_at }))
  }));
  const sources = [...new Set(rows.filter((r) => r.source_kind === 'imported').map((r) => r.source_name))];
  return { categories, sources };
}

export function deleteResource(db: DB, profileId: string, resourceId: string) {
  const res = db.prepare('DELETE FROM resources WHERE id = ? AND profile_id = ?').run(resourceId, profileId);
  if (!res.changes) throw new AppError(404, 'Item not found.');
}

// ---------- Shares ----------

export interface ShareRow {
  id: string; profile_id: string; facility: string; categories: string; label: string; key: string; jwe: string;
  is_card: number; exp: number; created_at: string; revoked_at: string | null; first_opened_at: string | null;
}

export const isActive = (s: Pick<ShareRow, 'revoked_at' | 'exp'>) => !s.revoked_at && s.exp > Date.now() / 1000;

export function shareLink(baseUrl: string, s: Pick<ShareRow, 'id' | 'key' | 'exp' | 'label'>) {
  return `${baseUrl}/desk#` + encodeShl({ url: `${baseUrl}/shl/${s.id}`, key: s.key, exp: s.exp, label: s.label });
}

export async function createShare(
  db: DB,
  baseUrl: string,
  profile: ProfileRow,
  input: { facility: string; categories: string[]; hours: number; isCard?: boolean }
) {
  const facility = String(input.facility || '').trim().slice(0, 120);
  if (!facility) throw new AppError(400, 'Choose who you are sharing with.');
  const categories = [...new Set((input.categories || []).filter((c) => CATEGORY_IDS.includes(c)))];
  if (!categories.length) throw new AppError(400, 'Choose at least one kind of information to share.');
  const hours = Number(input.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 366) throw new AppError(400, 'Choose how long the share lasts.');

  const rows = db.prepare(`SELECT id, category, json, source_name, source_kind FROM resources WHERE profile_id = ? AND category IN (${categories.map(() => '?').join(',')}) ORDER BY created_at`)
    .all(profile.id, ...categories) as unknown as ResourceRow[];
  if (!rows.length) throw new AppError(400, 'There is nothing in those categories to share yet.');

  const createdAt = nowIso();
  const bundle = buildShareBundle(profile, rows, { facility, sharedAt: createdAt });
  const key = newKey();
  const shareId = newShareId();
  const exp = Math.floor(Date.now() / 1000 + hours * 3600);
  const label = input.isCard ? `${profile.given_name}'s RisingStar card` : `${profile.given_name} ${profile.family_name}`.trim() + ` for ${facility}`;
  const jwe = await encrypt(JSON.stringify(bundle), key);
  db.prepare('INSERT INTO shares (id, profile_id, facility, categories, label, key, jwe, is_card, exp, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(shareId, profile.id, facility, JSON.stringify(categories), label.slice(0, 80), key, jwe, input.isCard ? 1 : 0, exp, createdAt);
  const names = categories.map((c) => CATEGORIES.find((x) => x.id === c)!.label).join(', ');
  logEvent(db, profile.id, 'share', input.isCard ? `Wallet card created (${names})` : `You shared ${names} with ${facility}`, shareId);
  return shareView(db, baseUrl, getShare(db, shareId)!);
}

export function getShare(db: DB, shareId: string) {
  return db.prepare('SELECT * FROM shares WHERE id = ?').get(shareId) as ShareRow | undefined;
}

export async function shareView(db: DB, baseUrl: string, s: ShareRow) {
  const active = isActive(s);
  const link = active ? shareLink(baseUrl, s) : null;
  return {
    id: s.id,
    facility: s.facility,
    categories: JSON.parse(s.categories) as string[],
    isCard: !!s.is_card,
    createdAt: s.created_at,
    expiresAt: new Date(s.exp * 1000).toISOString(),
    revokedAt: s.revoked_at,
    firstOpenedAt: s.first_opened_at,
    active,
    link,
    // One pixel per module; the app scales it up with crisp (pixelated) edges so cameras read it reliably.
    qrPng: link ? await QRCode.toDataURL(link, { errorCorrectionLevel: 'M', margin: 4, scale: 1 }) : null
  };
}

export async function listShares(db: DB, baseUrl: string, profileId: string) {
  const rows = db.prepare('SELECT * FROM shares WHERE profile_id = ? ORDER BY created_at DESC').all(profileId) as unknown as ShareRow[];
  return Promise.all(rows.map((s) => shareView(db, baseUrl, s)));
}

export function ownedShare(db: DB, ownerId: string, shareId: string) {
  const s = db.prepare('SELECT s.* FROM shares s JOIN profiles p ON p.id = s.profile_id WHERE s.id = ? AND p.owner_user_id = ?').get(shareId, ownerId) as ShareRow | undefined;
  if (!s) throw new AppError(404, 'Share not found.');
  return s;
}

export function revokeShare(db: DB, s: ShareRow) {
  if (s.revoked_at) return;
  db.prepare('UPDATE shares SET revoked_at = ? WHERE id = ?').run(nowIso(), s.id);
  logEvent(db, s.profile_id, 'revoke', s.is_card ? 'You cancelled your wallet card' : `You ended your share with ${s.facility}`, s.id);
}

export function shareRows(db: DB, s: ShareRow) {
  const cats = JSON.parse(s.categories) as string[];
  return db.prepare(`SELECT id, category, json, source_name, source_kind FROM resources WHERE profile_id = ? AND category IN (${cats.map(() => '?').join(',')}) ORDER BY created_at`)
    .all(s.profile_id, ...cats) as unknown as ResourceRow[];
}

/** Called when a reader requests the manifest. Records who opened it. */
export function recordOpen(db: DB, s: ShareRow, recipient: string) {
  const who = recipient.trim().slice(0, 120) || 'An unnamed reader';
  if (!s.first_opened_at) db.prepare('UPDATE shares SET first_opened_at = ? WHERE id = ?').run(nowIso(), s.id);
  const recent = db.prepare("SELECT 1 FROM events WHERE share_id = ? AND kind = 'view' AND text = ? AND at > ?")
    .get(s.id, `${who} opened your shared record`, new Date(Date.now() - 60_000).toISOString());
  if (!recent) logEvent(db, s.profile_id, 'view', `${who} opened your shared record`, s.id);
}

// ---------- Activity ----------

export function logEvent(db: DB, profileId: string, kind: string, text: string, shareId?: string) {
  db.prepare('INSERT INTO events (profile_id, at, kind, text, share_id) VALUES (?, ?, ?, ?, ?)').run(profileId, nowIso(), kind, text, shareId ?? null);
}

export function listEvents(db: DB, profileId: string, limit = 100) {
  return db.prepare('SELECT id, at, kind, text FROM events WHERE profile_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(profileId, limit);
}
