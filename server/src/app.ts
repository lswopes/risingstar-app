// Builds the Fastify app. index.ts starts it; tests call buildApp() directly.
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { openDb, type DB } from './db.ts';
import { SESSION_COOKIE, createSession, currentUser, deleteSession, requireUser, verifyPassword } from './auth.ts';
import { CATEGORIES, intakeToResource, type IntakeItem } from './fhir.ts';
import { DEMO_SOURCES, FACILITIES, getDemoSource } from './demo-sources.ts';
import { sharePdf } from './pdf.ts';
import * as store from './store.ts';
import { AppError } from './store.ts';
import { FHIR_JSON } from './shl.ts';

export interface AppOptions {
  dbFile?: string;
  baseUrl?: string;
  webDist?: string | null;
  secureCookies?: boolean;
  logger?: boolean;
}

export async function buildApp(opts: AppOptions = {}): Promise<{ app: FastifyInstance; db: DB }> {
  const db = openDb(opts.dbFile ?? ':memory:');
  const baseUrl = (opts.baseUrl ?? 'http://localhost:3000').replace(/\/$/, '');
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 2 * 1024 * 1024, trustProxy: true });

  await app.register(cookie);

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    if (req.url.startsWith('/shl/')) {
      // Readers on other sites (such as the CMS Kill the Clipboard reader) call these from the browser.
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.url.startsWith('/api/') || req.url.startsWith('/shl/')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof AppError) return reply.code(err.status).send({ error: err.message });
    if (err.validation) return reply.code(400).send({ error: 'Some fields are missing or invalid.' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong on our side. Please try again.' });
  });

  const auth = { preHandler: requireUser(db) };
  const setSession = (reply: FastifyReply, userId: string) => {
    const s = createSession(db, userId);
    reply.setCookie(SESSION_COOKIE, s.token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !!opts.secureCookies, expires: s.expires });
  };

  // ---------- Health and reference data ----------
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/meta', async () => ({
    categories: CATEGORIES,
    facilities: FACILITIES,
    sources: DEMO_SOURCES.map(({ id, name, ehr, description }) => ({ id, name, ehr, description }))
  }));

  // ---------- Accounts ----------
  app.post('/api/auth/register', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const { userId } = store.createUser(db, { name: b.name, email: b.email, password: b.password, birthDate: b.birthDate });
    setSession(reply, userId);
    return { ok: true };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const row = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(String(b.email ?? '').trim().toLowerCase()) as
      | { id: string; password_hash: string }
      | undefined;
    if (!row || !verifyPassword(String(b.password ?? ''), row.password_hash)) throw new AppError(401, 'That email and password don\'t match.');
    setSession(reply, row.id);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) deleteSession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', auth, async (req) => {
    const user = currentUser(req);
    const profiles = store.listProfiles(db, user.id).map((p) => ({
      id: p.id, givenName: p.given_name, familyName: p.family_name, birthDate: p.birth_date, relationship: p.relationship
    }));
    return { user: { id: user.id, name: user.name, email: user.email, identityVerified: !!user.identity_verified }, profiles };
  });

  // Prototype stand-in for IAL2 identity verification (CLEAR, ID.me, mobile driver's license).
  app.post('/api/me/verify-identity', auth, async (req) => {
    db.prepare('UPDATE users SET identity_verified = 1 WHERE id = ?').run(currentUser(req).id);
    return { ok: true, identityVerified: true };
  });

  // ---------- Profiles (self and caregiver) ----------
  app.post('/api/profiles', auth, async (req) => {
    const b = (req.body ?? {}) as any;
    if (b.relationship !== 'self' && !b.authorityConfirmed) throw new AppError(400, 'Confirm that you have authority to manage this person\'s health information.');
    return store.createProfile(db, currentUser(req).id, { givenName: b.givenName, familyName: b.familyName, birthDate: b.birthDate, relationship: b.relationship });
  });

  app.get('/api/profiles/:pid/record', auth, async (req) => {
    const { pid } = req.params as { pid: string };
    store.ownedProfile(db, currentUser(req).id, pid);
    return store.getRecord(db, pid);
  });

  app.post('/api/profiles/:pid/import', auth, async (req) => {
    const { pid } = req.params as { pid: string };
    const profile = store.ownedProfile(db, currentUser(req).id, pid);
    const b = (req.body ?? {}) as any;
    let name: string;
    let resources;
    if (b.sourceId) {
      const src = getDemoSource(String(b.sourceId));
      if (!src) throw new AppError(404, 'Unknown provider.');
      name = `${src.name} (${src.ehr})`;
      resources = src.resources;
    } else {
      name = String(b.sourceName || 'Uploaded file').trim().slice(0, 120);
      resources = store.resourcesFromBundle(b.bundle);
    }
    const added = store.addResources(db, profile.id, resources, { name, kind: 'imported' });
    if (!added) throw new AppError(400, 'No supported records were found in that file.');
    store.logEvent(db, profile.id, 'import', `${added} record${added === 1 ? '' : 's'} imported from ${name}`);
    return { added, source: name };
  });

  app.post('/api/profiles/:pid/intake', auth, async (req) => {
    const { pid } = req.params as { pid: string };
    const user = currentUser(req);
    const profile = store.ownedProfile(db, user.id, pid);
    const items = ((req.body as any)?.items ?? []) as IntakeItem[];
    if (!Array.isArray(items) || !items.length) throw new AppError(400, 'Add at least one item.');
    if (items.length > 50) throw new AppError(400, 'Add up to 50 items at a time.');
    let resources;
    try { resources = items.map(intakeToResource); } catch (e: any) { throw new AppError(400, e.message); }
    const who = profile.relationship === 'self' ? 'Entered by you' : `Entered by ${user.name} (caregiver)`;
    const added = store.addResources(db, profile.id, resources, { name: who, kind: 'patient' });
    store.logEvent(db, profile.id, 'intake', `${added} item${added === 1 ? '' : 's'} added to your record`);
    return { added };
  });

  app.delete('/api/profiles/:pid/resources/:rid', auth, async (req) => {
    const { pid, rid } = req.params as { pid: string; rid: string };
    store.ownedProfile(db, currentUser(req).id, pid);
    store.deleteResource(db, pid, rid);
    return { ok: true };
  });

  // ---------- Shares ----------
  app.get('/api/profiles/:pid/shares', auth, async (req) => {
    const { pid } = req.params as { pid: string };
    store.ownedProfile(db, currentUser(req).id, pid);
    return { shares: await store.listShares(db, baseUrl, pid) };
  });

  app.post('/api/profiles/:pid/shares', auth, async (req) => {
    const { pid } = req.params as { pid: string };
    const profile = store.ownedProfile(db, currentUser(req).id, pid);
    const b = (req.body ?? {}) as any;
    return store.createShare(db, baseUrl, profile, { facility: b.facility, categories: b.categories, hours: b.hours, isCard: !!b.isCard });
  });

  app.post('/api/shares/:sid/revoke', auth, async (req) => {
    const s = store.ownedShare(db, currentUser(req).id, (req.params as { sid: string }).sid);
    store.revokeShare(db, s);
    return { ok: true };
  });

  app.get('/api/shares/:sid/pdf', auth, async (req, reply) => {
    const s = store.ownedShare(db, currentUser(req).id, (req.params as { sid: string }).sid);
    const profile = store.ownedProfile(db, currentUser(req).id, s.profile_id);
    const pdf = await sharePdf(profile, store.shareRows(db, s), { facility: s.facility, createdAt: s.created_at, exp: s.exp });
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `attachment; filename="risingstar-summary-${s.created_at.slice(0, 10)}.pdf"`);
    return reply.send(pdf);
  });

  app.get('/api/profiles/:pid/events', auth, async (req) => {
    const { pid } = req.params as { pid: string };
    store.ownedProfile(db, currentUser(req).id, pid);
    return { events: store.listEvents(db, pid) };
  });

  // ---------- SMART Health Link endpoints (public; possession of the link is the credential) ----------
  app.options('/shl/*', async (_req, reply) => reply.code(204).send());

  const usableShare = (sid: string) => {
    const s = /^[A-Za-z0-9_-]{43}$/.test(sid) ? store.getShare(db, sid) : undefined;
    if (!s || !store.isActive(s)) throw new AppError(404, 'This link is no longer available.');
    return s;
  };

  app.post('/shl/:sid', async (req) => {
    const s = usableShare((req.params as { sid: string }).sid);
    const b = (req.body ?? {}) as any;
    if (!b.recipient || typeof b.recipient !== 'string') throw new AppError(400, 'recipient is required');
    store.recordOpen(db, s, b.recipient);
    const embed = Number(b.embeddedLengthMax || 0) >= s.jwe.length;
    return { files: [embed ? { contentType: FHIR_JSON, embedded: s.jwe } : { contentType: FHIR_JSON, location: `${baseUrl}/shl/${s.id}/file` }] };
  });

  app.get('/shl/:sid/file', async (req, reply) => {
    const s = usableShare((req.params as { sid: string }).sid);
    reply.header('Content-Type', 'application/jose');
    return reply.send(s.jwe);
  });

  // ---------- Web app ----------
  if (opts.webDist && fs.existsSync(path.join(opts.webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: opts.webDist, wildcard: false });
    app.get('/desk', async (_req, reply) => reply.sendFile('desk.html'));
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/shl/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  return { app, db };
}
