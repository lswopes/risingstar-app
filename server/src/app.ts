// Builds the Fastify app. index.ts starts it; tests call buildApp() directly.
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { openDb, type DB } from './db.ts';
import {
  DESK_COOKIE, SESSION_COOKIE, createDeskSession, createSession, currentDesk, currentUser, deleteDeskSession, deleteSession,
  deskUserFromRequest, requireDesk, requireUser, verifyPassword
} from './auth.ts';
import { CATEGORIES, intakeToResource, summarize, type IntakeItem } from './fhir.ts';
import { DEMO_SOURCES, getDemoSource } from './demo-sources.ts';
import { sharePdf } from './pdf.ts';
import * as store from './store.ts';
import { AppError } from './store.ts';
import * as shares from './shares.ts';
import * as clinic from './clinic.ts';
import * as forms from './forms.ts';
import * as notes from './notes.ts';
import { buildPkpass, type WalletConfig } from './wallet.ts';
import { FHIR_JSON } from './shl.ts';

export interface AppOptions {
  dbFile?: string;
  baseUrl?: string;
  webDist?: string | null;
  secureCookies?: boolean;
  logger?: boolean;
  wallet?: WalletConfig | null;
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
  const desk = { preHandler: requireDesk(db) };
  const cookieOpts = (expires: Date) => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: !!opts.secureCookies, expires });
  const body = (req: FastifyRequest) => (req.body ?? {}) as any;
  const param = (req: FastifyRequest, k: string) => (req.params as Record<string, string>)[k];
  /** The profile in the URL, if the signed-in user may use it at this level. */
  const profileFor = (req: FastifyRequest, need: store.Access = 'view') => store.requireProfile(db, currentUser(req).id, param(req, 'pid'), need).profile;
  const deskClinic = (req: FastifyRequest) => { const d = currentDesk(req); return { id: d.clinic_id, name: d.clinic_name }; };

  // ---------- Health and reference data ----------
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/meta', async () => ({
    categories: CATEGORIES,
    clinics: clinic.listClinics(db),
    durations: shares.SHARE_DURATIONS,
    sources: DEMO_SOURCES.map(({ id, name, ehr, description }) => ({ id, name, ehr, description })),
    walletEnabled: !!opts.wallet
  }));

  // ---------- Accounts ----------
  app.post('/api/auth/register', async (req, reply) => {
    const b = body(req);
    const { userId } = store.createUser(db, { name: b.name, email: b.email, password: b.password, birthDate: b.birthDate });
    const s = createSession(db, userId);
    reply.setCookie(SESSION_COOKIE, s.token, cookieOpts(s.expires));
    return { ok: true };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const b = body(req);
    const row = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(String(b.email ?? '').trim().toLowerCase()) as { id: string; password_hash: string } | undefined;
    if (!row || !verifyPassword(String(b.password ?? ''), row.password_hash)) throw new AppError(401, "That email and password don't match.");
    const s = createSession(db, row.id);
    reply.setCookie(SESSION_COOKIE, s.token, cookieOpts(s.expires));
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
    const profiles = store.listProfiles(db, user.id).map((p) => ({ ...p, badges: badgesFor(db, p.id) }));
    const c = store.listConnections(db, user);
    return {
      user: { id: user.id, name: user.name, email: user.email, identityVerified: !!user.identity_verified },
      profiles,
      pendingConnections: c.requestsToApprove.length + c.invitesToAccept.length
    };
  });

  // Prototype stand-in for IAL2 identity verification (CLEAR, ID.me, mobile driver's license).
  app.post('/api/me/verify-identity', auth, async (req) => {
    db.prepare('UPDATE users SET identity_verified = 1 WHERE id = ?').run(currentUser(req).id);
    return { ok: true, identityVerified: true };
  });

  // ---------- People: children, connections, caregivers ----------
  app.post('/api/profiles/child', auth, async (req) => store.createChildProfile(db, currentUser(req), body(req)));

  app.get('/api/connections', auth, async (req) => store.listConnections(db, currentUser(req)));
  app.post('/api/connections/request', auth, async (req) => { store.requestAccess(db, currentUser(req), body(req)); return { ok: true }; });
  app.post('/api/profiles/:pid/caregivers', auth, async (req) => store.inviteCaregiver(db, currentUser(req), profileFor(req, 'owner'), body(req)));
  app.post('/api/connections/:id/approve', auth, async (req) => { store.approveRequest(db, currentUser(req), param(req, 'id'), body(req).level); return { ok: true }; });
  app.post('/api/connections/:id/accept', auth, async (req) => { store.acceptInvite(db, currentUser(req), param(req, 'id')); return { ok: true }; });
  app.post('/api/connections/:id/decline', auth, async (req) => { store.declineConnection(db, currentUser(req), param(req, 'id')); return { ok: true }; });
  app.post('/api/connections/:id/remove', auth, async (req) => { store.removeConnection(db, currentUser(req), param(req, 'id')); return { ok: true }; });
  app.post('/api/connections/:id/level', auth, async (req) => { store.setConnectionLevel(db, currentUser(req), param(req, 'id'), body(req).level); return { ok: true }; });

  // ---------- Record ----------
  app.get('/api/profiles/:pid/record', auth, async (req) => store.getRecord(db, profileFor(req).id, (row) => notes.noteStatus(db, row)));

  // ---------- Provider notes ----------
  app.get('/api/profiles/:pid/notes/:rid', auth, async (req) => notes.readNote(db, profileFor(req).id, param(req, 'rid')));
  app.post('/api/profiles/:pid/notes/:rid/request', auth, async (req) => notes.requestNote(db, currentUser(req), profileFor(req, 'full').id, param(req, 'rid')));

  app.post('/api/profiles/:pid/import', auth, async (req) => {
    const profile = profileFor(req, 'full');
    const b = body(req);
    let name: string;
    let resources;
    let originClinicId: string | undefined;
    if (b.sourceId) {
      const src = getDemoSource(String(b.sourceId));
      if (!src) throw new AppError(404, 'Unknown provider.');
      name = `${src.name} (${src.ehr})`;
      resources = src.resources;
      // Notes from a provider that is on RisingStar can be requested from its front desk.
      originClinicId = src.clinic ? (db.prepare('SELECT id FROM clinics WHERE name = ?').get(src.clinic) as { id: string } | undefined)?.id : undefined;
    } else {
      name = String(b.sourceName || 'Uploaded file').trim().slice(0, 120);
      resources = store.resourcesFromBundle(b.bundle);
    }
    const added = store.addResources(db, profile.id, resources, { name, kind: 'imported', originClinicId });
    if (!added) throw new AppError(400, 'No supported records were found in that file.');
    store.logEvent(db, profile.id, 'import', `${added} record${added === 1 ? '' : 's'} imported from ${name}`);
    return { added, source: name };
  });

  app.post('/api/profiles/:pid/intake', auth, async (req) => {
    const user = currentUser(req);
    const profile = profileFor(req, 'full');
    const items = (body(req).items ?? []) as IntakeItem[];
    if (!Array.isArray(items) || !items.length) throw new AppError(400, 'Add at least one item.');
    if (items.length > 50) throw new AppError(400, 'Add up to 50 items at a time.');
    if (items.some((i) => i?.kind === 'note' || i?.kind === 'providerNote')) throw new AppError(400, 'Notes and visit summaries come from clinics.');
    let resources;
    try { resources = items.map(intakeToResource); } catch (e: any) { throw new AppError(400, e.message); }
    const who = profile.owner_user_id === user.id && profile.relationship === 'self' ? 'Entered by you' : `Entered by ${user.name} (caregiver)`;
    const added = store.addResources(db, profile.id, resources, { name: who, kind: 'patient' });
    store.logEvent(db, profile.id, 'intake', `${user.name} added ${added} item${added === 1 ? '' : 's'}`);
    return { added };
  });

  app.delete('/api/profiles/:pid/resources/:rid', auth, async (req) => {
    store.deleteResource(db, profileFor(req, 'full').id, param(req, 'rid'));
    return { ok: true };
  });

  app.get('/api/profiles/:pid/events', auth, async (req) => ({ events: store.listEvents(db, profileFor(req).id) }));

  // ---------- Shares ----------
  app.get('/api/profiles/:pid/shares', auth, async (req) => ({ shares: await shares.listShares(db, baseUrl, profileFor(req).id) }));

  app.post('/api/profiles/:pid/shares', auth, async (req) => {
    const profile = profileFor(req, 'full');
    const b = body(req);
    return shares.createShare(db, baseUrl, profile, currentUser(req), {
      clinicId: b.clinicId, facility: b.facility, categories: b.categories, hours: b.hours === null ? null : b.hours, isCard: !!b.isCard
    });
  });

  /** A share on a record the user can use at the given level. */
  const shareFor = (req: FastifyRequest, need: store.Access) => {
    const s = shares.getShare(db, param(req, 'sid'));
    if (!s || !store.accessFor(db, currentUser(req).id, s.profile_id)) throw new AppError(404, 'Share not found.');
    store.requireProfile(db, currentUser(req).id, s.profile_id, need);
    return s;
  };

  app.post('/api/shares/:sid/revoke', auth, async (req) => {
    shares.revokeShare(db, shareFor(req, 'full'), currentUser(req));
    return { ok: true };
  });

  app.get('/api/shares/:sid/pdf', auth, async (req, reply) => {
    const s = shareFor(req, 'view');
    const profile = store.getProfile(db, s.profile_id)!;
    // The patient downloads this PDF, so provider notes are counted, not printed.
    const rows = shares.shareRows(db, s);
    const visible = rows.filter((r) => r.category !== 'notes');
    const pdf = await sharePdf(profile, visible, { facility: s.facility, createdAt: s.created_at, exp: s.exp, hiddenNotes: rows.length - visible.length });
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `attachment; filename="risingstar-summary-${s.created_at.slice(0, 10)}.pdf"`);
    return reply.send(pdf);
  });

  app.get('/api/shares/:sid/pkpass', auth, async (req, reply) => {
    const s = shareFor(req, 'view');
    if (!s.is_card || !shares.isActive(s)) throw new AppError(400, 'Only an active wallet card can be added to Apple Wallet.');
    if (!opts.wallet) throw new AppError(501, 'Apple Wallet is not set up on this server yet. It needs an Apple Developer certificate; see docs/APPLE_WALLET.md. You can print the card in the meantime.');
    const profile = store.getProfile(db, s.profile_id)!;
    const allergies = shares.rowsForCategories(db, s.profile_id, ['allergies']).map((r) => summarize(JSON.parse(r.json)).title);
    const pass = buildPkpass(opts.wallet, {
      serial: s.id, link: shares.shareLink(baseUrl, s), name: `${profile.given_name} ${profile.family_name}`.trim(),
      birthDate: profile.birth_date, expiresAt: new Date(s.exp! * 1000).toISOString(), allergies
    });
    reply.header('Content-Type', 'application/vnd.apple.pkpass');
    reply.header('Content-Disposition', `attachment; filename="risingstar-card.pkpass"`);
    return reply.send(pass);
  });

  // ---------- Inbox: messages, forms, clinic updates ----------
  app.get('/api/profiles/:pid/messages', auth, async (req) => ({ threads: clinic.patientThreads(db, profileFor(req).id) }));

  app.get('/api/profiles/:pid/messages/:cid', auth, async (req) => {
    const profile = profileFor(req);
    const messages = clinic.thread(db, profile.id, param(req, 'cid'));
    if (store.accessFor(db, currentUser(req).id, profile.id) !== 'view') clinic.markRead(db, profile.id, param(req, 'cid'), 'clinic');
    const t = clinic.patientThreads(db, profile.id).find((x) => x.clinicId === param(req, 'cid'));
    if (!t) throw new AppError(404, 'Conversation not found.');
    return { ...t, messages };
  });

  app.post('/api/profiles/:pid/messages/:cid', auth, async (req) => {
    clinic.patientSendMessage(db, currentUser(req), profileFor(req, 'full').id, param(req, 'cid'), body(req).body);
    return { ok: true };
  });

  app.get('/api/profiles/:pid/forms', auth, async (req) => ({ forms: forms.listForms(db, profileFor(req).id) }));

  const formFor = (req: FastifyRequest, need: store.Access) => {
    const f = forms.getForm(db, param(req, 'fid'));
    if (!f || !store.accessFor(db, currentUser(req).id, f.profile_id)) throw new AppError(404, 'Form not found.');
    const { profile } = store.requireProfile(db, currentUser(req).id, f.profile_id, need);
    return { f, profile };
  };

  app.get('/api/forms/:fid', auth, async (req) => {
    const { f, profile } = formFor(req, 'view');
    return { ...forms.formView(db, f, { withTemplate: true }), patientName: `${profile.given_name} ${profile.family_name}`.trim() };
  });

  app.post('/api/forms/:fid/sign', auth, async (req) => {
    const { f, profile } = formFor(req, 'full');
    const user = currentUser(req);
    forms.signForm(db, f, user, store.signerRole(db, user.id, profile), body(req));
    return forms.formView(db, forms.getForm(db, f.id)!);
  });

  app.get('/api/forms/:fid/pdf', auth, async (req, reply) => {
    const { f, profile } = formFor(req, 'view');
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `inline; filename="${f.template_id}-${(f.signed_at ?? f.assigned_at).slice(0, 10)}.pdf"`);
    return reply.send(await forms.formPdf(db, f, profile));
  });

  app.get('/api/profiles/:pid/inbound', auth, async (req) => ({ items: clinic.listInbound(db, profileFor(req).id) }));

  app.post('/api/inbound/:id/:decision', auth, async (req) => {
    const pid = clinic.inboundProfile(db, param(req, 'id'));
    if (!pid || !store.accessFor(db, currentUser(req).id, pid)) throw new AppError(404, 'Update not found.');
    store.requireProfile(db, currentUser(req).id, pid, 'full');
    const decision = param(req, 'decision');
    if (decision !== 'accept' && decision !== 'decline') throw new AppError(404, 'Not found');
    clinic.decideInbound(db, currentUser(req), param(req, 'id'), decision === 'accept');
    return { ok: true };
  });

  // ---------- Front desk (clinic staff) ----------
  app.post('/api/desk/login', async (req, reply) => {
    const b = body(req);
    const row = db.prepare('SELECT id, password_hash FROM clinic_users WHERE email = ?').get(String(b.email ?? '').trim().toLowerCase()) as { id: string; password_hash: string } | undefined;
    if (!row || !verifyPassword(String(b.password ?? ''), row.password_hash)) throw new AppError(401, "That email and password don't match.");
    const s = createDeskSession(db, row.id);
    reply.setCookie(DESK_COOKIE, s.token, cookieOpts(s.expires));
    return { ok: true };
  });

  app.post('/api/desk/logout', async (req, reply) => {
    const token = req.cookies[DESK_COOKIE];
    if (token) deleteDeskSession(db, token);
    reply.clearCookie(DESK_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/desk/me', desk, async (req) => {
    const d = currentDesk(req);
    return { user: { name: d.name, email: d.email }, clinic: { id: d.clinic_id, name: d.clinic_name }, pendingNoteRequests: notes.pendingNoteRequests(db, d.clinic_id), templates: forms.TEMPLATES.map(({ id, title, summary }) => ({ id, title, summary })) };
  });

  app.get('/api/desk/note-requests', desk, async (req) => ({ requests: notes.listNoteRequests(db, currentDesk(req).clinic_id) }));
  app.post('/api/desk/note-requests/:id/:decision', desk, async (req) => {
    const decision = param(req, 'decision');
    if (decision !== 'release' && decision !== 'decline') throw new AppError(404, 'Not found');
    notes.respondToNoteRequest(db, deskClinic(req), currentDesk(req).name, param(req, 'id'), decision === 'release', body(req).reason);
    return { ok: true };
  });

  app.get('/api/desk/patients', desk, async (req) => ({ patients: clinic.listClinicPatients(db, currentDesk(req).clinic_id) }));

  app.get('/api/desk/patients/:pid', desk, async (req) => {
    const c = deskClinic(req);
    const pid = param(req, 'pid');
    const record = clinic.clinicRecord(db, c, pid);
    const summary = clinic.listClinicPatients(db, c.id).find((p) => p.profileId === pid)!;
    return {
      patient: summary,
      ...record,
      messages: clinic.thread(db, pid, c.id),
      forms: forms.listForms(db, pid, c.id),
      sent: clinic.listInbound(db, pid, { clinicId: c.id })
    };
  });

  app.post('/api/desk/patients/:pid/pulled', desk, async (req) => { clinic.markPulled(db, currentDesk(req).clinic_id, param(req, 'pid')); return { ok: true }; });

  app.post('/api/desk/patients/:pid/read', desk, async (req) => {
    clinic.requireClinicAccess(db, currentDesk(req).clinic_id, param(req, 'pid'));
    clinic.markRead(db, param(req, 'pid'), currentDesk(req).clinic_id, 'patient');
    return { ok: true };
  });

  app.post('/api/desk/patients/:pid/messages', desk, async (req) => {
    clinic.clinicSendMessage(db, deskClinic(req), currentDesk(req).name, param(req, 'pid'), body(req).body);
    return { ok: true };
  });

  app.post('/api/desk/patients/:pid/forms', desk, async (req) => {
    clinic.requireClinicAccess(db, currentDesk(req).clinic_id, param(req, 'pid'));
    return forms.assignForm(db, deskClinic(req), currentDesk(req).name, param(req, 'pid'), body(req).templateId);
  });

  app.get('/api/desk/forms/:fid/pdf', desk, async (req, reply) => {
    const f = forms.getForm(db, param(req, 'fid'));
    if (!f || f.clinic_id !== currentDesk(req).clinic_id) throw new AppError(404, 'Form not found.');
    clinic.requireClinicAccess(db, f.clinic_id, f.profile_id);
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `inline; filename="${f.template_id}.pdf"`);
    return reply.send(await forms.formPdf(db, f, store.getProfile(db, f.profile_id)!));
  });

  app.post('/api/desk/patients/:pid/send', desk, async (req) => {
    const b = body(req);
    let resources;
    if (b.bundle) resources = store.resourcesFromBundle(b.bundle);
    else {
      const items = (b.items ?? []) as IntakeItem[];
      if (!Array.isArray(items) || !items.length) throw new AppError(400, 'Add at least one item.');
      try { resources = items.map(intakeToResource); } catch (e: any) { throw new AppError(400, e.message); }
    }
    return clinic.clinicSendItems(db, deskClinic(req), currentDesk(req).name, param(req, 'pid'), resources);
  });

  // ---------- SMART Health Link endpoints (public; possession of the link is the credential) ----------
  app.options('/shl/*', async (_req, reply) => reply.code(204).send());

  const usableShare = (sid: string) => {
    const s = /^[A-Za-z0-9_-]{43}$/.test(sid) ? shares.getShare(db, sid) : undefined;
    if (!s || !shares.isActive(s)) throw new AppError(404, 'This link is no longer available.');
    return s;
  };

  app.post('/shl/:sid', async (req) => {
    const s = usableShare(param(req, 'sid'));
    const b = body(req);
    if (!b.recipient || typeof b.recipient !== 'string') throw new AppError(400, 'recipient is required');
    const deskUser = deskUserFromRequest(db, req);
    shares.recordOpen(db, s, b.recipient, deskUser?.clinic_id);
    const jwe = await shares.shareJwe(db, s, { includeNotes: !!deskUser });
    const embed = Number(b.embeddedLengthMax || 0) >= jwe.length;
    return { files: [embed ? { contentType: FHIR_JSON, embedded: jwe } : { contentType: FHIR_JSON, location: `${baseUrl}/shl/${s.id}/file` }] };
  });

  app.get('/shl/:sid/file', async (req, reply) => {
    const s = usableShare(param(req, 'sid'));
    reply.header('Content-Type', 'application/jose');
    return reply.send(await shares.shareJwe(db, s, { includeNotes: !!deskUserFromRequest(db, req) }));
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

/** Counts shown on the profile switcher and the Inbox tab. */
function badgesFor(db: DB, profileId: string) {
  const n = (sql: string) => (db.prepare(sql).get(profileId) as { n: number }).n;
  return {
    unreadMessages: n("SELECT COUNT(*) AS n FROM messages WHERE profile_id = ? AND sender = 'clinic' AND read_at IS NULL"),
    formsToSign: n("SELECT COUNT(*) AS n FROM forms WHERE profile_id = ? AND status = 'assigned'"),
    updatesToReview: n("SELECT COUNT(*) AS n FROM inbound WHERE profile_id = ? AND status = 'pending'")
  };
}
