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
