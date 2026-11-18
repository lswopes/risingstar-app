// API tests: run with `npm test` from the repository root.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { seedDemo, DEMO_EMAIL, DEMO_PASSWORD } from '../src/seed.ts';
import { decodeShl, decrypt } from '../src/shl.ts';
import type { DB } from '../src/db.ts';

const BASE = 'http://localhost:3000';
let app: FastifyInstance;
let db: DB;

before(async () => {
  ({ app, db } = await buildApp({ baseUrl: BASE }));
  seedDemo(db);
});
after(() => app.close());

async function signIn(email = DEMO_EMAIL, password = DEMO_PASSWORD) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  assert.equal(res.statusCode, 200, res.body);
  const c = res.cookies.find((x) => x.name === 'rs_session')!;
  return { cookie: `rs_session=${c.value}` };
}

async function call(cookie: { cookie: string } | null, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers: cookie ?? {} });
  return { status: res.statusCode, json: res.headers['content-type']?.toString().includes('json') ? res.json() : null, res };
}

async function myProfiles(h: { cookie: string }) {
  return (await call(h, 'GET', '/api/me')).json.profiles as { id: string; givenName: string; relationship: string }[];
}

/** Follow a SMART Health Link the way a facility reader would. */
async function readShare(link: string, recipient = 'Test Clinic') {
  const shl = decodeShl(link);
  const path = new URL(shl.url).pathname;
  const m = await call(null, 'POST', path, { recipient });
  if (m.status !== 200) return { status: m.status };
  const fileUrl = new URL(m.json.files[0].location).pathname;
  const f = await app.inject({ method: 'GET', url: fileUrl });
  return { status: 200, bundle: JSON.parse(await decrypt(f.body, shl.key)), jwe: f.body };
}

test('rejects bad sign-in and protects the API', async () => {
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: DEMO_EMAIL, password: 'wrong' } })).statusCode, 401);
  assert.equal((await call(null, 'GET', '/api/me')).status, 401);
});

test('registration creates an account with a self profile', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Sam Lee', email: 'sam@example.com', password: 'longenough1' } });
  assert.equal(res.statusCode, 200, res.body);
  const h = { cookie: `rs_session=${res.cookies[0].value}` };
  const profiles = await myProfiles(h);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].relationship, 'self');
  const dup = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Sam', email: 'SAM@example.com', password: 'longenough1' } });
  assert.equal(dup.statusCode, 409);
  const weak = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'X', email: 'x@example.com', password: 'short' } });
  assert.equal(weak.statusCode, 400);
});

test('demo account has three profiles with labeled records', async () => {
  const h = await signIn();
  const profiles = await myProfiles(h);
  assert.deepEqual(profiles.map((p) => p.givenName), ['Dana', 'Ruth', 'Eli']);
  const rec = (await call(h, 'GET', `/api/profiles/${profiles[0].id}/record`)).json;
  const meds = rec.categories.find((c: any) => c.id === 'medications');
  assert.ok(meds.items.length >= 3);
  const allergies = rec.categories.find((c: any) => c.id === 'allergies').items;
  assert.ok(allergies.some((a: any) => a.title === 'Penicillin' && a.sourceKind === 'imported'));
  assert.ok(allergies.some((a: any) => a.title === 'Sulfa drugs' && a.sourceKind === 'patient'));
  assert.ok(rec.sources.includes('County Hospital (Epic)'));
});

test('one user cannot see another user\'s profile', async () => {
  const dana = await myProfiles(await signIn());
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Other Person', email: 'other@example.com', password: 'longenough1' } });
  const other = { cookie: `rs_session=${res.cookies[0].value}` };
  assert.equal((await call(other, 'GET', `/api/profiles/${dana[0].id}/record`)).status, 404);
  assert.equal((await call(other, 'POST', `/api/profiles/${dana[0].id}/shares`, { facility: 'X', categories: ['allergies'], hours: 1 })).status, 404);
});

test('intake adds patient-provided items and validates input', async () => {
  const h = await signIn();
  const [dana] = await myProfiles(h);
  const ok = await call(h, 'POST', `/api/profiles/${dana.id}/intake`, {
    items: [
      { kind: 'medication', name: 'Vitamin D', dose: '1000 IU', frequency: 'Daily' },
      { kind: 'condition', name: 'Seasonal allergies', since: '2015' }
    ]
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.added, 2);
  const bad = await call(h, 'POST', `/api/profiles/${dana.id}/intake`, { items: [{ kind: 'medication', name: '' }] });
  assert.equal(bad.status, 400);
  const rec = (await call(h, 'GET', `/api/profiles/${dana.id}/record`)).json;
  const vit = rec.categories.find((c: any) => c.id === 'medications').items.find((i: any) => i.title === 'Vitamin D 1000 IU');
  assert.equal(vit.sourceKind, 'patient');
  assert.equal(vit.detail, 'Daily');
});

test('import accepts demo providers and uploaded FHIR bundles', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Import Tester', email: 'imp@example.com', password: 'longenough1' } });
  const h = { cookie: `rs_session=${res.cookies[0].value}` };
  const [me] = await myProfiles(h);
  const a = await call(h, 'POST', `/api/profiles/${me.id}/import`, { sourceId: 'county-hospital' });
  assert.equal(a.status, 200);
  assert.equal(a.json.added, 10);
  const b = await call(h, 'POST', `/api/profiles/${me.id}/import`, {
    sourceName: 'My old clinic',
    bundle: { resourceType: 'Bundle', type: 'collection', entry: [{ resource: { resourceType: 'Immunization', status: 'completed', vaccineCode: { text: 'Tetanus' }, occurrenceDateTime: '2022-01-01' } }, { resource: { resourceType: 'Basic' } }] }
  });
  assert.equal(b.json.added, 1);
  assert.equal((await call(h, 'POST', `/api/profiles/${me.id}/import`, { bundle: { nope: true } })).status, 400);
});

test('a share produces a working, encrypted SMART Health Link with only chosen categories', async () => {
  const h = await signIn();
  const [dana] = await myProfiles(h);
  const s = await call(h, 'POST', `/api/profiles/${dana.id}/shares`, { facility: 'Prairie Valley Clinic', categories: ['allergies', 'medications'], hours: 4 });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.ok(s.json.link.startsWith(`${BASE}/desk#shlink:/`));
  assert.ok(s.json.qrPng.startsWith('data:image/png;base64,'));
  const shl = decodeShl(s.json.link);
  assert.equal(shl.key.length, 43);
  assert.ok(shl.exp! > Date.now() / 1000);

  const read = await readShare(s.json.link, 'Prairie Valley Clinic front desk');
  assert.equal(read.status, 200);
  assert.equal(read.jwe!.includes('Penicillin'), false, 'file must be encrypted');
  const types = read.bundle.entry.map((e: any) => e.resource.resourceType);
  assert.equal(types[0], 'Patient');
  assert.ok(types.includes('AllergyIntolerance'));
  assert.ok(!types.includes('Condition'), 'conditions were not chosen');
  assert.ok(!types.includes('DocumentReference'), 'notes were not chosen');
  const tags = read.bundle.entry.slice(1).map((e: any) => e.resource.meta.tag[0].code);
  assert.ok(tags.includes('imported') && tags.includes('patient-provided'));
  const patientUrl = read.bundle.entry[0].fullUrl;
  const allergy = read.bundle.entry.find((e: any) => e.resource.resourceType === 'AllergyIntolerance').resource;
  assert.equal(allergy.patient.reference, patientUrl);

  const events = (await call(h, 'GET', `/api/profiles/${dana.id}/events`)).json.events;
  assert.ok(events.some((e: any) => e.kind === 'view' && e.text.includes('Prairie Valley Clinic front desk')));
  const list = (await call(h, 'GET', `/api/profiles/${dana.id}/shares`)).json.shares;
  assert.ok(list.find((x: any) => x.id === s.json.id).firstOpenedAt);
});

test('manifest requires a recipient and unknown links return 404', async () => {
  const h = await signIn();
  const [dana] = await myProfiles(h);
  const s = (await call(h, 'POST', `/api/profiles/${dana.id}/shares`, { facility: 'Lakeside Urgent Care', categories: ['allergies'], hours: 1 })).json;
  const path = new URL(decodeShl(s.link).url).pathname;
  assert.equal((await call(null, 'POST', path, {})).status, 400);
  assert.equal((await call(null, 'POST', '/shl/' + 'A'.repeat(43), { recipient: 'x' })).status, 404);
  const cors = await app.inject({ method: 'OPTIONS', url: path });
  assert.equal(cors.headers['access-control-allow-origin'], '*');
});

test('revoked and expired shares stop working', async () => {
  const h = await signIn();
  const [dana] = await myProfiles(h);
  const s = (await call(h, 'POST', `/api/profiles/${dana.id}/shares`, { facility: 'Town Family Practice', categories: ['allergies'], hours: 1 })).json;
  assert.equal((await call(h, 'POST', `/api/shares/${s.id}/revoke`)).status, 200);
  assert.equal((await readShare(s.link)).status, 404);
  const listed = (await call(h, 'GET', `/api/profiles/${dana.id}/shares`)).json.shares.find((x: any) => x.id === s.id);
  assert.equal(listed.active, false);
  assert.equal(listed.link, null);

  const e = (await call(h, 'POST', `/api/profiles/${dana.id}/shares`, { facility: 'Town Family Practice', categories: ['allergies'], hours: 1 })).json;
  db.prepare('UPDATE shares SET exp = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 5, e.id);
  assert.equal((await readShare(e.link)).status, 404);
});

test('share validation', async () => {
  const h = await signIn();
  const [, ruth] = await myProfiles(h);
  assert.equal((await call(h, 'POST', `/api/profiles/${ruth.id}/shares`, { facility: '', categories: ['allergies'], hours: 1 })).status, 400);
  assert.equal((await call(h, 'POST', `/api/profiles/${ruth.id}/shares`, { facility: 'X', categories: ['bogus'], hours: 1 })).status, 400);
  assert.equal((await call(h, 'POST', `/api/profiles/${ruth.id}/shares`, { facility: 'X', categories: ['notes'], hours: 1 })).status, 400, 'Ruth has no notes');
  assert.equal((await call(h, 'POST', `/api/profiles/${ruth.id}/shares`, { facility: 'X', categories: ['allergies'], hours: 0 })).status, 400);
});

test('caregiver profiles need confirmed authority', async () => {
  const h = await signIn();
  assert.equal((await call(h, 'POST', '/api/profiles', { givenName: 'June', familyName: 'W', relationship: 'parent' })).status, 400);
  assert.equal((await call(h, 'POST', '/api/profiles', { givenName: 'June', familyName: 'W', relationship: 'parent', authorityConfirmed: true })).status, 200);
});

test('PDF summary downloads for the share owner only', async () => {
  const h = await signIn();
  const [dana] = await myProfiles(h);
  const s = (await call(h, 'POST', `/api/profiles/${dana.id}/shares`, { facility: 'Regional Medical Center', categories: ['allergies', 'medications', 'conditions'], hours: 2 })).json;
  const pdf = await call(h, 'GET', `/api/shares/${s.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.res.headers['content-type'], 'application/pdf');
  assert.equal(pdf.res.rawPayload.subarray(0, 5).toString(), '%PDF-');
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'Snoop', email: 'snoop@example.com', password: 'longenough1' } });
  assert.equal((await call({ cookie: `rs_session=${res.cookies[0].value}` }, 'GET', `/api/shares/${s.id}/pdf`)).status, 404);
});

test('deleting an item removes it from the record', async () => {
  const h = await signIn();
  const [, , eli] = await myProfiles(h);
  const rec = (await call(h, 'GET', `/api/profiles/${eli.id}/record`)).json;
  const item = rec.categories.find((c: any) => c.id === 'immunizations').items[0];
  assert.equal((await call(h, 'DELETE', `/api/profiles/${eli.id}/resources/${item.id}`)).status, 200);
  const after = (await call(h, 'GET', `/api/profiles/${eli.id}/record`)).json;
  assert.equal(after.categories.find((c: any) => c.id === 'immunizations').items.length, 0);
});
