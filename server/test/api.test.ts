// API tests: run with `npm test` from the repository root.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import forge from 'node-forge';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { seedDemo, DEMO_DESK_EMAIL, DEMO_EMAIL, DEMO_PASSWORD } from '../src/seed.ts';
import { decodeShl, decrypt } from '../src/shl.ts';
import type { DB } from '../src/db.ts';
import type { WalletConfig } from '../src/wallet.ts';

const BASE = 'http://localhost:3000';
let app: FastifyInstance;
let db: DB;

before(async () => {
  ({ app, db } = await buildApp({ baseUrl: BASE }));
  await seedDemo(db);
});
after(() => app.close());

type H = { cookie: string };

async function signIn(email = DEMO_EMAIL, password = DEMO_PASSWORD): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  assert.equal(res.statusCode, 200, res.body);
  return { cookie: `rs_session=${res.cookies.find((x) => x.name === 'rs_session')!.value}` };
}

async function deskSignIn(email = DEMO_DESK_EMAIL): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/desk/login', payload: { email, password: DEMO_PASSWORD } });
  assert.equal(res.statusCode, 200, res.body);
  return { cookie: `rs_desk=${res.cookies.find((x) => x.name === 'rs_desk')!.value}` };
}

async function register(name: string, email: string): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name, email, password: 'longenough1', birthDate: '1980-01-01' } });
  assert.equal(res.statusCode, 200, res.body);
  return { cookie: `rs_session=${res.cookies[0].value}` };
}

async function call(h: H | null, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers: h ?? {} });
  return { status: res.statusCode, json: res.headers['content-type']?.toString().includes('json') ? res.json() : null, res };
}

async function profiles(h: H) {
  return (await call(h, 'GET', '/api/me')).json.profiles as { id: string; givenName: string; relationship: string; access: string; badges: any }[];
}
const byName = async (h: H, name: string) => (await profiles(h)).find((p) => p.givenName === name)!;
const clinicId = async (name: string) => (await call(null, 'GET', '/api/meta')).json.clinics.find((c: any) => c.name === name).id as string;

/** Follow a SMART Health Link the way a facility reader would. */
async function readShare(link: string, recipient = 'Test reader', headers: H | null = null) {
  const shl = decodeShl(link);
  const m = await call(headers, 'POST', new URL(shl.url).pathname, { recipient });
  if (m.status !== 200) return { status: m.status, shl };
  const f = await app.inject({ method: 'GET', url: new URL(m.json.files[0].location).pathname, headers: headers ?? {} });
  return { status: 200, shl, bundle: JSON.parse(await decrypt(f.body, shl.key)) };
}
const titles = (bundle: any) => JSON.stringify(bundle);

// ---------- Accounts and access ----------

test('rejects bad sign-in and protects the API', async () => {
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: DEMO_EMAIL, password: 'wrong' } })).statusCode, 401);
  assert.equal((await call(null, 'GET', '/api/me')).status, 401);
  assert.equal((await call(null, 'GET', '/api/desk/patients')).status, 401);
  // A patient session is not a front desk session.
  assert.equal((await call(await signIn(), 'GET', '/api/desk/patients')).status, 401);
});

test('demo family: owner, child and connected parent; view-only spouse', async () => {
  const dana = await signIn();
  const list = await profiles(dana);
  assert.deepEqual(list.map((p) => [p.givenName, p.access]), [['Dana', 'owner'], ['Eli', 'owner'], ['Ruth', 'full']]);
  const sam = await signIn('sam@example.com');
  assert.deepEqual((await profiles(sam)).map((p) => [p.givenName, p.access]), [['Sam', 'owner'], ['Dana', 'view']]);
});

test('view-only caregivers can look but not change, share or sign', async () => {
  const sam = await signIn('sam@example.com');
  const dana = await byName(sam, 'Dana');
  assert.equal((await call(sam, 'GET', `/api/profiles/${dana.id}/record`)).status, 200);
  assert.equal((await call(sam, 'POST', `/api/profiles/${dana.id}/intake`, { items: [{ kind: 'allergy', substance: 'Latex' }] })).status, 403);
  assert.equal((await call(sam, 'POST', `/api/profiles/${dana.id}/shares`, { clinicId: await clinicId('Lakeside Urgent Care'), categories: ['allergies'], hours: 24 })).status, 403);
  const form = (await call(sam, 'GET', `/api/profiles/${dana.id}/forms`)).json.forms.find((f: any) => f.status === 'assigned');
  assert.equal((await call(sam, 'POST', `/api/forms/${form.id}/sign`, { answers: {}, signature: 'Sam', agreed: [] })).status, 403);
  assert.equal((await call(sam, 'POST', `/api/profiles/${dana.id}/caregivers`, { email: 'x@example.com', level: 'full' })).status, 403);
});

test('other accounts cannot see records they have no access to', async () => {
  const stranger = await register('Stranger Danger', 'stranger@example.com');
  const danaId = (await byName(await signIn(), 'Dana')).id;
  assert.equal((await call(stranger, 'GET', `/api/profiles/${danaId}/record`)).status, 404);
  assert.equal((await call(stranger, 'GET', `/api/profiles/${danaId}/forms`)).status, 404);
});

test('child records: under 18 only, with guardian confirmation', async () => {
  const dana = await signIn();
  const kid = (y: number, ok = true) => call(dana, 'POST', '/api/profiles/child', { givenName: 'Kid', familyName: 'W', birthDate: `${y}-06-01`, authorityConfirmed: ok });
  const thisYear = new Date().getFullYear();
  assert.equal((await kid(thisYear - 5, false)).status, 400);
  assert.match((await kid(thisYear - 25)).json.error, /18 or older/);
  assert.equal((await kid(thisYear - 5)).status, 200);
});

test('connecting to an adult needs their approval; they choose the level and can remove it', async () => {
  const pat = await register('Pat Nguyen', 'pat@example.com');
  // Same answer whether or not an account exists, so this can't be used to find accounts.
  assert.equal((await call(pat, 'POST', '/api/connections/request', { email: 'nobody@example.com', relationship: 'parent' })).status, 200);
  assert.equal((await call(pat, 'POST', '/api/connections/request', { email: 'ruth@example.com', relationship: 'parent' })).status, 200);
  assert.equal((await profiles(pat)).length, 1, 'no access before approval');

  const ruth = await signIn('ruth@example.com');
  const pending = (await call(ruth, 'GET', '/api/connections')).json.requestsToApprove;
  assert.deepEqual(pending.map((r: any) => r.fromName).sort(), ['Pat Nguyen', 'Sam Whitfield']);
  const patReq = pending.find((r: any) => r.fromName === 'Pat Nguyen');
  assert.equal((await call(ruth, 'POST', `/api/connections/${patReq.id}/approve`, { level: 'view' })).status, 200);
  const ruthForPat = await byName(pat, 'Ruth');
  assert.equal(ruthForPat.access, 'view');

  const cg = (await call(ruth, 'GET', '/api/connections')).json.caregivers.find((c: any) => c.name === 'Pat Nguyen');
  assert.equal((await call(ruth, 'POST', `/api/connections/${cg.id}/level`, { level: 'full' })).status, 200);
  assert.equal((await byName(pat, 'Ruth')).access, 'full');
  assert.equal((await call(ruth, 'POST', `/api/connections/${cg.id}/remove`)).status, 200);
  assert.equal((await call(pat, 'GET', `/api/profiles/${ruthForPat.id}/record`)).status, 404);
});

test('adding a caregiver: owner invites, the caregiver accepts (even if they sign up later)', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  assert.equal((await call(dana, 'POST', `/api/profiles/${eli.id}/caregivers`, { email: 'grandpa@example.com', level: 'full' })).status, 200);
  assert.equal((await call(dana, 'POST', `/api/profiles/${eli.id}/caregivers`, { email: 'grandpa@example.com', level: 'full' })).status, 409);
  const grandpa = await register('Joe Whitfield', 'grandpa@example.com');
  assert.equal((await profiles(grandpa)).length, 1, 'no access until accepted');
  const invite = (await call(grandpa, 'GET', '/api/connections')).json.invitesToAccept[0];
  assert.equal(invite.personName, 'Eli Whitfield');
  assert.equal((await call(grandpa, 'POST', `/api/connections/${invite.id}/accept`)).status, 200);
  const eliForJoe = await byName(grandpa, 'Eli');
  assert.equal(eliForJoe.access, 'full');
  assert.equal(eliForJoe.relationship, 'child');
});

// ---------- Sharing ----------

test('share durations: 1 day, 1 week, 1 month or until stopped', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const lake = await clinicId('Lakeside Urgent Care');
  const share = (hours: number | null) => call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { clinicId: lake, categories: ['allergies'], hours });
  assert.equal((await share(4)).status, 400);
  for (const h of [24, 168, 720]) assert.equal((await share(h)).status, 200);
  const forever = (await share(null)).json;
  assert.equal(forever.expiresAt, null);
  const shl = decodeShl(forever.link);
  assert.equal(shl.flag, 'L');
  assert.equal(shl.exp, undefined);
});

test('a share sends only chosen categories, encrypted, and stays current as the record changes', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const s = await call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { facility: 'Ada Dental', categories: ['allergies'], hours: 24 });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.ok(s.json.qrPng.startsWith('data:image/png;base64,'));
  const first = await readShare(s.json.link);
  assert.equal(first.status, 200);
  assert.equal(first.bundle.entry[0].resource.resourceType, 'Patient');
  assert.ok(first.bundle.entry.slice(1).every((e: any) => e.resource.resourceType === 'AllergyIntolerance'));
  assert.ok(!titles(first.bundle).includes('Albuterol'));
  await call(dana, 'POST', `/api/profiles/${eli.id}/intake`, { items: [{ kind: 'allergy', substance: 'Bee stings' }] });
  assert.ok(titles((await readShare(s.json.link)).bundle).includes('Bee stings'), 'reader sees the update');
});

test('manifest needs a recipient, allows other sites, and logs who opened it', async () => {
  const dana = await signIn();
  const s = (await call(dana, 'GET', `/api/profiles/${(await byName(dana, 'Dana')).id}/shares`)).json.shares.find((x: any) => x.active);
  const path = new URL(decodeShl(s.link).url).pathname;
  const bad = await call(null, 'POST', path, {});
  assert.equal(bad.status, 400);
  assert.equal(bad.res.headers['access-control-allow-origin'], '*');
  assert.equal((await call(null, 'POST', '/shl/' + 'x'.repeat(43), { recipient: 'a' })).status, 404);
  await readShare(s.link, 'Night shift nurse');
  const events = (await call(dana, 'GET', `/api/profiles/${(await byName(dana, 'Dana')).id}/events`)).json.events;
  assert.ok(events.some((e: any) => e.text === 'Night shift nurse opened your shared record'));
});

test('stopping a share cuts off the link and the clinic at once', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const town = await clinicId('Town Family Practice');
  const s = (await call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { clinicId: town, categories: ['allergies'], hours: 720 })).json;
  const desk = await deskSignIn('desk@townfamily.example');
  assert.ok((await call(desk, 'GET', '/api/desk/patients')).json.patients.some((p: any) => p.name === 'Eli Whitfield'));
  assert.equal((await call(dana, 'POST', `/api/shares/${s.id}/revoke`)).status, 200);
  assert.equal((await readShare(s.link)).status, 404);
  assert.ok(!(await call(desk, 'GET', '/api/desk/patients')).json.patients.some((p: any) => p.name === 'Eli Whitfield'));
  assert.equal((await call(desk, 'GET', `/api/desk/patients/${eli.id}`)).status, 404);
  // Expired shares behave the same.
  const s2 = (await call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { facility: 'Somewhere', categories: ['allergies'], hours: 24 })).json;
  db.prepare('UPDATE shares SET exp = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 5, s2.id);
  assert.equal((await readShare(s2.link)).status, 404);
});

// ---------- Front desk ----------

test('front desk sees only its sharing patients, with new information flagged', async () => {
  const desk = await deskSignIn();
  const me = (await call(desk, 'GET', '/api/desk/me')).json;
  assert.equal(me.clinic.name, 'Prairie Valley Clinic');
  const list = (await call(desk, 'GET', '/api/desk/patients')).json.patients;
  assert.deepEqual(list.map((p: any) => p.name), ['Dana Whitfield']);
  assert.equal(list[0].newItems, 1);
  assert.equal(list[0].formsWaiting, 1);

  const detail = (await call(desk, 'GET', `/api/desk/patients/${list[0].profileId}`)).json;
  const fresh = detail.bundle.entry.filter((e: any) => detail.newEntries.includes(e.fullUrl));
  assert.equal(fresh.length, 1);
  assert.match(JSON.stringify(fresh[0]), /Vitamin D3/);
  // Provider notes from another clinic (County Hospital) arrive readable for this clinic.
  const note = detail.bundle.entry.find((e: any) => e.resource.description === 'Emergency department note');
  assert.match(Buffer.from(note.resource.content[0].attachment.data, 'base64').toString(), /Glucose 64/);

  assert.equal((await call(desk, 'POST', `/api/desk/patients/${list[0].profileId}/pulled`)).status, 200);
  assert.equal((await call(desk, 'GET', '/api/desk/patients')).json.patients[0].newItems, 0);

  const other = await deskSignIn('desk@lakeside.example');
  assert.equal((await call(other, 'GET', `/api/desk/patients/${list[0].profileId}`)).status, 404);
});

test('messages go both ways while sharing; the history stays with the patient afterwards', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const town = await clinicId('Town Family Practice');
  const s = (await call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { clinicId: town, categories: ['allergies'], hours: 24 })).json;
  const desk = await deskSignIn('desk@townfamily.example');
  assert.equal((await call(desk, 'POST', `/api/desk/patients/${eli.id}/messages`, { body: 'Does Eli still carry his EpiPen?' })).status, 200);
  assert.equal((await byName(dana, 'Eli')).badges.unreadMessages, 1);
  const t = (await call(dana, 'GET', `/api/profiles/${eli.id}/messages/${town}`)).json;
  assert.equal(t.messages[0].body, 'Does Eli still carry his EpiPen?');
  assert.equal((await byName(dana, 'Eli')).badges.unreadMessages, 0);
  assert.equal((await call(dana, 'POST', `/api/profiles/${eli.id}/messages/${town}`, { body: 'Yes, always.' })).status, 200);
  assert.equal((await call(desk, 'GET', '/api/desk/patients')).json.patients.find((p: any) => p.profileId === eli.id).unreadMessages, 1);

  await call(dana, 'POST', `/api/shares/${s.id}/revoke`);
  assert.equal((await call(desk, 'POST', `/api/desk/patients/${eli.id}/messages`, { body: 'Hello?' })).status, 404);
  assert.equal((await call(dana, 'POST', `/api/profiles/${eli.id}/messages/${town}`, { body: 'Hi' })).status, 403);
  const after = (await call(dana, 'GET', `/api/profiles/${eli.id}/messages/${town}`)).json;
  assert.equal(after.canReply, false);
  assert.equal(after.messages.length, 2);
});

test('consent forms: clinic assigns, patient signs, both can open the PDF copy', async () => {
  const desk = await deskSignIn();
  const dana = await signIn();
  const danaId = (await byName(dana, 'Dana')).id;
  assert.equal((await call(desk, 'POST', `/api/desk/patients/${danaId}/forms`, { templateId: 'release-of-information' })).status, 409, 'already waiting');
  assert.equal((await call(desk, 'POST', `/api/desk/patients/${danaId}/forms`, { templateId: 'consent-to-treat' })).status, 200);
  const list = (await call(dana, 'GET', `/api/profiles/${danaId}/forms`)).json.forms;
  const consent = list.find((f: any) => f.templateId === 'consent-to-treat');
  const full = (await call(dana, 'GET', `/api/forms/${consent.id}`)).json;
  assert.equal(full.template.fields[0].id, 'emergencyContact');

  const missing = await call(dana, 'POST', `/api/forms/${consent.id}/sign`, { answers: {}, signature: 'Dana Whitfield', agreed: [true] });
  assert.equal(missing.status, 400);
  const unchecked = await call(dana, 'POST', `/api/forms/${consent.id}/sign`, { answers: { emergencyContact: 'Sam, 555-0100' }, signature: 'Dana Whitfield', agreed: [false] });
  assert.equal(unchecked.status, 400);
  const ok = await call(dana, 'POST', `/api/forms/${consent.id}/sign`, { answers: { emergencyContact: 'Sam, 555-0100' }, signature: 'Dana Whitfield', agreed: [true] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.status, 'signed');
  assert.equal(ok.json.signerRole, 'Patient');

  const pdf = await call(dana, 'GET', `/api/forms/${consent.id}/pdf`);
  assert.equal(pdf.res.headers['content-type'], 'application/pdf');
  assert.ok(pdf.res.rawPayload.subarray(0, 5).toString() === '%PDF-');
  assert.equal((await call(desk, 'GET', `/api/desk/forms/${consent.id}/pdf`)).status, 200);
  assert.equal((await call(await deskSignIn('desk@lakeside.example'), 'GET', `/api/desk/forms/${consent.id}/pdf`)).status, 404);
});

test('updates from a clinic wait for the patient to review them', async () => {
  const dana = await signIn();
  const danaId = (await byName(dana, 'Dana')).id;
  const desk = await deskSignIn();
  const sent = await call(desk, 'POST', `/api/desk/patients/${danaId}/send`, { items: [{ kind: 'medication', name: 'Metformin ER', dose: '750 mg', frequency: 'With dinner' }] });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const before = JSON.stringify((await call(dana, 'GET', `/api/profiles/${danaId}/record`)).json);
  assert.ok(!before.includes('Metformin ER'), 'not in the record until accepted');
  const items = (await call(dana, 'GET', `/api/profiles/${danaId}/inbound`)).json.items.filter((i: any) => i.status === 'pending');
  const med = items.find((i: any) => i.title.includes('Metformin ER'));
  assert.equal(med.clinicName, 'Prairie Valley Clinic');
  assert.equal((await call(dana, 'POST', `/api/inbound/${med.id}/accept`)).status, 200);
  assert.equal((await call(dana, 'POST', `/api/inbound/${med.id}/accept`)).status, 409);
  const rec = (await call(dana, 'GET', `/api/profiles/${danaId}/record`)).json;
  const added = rec.categories.find((c: any) => c.id === 'medications').items.find((i: any) => i.title.includes('Metformin ER'));
  assert.equal(added.sourceName, 'Prairie Valley Clinic');
  // The clinic's own update doesn't come back to it as "new".
  await call(desk, 'POST', `/api/desk/patients/${danaId}/pulled`);
  assert.equal((await call(desk, 'GET', '/api/desk/patients')).json.patients[0].newItems, 0);
  const note = items.find((i: any) => i.category === 'Visit summaries');
  assert.equal((await call(dana, 'POST', `/api/inbound/${note.id}/decline`)).status, 200);
});

test('a front desk that opens a QR for its own clinic marks the record as pulled', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const lake = await clinicId('Lakeside Urgent Care');
  const s = (await call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { clinicId: lake, categories: ['allergies', 'medications'], hours: 24 })).json;
  const desk = await deskSignIn('desk@lakeside.example');
  const row = () => call(desk, 'GET', '/api/desk/patients').then((r) => r.json.patients.find((p: any) => p.profileId === eli.id));
  assert.ok((await row()).newItems > 0);
  await readShare(s.link, 'Lakeside front desk', desk);
  assert.equal((await row()).newItems, 0);
});

// ---------- Wallet card ----------

function testWalletConfig(): WalletConfig {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 864e5);
  cert.validity.notAfter = new Date(Date.now() + 864e5);
  const attrs = [{ name: 'commonName', value: 'Pass Type ID: pass.test.risingstar' }];
  cert.setSubject(attrs); cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'pw', { algorithm: '3des' });
  return {
    passTypeId: 'pass.test.risingstar', teamId: 'ABCDE12345', p12: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), p12Password: 'pw',
    wwdr: Buffer.from(forge.pki.certificateToPem(cert))
  };
}

/** Read a stored (uncompressed) zip into name → bytes. */
function unzip(buf: Buffer) {
  const out: Record<string, Buffer> = {};
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18), nameLen = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString();
    const data = buf.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size);
    assert.equal(zlib.crc32(data), buf.readUInt32LE(i + 14), `crc of ${name}`);
    out[name] = data;
    i += 30 + nameLen + extra + size;
  }
  return out;
}

test('wallet card: Apple Wallet answers 501 until configured, then builds a signed pass', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const card = (await call(dana, 'POST', `/api/profiles/${eli.id}/shares`, { categories: ['allergies', 'medications', 'conditions', 'insurance'], isCard: true })).json;
  assert.equal(card.isCard, true);
  const off = await call(dana, 'GET', `/api/shares/${card.id}/pkpass`);
  assert.equal(off.status, 501);
  assert.match(off.json.error, /Apple Developer/);

  const walletApp = await buildApp({ baseUrl: BASE, wallet: testWalletConfig() });
  try {
    await seedDemo(walletApp.db);
    const login = await walletApp.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
    const h = { cookie: `rs_session=${login.cookies[0].value}` };
    assert.equal((await walletApp.app.inject({ method: 'GET', url: '/api/meta' })).json().walletEnabled, true);
    const me = (await walletApp.app.inject({ method: 'GET', url: '/api/me', headers: h })).json();
    const eli2 = me.profiles.find((p: any) => p.givenName === 'Eli');
    const c2 = (await walletApp.app.inject({ method: 'POST', url: `/api/profiles/${eli2.id}/shares`, headers: h, payload: { categories: ['allergies'], isCard: true } })).json();
    const res = await walletApp.app.inject({ method: 'GET', url: `/api/shares/${c2.id}/pkpass`, headers: h });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers['content-type'], 'application/vnd.apple.pkpass');
    const files = unzip(res.rawPayload);
    for (const f of ['pass.json', 'manifest.json', 'signature', 'icon.png', 'logo.png']) assert.ok(files[f], `has ${f}`);
    const manifest = JSON.parse(files['manifest.json'].toString());
    for (const [name, hash] of Object.entries(manifest)) assert.equal(crypto.createHash('sha1').update(files[name]).digest('hex'), hash);
    const pass = JSON.parse(files['pass.json'].toString());
    assert.equal(pass.barcodes[0].format, 'PKBarcodeFormatQR');
    assert.equal(decodeShl(pass.barcodes[0].message).url.endsWith(c2.id), true);
    assert.match(pass.generic.auxiliaryFields[0].value, /Peanuts/);
    // The signature is a PKCS #7 SignedData structure over the manifest.
    const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(files['signature'].toString('binary')))) as any;
    assert.equal(p7.certificates.length, 2);
  } finally {
    await walletApp.app.close();
  }
});

test('share PDF and deleting items follow access rules', async () => {
  const dana = await signIn();
  const ruth = await byName(dana, 'Ruth');
  const s = (await call(dana, 'GET', `/api/profiles/${ruth.id}/shares`)).json.shares[0];
  assert.equal(s.expiresAt, null);
  const pdf = await call(dana, 'GET', `/api/shares/${s.id}/pdf`);
  assert.equal(pdf.res.headers['content-type'], 'application/pdf');
  const stranger = await register('Nosy Neighbor', 'nosy@example.com');
  assert.equal((await call(stranger, 'GET', `/api/shares/${s.id}/pdf`)).status, 404);
  const rec = (await call(dana, 'GET', `/api/profiles/${ruth.id}/record`)).json;
  const item = rec.categories.find((c: any) => c.items.length).items[0];
  assert.equal((await call(dana, 'DELETE', `/api/profiles/${ruth.id}/resources/${item.id}`)).status, 200);
  assert.equal((await call(dana, 'DELETE', `/api/profiles/${ruth.id}/resources/${item.id}`)).status, 404);
});


// ---------- Provider notes ----------

const notesOf = async (h: H, pid: string) =>
  (await call(h, 'GET', `/api/profiles/${pid}/record`)).json.categories.find((c: any) => c.id === 'notes').items as any[];

test('patients see that provider notes exist, but not what they say', async () => {
  const dana = await signIn();
  const ruth = await byName(dana, 'Ruth');
  const raw = JSON.stringify((await call(dana, 'GET', `/api/profiles/${ruth.id}/record`)).json);
  assert.ok(!raw.includes('pill organizer') && !raw.includes('Cardiology'), 'no note content or title in the record');
  const [n] = await notesOf(dana, ruth.id);
  assert.equal(n.title, 'Provider note');
  assert.equal(n.noteStatus, 'locked');
  assert.equal(n.noteClinic, 'Regional Medical Center');
  assert.equal((await call(dana, 'GET', `/api/profiles/${ruth.id}/notes/${n.id}`)).status, 403);
  assert.equal((await call(dana, 'DELETE', `/api/profiles/${ruth.id}/resources/${n.id}`)).status, 400, 'notes cannot be deleted');
  assert.equal((await call(dana, 'POST', `/api/profiles/${ruth.id}/intake`, { items: [{ kind: 'providerNote', noteType: 'progress', text: 'x' }] })).status, 400);
  // The share PDF the patient downloads counts notes but doesn't print them.
  const s = (await call(dana, 'GET', `/api/profiles/${ruth.id}/shares`)).json.shares[0];
  const pdf = (await call(dana, 'GET', `/api/shares/${s.id}/pdf`)).res.rawPayload.toString('latin1');
  assert.ok(!pdf.includes('organizer'));
});

test('asking to read a note goes to the clinic it came from, which releases it', async () => {
  const dana = await signIn();
  const ruth = await byName(dana, 'Ruth');
  const [n] = await notesOf(dana, ruth.id);
  // View-only caregivers can't ask.
  const pat = await register('Pat Lee', 'patlee@example.com');
  await call(pat, 'POST', '/api/connections/request', { email: 'ruth@example.com', relationship: 'parent' });
  const ruthH = await signIn('ruth@example.com');
  const req = (await call(ruthH, 'GET', '/api/connections')).json.requestsToApprove.find((r: any) => r.fromName === 'Pat Lee');
  await call(ruthH, 'POST', `/api/connections/${req.id}/approve`, { level: 'view' });
  assert.equal((await call(pat, 'POST', `/api/profiles/${ruth.id}/notes/${n.id}/request`)).status, 403);

  assert.equal((await call(dana, 'POST', `/api/profiles/${ruth.id}/notes/${n.id}/request`)).status, 200);
  assert.equal((await call(dana, 'POST', `/api/profiles/${ruth.id}/notes/${n.id}/request`)).status, 409);
  assert.equal((await notesOf(dana, ruth.id))[0].noteStatus, 'requested');

  // Only Regional Medical Center's desk gets it, and sees the note to decide.
  const other = await deskSignIn('desk@lakeside.example');
  assert.equal((await call(other, 'GET', '/api/desk/note-requests')).json.requests.length, 0);
  const regional = await deskSignIn('desk@regional.example');
  assert.equal((await call(regional, 'GET', '/api/desk/me')).json.pendingNoteRequests, 1);
  const q = (await call(regional, 'GET', '/api/desk/note-requests')).json.requests[0];
  assert.equal(q.patient.name, 'Ruth Whitfield');
  assert.equal(q.requestedBy, 'Dana Whitfield');
  assert.equal(q.requestedByRole, 'Caregiver with full access');
  assert.match(q.note.text, /pill organizer/);
  assert.equal((await call(other, 'POST', `/api/desk/note-requests/${q.id}/release`)).status, 404);
  assert.equal((await call(regional, 'POST', `/api/desk/note-requests/${q.id}/decline`, { reason: '' })).status, 400, 'a decline needs a reason');
  assert.equal((await call(regional, 'POST', `/api/desk/note-requests/${q.id}/release`)).status, 200);
  assert.equal((await call(regional, 'POST', `/api/desk/note-requests/${q.id}/release`)).status, 409);

  const read = (await call(dana, 'GET', `/api/profiles/${ruth.id}/notes/${n.id}`)).json;
  assert.match(read.text, /pill organizer/);
  assert.match(read.releasedBy, /Regional Medical Center/);
  assert.equal((await call(pat, 'GET', `/api/profiles/${ruth.id}/notes/${n.id}`)).status, 200, 'released notes are readable by anyone with access to the record');
});

test('a declined request shows the reason and can be asked again', async () => {
  const dana = await signIn();
  const danaId = (await byName(dana, 'Dana')).id;
  const county = await deskSignIn('desk@countyer.example');
  const q = (await call(county, 'GET', '/api/desk/note-requests')).json.requests.find((r: any) => r.status === 'pending');
  assert.equal(q.note.title, 'Emergency department note', 'seeded request is waiting');
  assert.equal((await call(county, 'POST', `/api/desk/note-requests/${q.id}/decline`, { reason: 'Please call us so the doctor can go over it with you.' })).status, 200);
  const n = (await notesOf(dana, danaId)).find((x: any) => x.noteStatus === 'declined');
  assert.match(n.declineReason, /go over it/);
  assert.equal((await call(dana, 'POST', `/api/profiles/${danaId}/notes/${n.id}/request`)).status, 200);
});

test('notes from a provider not on RisingStar cannot be requested here', async () => {
  const dana = await signIn();
  const eli = await byName(dana, 'Eli');
  const bundle = { resourceType: 'Bundle', type: 'collection', entry: [{ resource: { resourceType: 'DocumentReference', status: 'current', type: { text: 'Dental exam note' }, date: '2026-01-01', content: [{ attachment: { contentType: 'text/plain', data: Buffer.from('Two cavities.').toString('base64') } }] } }] };
  await call(dana, 'POST', `/api/profiles/${eli.id}/import`, { sourceName: 'Smile Dental export', bundle });
  const n = (await notesOf(dana, eli.id)).find((x: any) => x.sourceName === 'Smile Dental export');
  assert.equal(n.noteStatus, 'unavailable');
  assert.match((await call(dana, 'POST', `/api/profiles/${eli.id}/notes/${n.id}/request`)).json.error, /isn't on RisingStar/);
  // Eli's well-child note was released by Prairie Valley in the demo data.
  const wc = (await notesOf(dana, eli.id)).find((x: any) => x.noteStatus === 'released');
  assert.match((await call(dana, 'GET', `/api/profiles/${eli.id}/notes/${wc.id}`)).json.text, /Growing well/);
});

test('notes in a QR share go only to signed-in clinics; the patient can leave them out', async () => {
  const dana = await signIn();
  const danaId = (await byName(dana, 'Dana')).id;
  const withNotes = (await call(dana, 'POST', `/api/profiles/${danaId}/shares`, { facility: 'Walk-in clinic', categories: ['allergies', 'notes'], hours: 24 })).json;
  const anon = await readShare(withNotes.link);
  assert.ok(!anon.bundle.entry.some((e: any) => e.resource.resourceType === 'DocumentReference'), 'anonymous readers (including the patient) get no notes');
  assert.equal(anon.bundle.meta.tag[0].code, '2');
  const desk = await deskSignIn('desk@lakeside.example');
  const signed = await readShare(withNotes.link, 'Lakeside', desk);
  assert.equal(signed.bundle.entry.filter((e: any) => e.resource.resourceType === 'DocumentReference').length, 2);
  const without = (await call(dana, 'POST', `/api/profiles/${danaId}/shares`, { facility: 'Dentist', categories: ['allergies'], hours: 24 })).json;
  assert.ok(!(await readShare(without.link, 'Dentist', desk)).bundle.entry.some((e: any) => e.resource.resourceType === 'DocumentReference'));
});

test('a clinic can add a provider note; it goes straight into the record, locked, routed back to that clinic', async () => {
  const dana = await signIn();
  const danaId = (await byName(dana, 'Dana')).id;
  const pv = await deskSignIn();
  const sent = await call(pv, 'POST', `/api/desk/patients/${danaId}/send`, { items: [{ kind: 'providerNote', noteType: 'progress', title: 'Diabetes follow-up', text: 'Discussed insulin if A1c rises again.', author: 'Dr. Brooks' }] });
  assert.deepEqual([sent.json.notes, sent.json.forReview], [1, 0]);
  const n = (await notesOf(dana, danaId)).find((x: any) => x.noteClinic === 'Prairie Valley Clinic');
  assert.equal(n.noteStatus, 'locked');
  assert.equal(n.sourceName, 'Prairie Valley Clinic');
  assert.ok(!(await call(dana, 'GET', `/api/profiles/${danaId}/inbound`)).json.items.some((i: any) => /insulin/.test(i.detail)), 'notes are not put up for patient review');
});
