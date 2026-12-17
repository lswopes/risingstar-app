// Sharing with clinics through SMART Health Links.
// A share names the categories to send, not a frozen copy: every read builds the bundle from
// the patient's current record, so a clinic with ongoing access sees updates.
import QRCode from 'qrcode';
import { nowIso, type DB } from './db.ts';
import { CATEGORIES, CATEGORY_IDS, buildShareBundle, type ProfileRow, type ResourceRow } from './fhir.ts';
import { encodeShl, encrypt, newKey, newShareId } from './shl.ts';
import { AppError, logEvent, type Actor } from './store.ts';

export interface ShareRow {
  id: string; profile_id: string; clinic_id: string | null; facility: string; categories: string; label: string; key: string;
  is_card: number; exp: number | null; created_by_user_id: string | null; created_at: string; revoked_at: string | null; first_opened_at: string | null;
}

/** Durations patients can pick, in hours. null means "until I stop sharing". */
export const SHARE_DURATIONS = [
  { hours: 24, label: '1 day' },
  { hours: 24 * 7, label: '1 week' },
  { hours: 24 * 30, label: '1 month' },
  { hours: null, label: 'Until I stop' }
] as const;
const CARD_HOURS = 24 * 365;

export const isActive = (s: Pick<ShareRow, 'revoked_at' | 'exp'>) => !s.revoked_at && (s.exp === null || s.exp > Date.now() / 1000);
export const ACTIVE_SQL = 's.revoked_at IS NULL AND (s.exp IS NULL OR s.exp > CAST(strftime(\'%s\', \'now\') AS INTEGER))';

export function shareLink(baseUrl: string, s: Pick<ShareRow, 'id' | 'key' | 'exp' | 'label'>) {
  // Flag L: a long-lived link whose contents can change, so readers fetch it fresh each time.
  return `${baseUrl}/desk#` + encodeShl({ url: `${baseUrl}/shl/${s.id}`, key: s.key, exp: s.exp ?? undefined, flag: 'L', label: s.label });
}

export async function createShare(
  db: DB, baseUrl: string, profile: ProfileRow, by: Actor,
  input: { clinicId?: string; facility?: string; categories: string[]; hours: number | null; isCard?: boolean }
) {
  let clinicId: string | null = null;
  let facility: string;
  if (input.isCard) {
    facility = 'Emergency wallet card';
  } else if (input.clinicId) {
    const c = db.prepare('SELECT id, name FROM clinics WHERE id = ?').get(input.clinicId) as { id: string; name: string } | undefined;
    if (!c) throw new AppError(400, 'Choose who you are sharing with.');
    clinicId = c.id; facility = c.name;
  } else {
    facility = String(input.facility || '').trim().slice(0, 120);
    if (!facility) throw new AppError(400, 'Choose who you are sharing with.');
  }
  const categories = [...new Set((input.categories || []).filter((c) => CATEGORY_IDS.includes(c)))];
  if (!categories.length) throw new AppError(400, 'Choose at least one kind of information to share.');
  let hours: number | null;
  if (input.isCard) hours = CARD_HOURS;
  else if (input.hours === null) hours = null;
  else {
    hours = Number(input.hours);
    if (!SHARE_DURATIONS.some((d) => d.hours === hours)) throw new AppError(400, 'Choose how long to share: 1 day, 1 week, 1 month, or until you stop.');
  }
  const count = (db.prepare(`SELECT COUNT(*) AS n FROM resources WHERE profile_id = ? AND category IN (${categories.map(() => '?').join(',')})`)
    .get(profile.id, ...categories) as { n: number }).n;
  if (!count) throw new AppError(400, 'There is nothing in those categories to share yet.');

  const id = newShareId();
  const exp = hours === null ? null : Math.floor(Date.now() / 1000 + hours * 3600);
  const label = (input.isCard ? `${profile.given_name}'s RisingStar card` : `${profile.given_name} ${profile.family_name}`.trim() + ` for ${facility}`).slice(0, 80);
  db.prepare('INSERT INTO shares (id, profile_id, clinic_id, facility, categories, label, key, is_card, exp, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, profile.id, clinicId, facility, JSON.stringify(categories), label, newKey(), input.isCard ? 1 : 0, exp, by.id, nowIso());
  const names = categories.map((c) => CATEGORIES.find((x) => x.id === c)!.label).join(', ');
  const until = hours === null ? 'until you stop sharing' : `for ${SHARE_DURATIONS.find((d) => d.hours === hours)?.label ?? `${Math.round(hours / 24)} days`}`;
  logEvent(db, profile.id, 'share', input.isCard ? `Wallet card created (${names})` : `${by.name} shared ${names} with ${facility} ${until}`, id);
  return shareView(baseUrl, getShare(db, id)!);
}

export function getShare(db: DB, shareId: string) {
  return db.prepare('SELECT * FROM shares WHERE id = ?').get(shareId) as ShareRow | undefined;
}

export async function shareView(baseUrl: string, s: ShareRow) {
  const active = isActive(s);
  const link = active ? shareLink(baseUrl, s) : null;
  return {
    id: s.id,
    facility: s.facility,
    clinicId: s.clinic_id,
    categories: JSON.parse(s.categories) as string[],
    isCard: !!s.is_card,
    createdAt: s.created_at,
    expiresAt: s.exp === null ? null : new Date(s.exp * 1000).toISOString(),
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
  return Promise.all(rows.map((s) => shareView(baseUrl, s)));
}

/** Load a share on a record the user can use at "full" level. */
export function shareForUser(db: DB, shareId: string) {
  const s = getShare(db, shareId);
  if (!s) throw new AppError(404, 'Share not found.');
  return s;
}

export function revokeShare(db: DB, s: ShareRow, by: Actor) {
  if (s.revoked_at) return;
  db.prepare('UPDATE shares SET revoked_at = ? WHERE id = ?').run(nowIso(), s.id);
  logEvent(db, s.profile_id, 'revoke', s.is_card ? `${by.name} cancelled the wallet card` : `${by.name} stopped sharing with ${s.facility}`, s.id);
}

export function rowsForCategories(db: DB, profileId: string, categories: string[]) {
  if (!categories.length) return [];
  return db.prepare(`SELECT id, category, json, source_name, source_kind, origin_clinic_id, created_at FROM resources
                     WHERE profile_id = ? AND category IN (${categories.map(() => '?').join(',')}) ORDER BY created_at`)
    .all(profileId, ...categories) as unknown as (ResourceRow & { origin_clinic_id: string | null; created_at: string })[];
}

export const shareRows = (db: DB, s: ShareRow) => rowsForCategories(db, s.profile_id, JSON.parse(s.categories));

export const WITHHELD_NOTES_SYSTEM = 'https://risingstar.health/fhir/CodeSystem/withheld-provider-notes';

/**
 * The encrypted bundle for a share, built from the record as it is right now.
 * Provider notes go only to signed-in clinic staff: the patient holds the link and its key,
 * so anything sent to an anonymous reader is something the patient could read too. When notes
 * are held back, the bundle says how many, so the reader can tell staff to sign in.
 */
export async function shareJwe(db: DB, s: ShareRow, opts: { includeNotes: boolean }) {
  const profile = db.prepare('SELECT id, given_name, family_name, birth_date FROM profiles WHERE id = ?').get(s.profile_id) as unknown as ProfileRow;
  const all = shareRows(db, s);
  const rows = opts.includeNotes ? all : all.filter((r) => r.category !== 'notes');
  const withheld = all.length - rows.length;
  const bundle = buildShareBundle(profile, rows, { facility: s.facility, sharedAt: nowIso() }) as any;
  if (withheld) {
    bundle.meta = { ...(bundle.meta ?? {}), tag: [{ system: WITHHELD_NOTES_SYSTEM, code: String(withheld), display: `${withheld} provider note${withheld === 1 ? '' : 's'} sent only to signed-in RisingStar clinics` }] };
  }
  return encrypt(JSON.stringify(bundle), s.key);
}

/** Called when a reader requests the manifest. Records who opened it. */
export function recordOpen(db: DB, s: ShareRow, recipient: string, deskClinicId?: string) {
  const who = recipient.trim().slice(0, 120) || 'An unnamed reader';
  if (!s.first_opened_at) db.prepare('UPDATE shares SET first_opened_at = ? WHERE id = ?').run(nowIso(), s.id);
  const text = `${who} opened your shared record`;
  const recent = db.prepare("SELECT 1 FROM events WHERE share_id = ? AND kind = 'view' AND text = ? AND at > ?").get(s.id, text, new Date(Date.now() - 60_000).toISOString());
  if (!recent) logEvent(db, s.profile_id, 'view', text, s.id);
  // A signed-in front desk from the clinic the share is for has now seen everything in it.
  if (deskClinicId && deskClinicId === s.clinic_id) markSeen(db, deskClinicId, s.profile_id);
}

export function markSeen(db: DB, clinicId: string, profileId: string) {
  db.prepare(`INSERT INTO clinic_patients (clinic_id, profile_id, seen_at) VALUES (?, ?, ?)
              ON CONFLICT (clinic_id, profile_id) DO UPDATE SET seen_at = excluded.seen_at`).run(clinicId, profileId, nowIso());
}
