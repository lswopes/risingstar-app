// Password hashing (scrypt) and cookie sessions.
import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.ts';

export const SESSION_COOKIE = 'rs_session';
const SESSION_DAYS = 7;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export function createSession(db: DB, userId: string): { token: string; expires: Date } {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires.getTime());
  return { token, expires };
}

export function deleteSession(db: DB, token: string) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export interface SessionUser { id: string; email: string; name: string; identity_verified: number }

export function userFromRequest(db: DB, req: FastifyRequest): SessionUser | null {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  const row = db
    .prepare('SELECT u.id, u.email, u.name, u.identity_verified, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?')
    .get(token) as (SessionUser & { expires_at: number }) | undefined;
  if (!row) return null;
  if (row.expires_at < Date.now()) { deleteSession(db, token); return null; }
  return { id: row.id, email: row.email, name: row.name, identity_verified: row.identity_verified };
}

/** Use as a preHandler: rejects with 401 when no valid session. */
export function requireUser(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = userFromRequest(db, req);
    if (!user) return reply.code(401).send({ error: 'Please sign in.' });
    (req as FastifyRequest & { user: SessionUser }).user = user;
  };
}

export function currentUser(req: FastifyRequest): SessionUser {
  return (req as FastifyRequest & { user: SessionUser }).user;
}

// ---------- Clinic (front desk) sessions ----------

export const DESK_COOKIE = 'rs_desk';
const DESK_SESSION_HOURS = 12;

export interface DeskUser { id: string; email: string; name: string; clinic_id: string; clinic_name: string }

export function createDeskSession(db: DB, clinicUserId: string): { token: string; expires: Date } {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + DESK_SESSION_HOURS * 3600e3);
  db.prepare('INSERT INTO clinic_sessions (token, clinic_user_id, expires_at) VALUES (?, ?, ?)').run(token, clinicUserId, expires.getTime());
  return { token, expires };
}

export function deleteDeskSession(db: DB, token: string) {
  db.prepare('DELETE FROM clinic_sessions WHERE token = ?').run(token);
}

export function deskUserFromRequest(db: DB, req: FastifyRequest): DeskUser | null {
  const token = req.cookies?.[DESK_COOKIE];
  if (!token) return null;
  const row = db
    .prepare(`SELECT cu.id, cu.email, cu.name, cu.clinic_id, c.name AS clinic_name, s.expires_at
              FROM clinic_sessions s JOIN clinic_users cu ON cu.id = s.clinic_user_id JOIN clinics c ON c.id = cu.clinic_id
              WHERE s.token = ?`)
    .get(token) as (DeskUser & { expires_at: number }) | undefined;
  if (!row) return null;
  if (row.expires_at < Date.now()) { deleteDeskSession(db, token); return null; }
  const { expires_at: _e, ...user } = row;
  return user;
}

export function requireDesk(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = deskUserFromRequest(db, req);
    if (!user) return reply.code(401).send({ error: 'Please sign in to the front desk.' });
    (req as FastifyRequest & { desk: DeskUser }).desk = user;
  };
}

export function currentDesk(req: FastifyRequest): DeskUser {
  return (req as FastifyRequest & { desk: DeskUser }).desk;
}
