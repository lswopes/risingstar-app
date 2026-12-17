// Demo data, all fictional:
//   Dana Whitfield (dana@example.com) manages her own record and her son Eli's (a child record),
//   and is a full-access caregiver on her mother Ruth's account (ruth@example.com).
//   Sam Whitfield (sam@example.com), Dana's husband, has view-only access to Dana's record
//   and has asked Ruth for access, which Ruth hasn't approved yet.
//   Five clinics have front desk sign-ins. Prairie Valley Clinic already has an ongoing share
//   with Dana, a message, a form waiting and two updates sent for her record.
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import { nowIso, openDb, type DB } from './db.ts';
import { hashPassword } from './auth.ts';
import { DEMO_CLINICS, getDemoSource } from './demo-sources.ts';
import { intakeToResource, type IntakeItem } from './fhir.ts';
import * as store from './store.ts';
import * as shares from './shares.ts';
import * as forms from './forms.ts';
import * as clinic from './clinic.ts';
import * as notes from './notes.ts';

export const DEMO_EMAIL = 'dana@example.com';
export const DEMO_PASSWORD = 'risingstar-demo';
export const DEMO_DESK_EMAIL = 'desk@prairievalley.example';

const daysAgo = (d: number, h = 0) => new Date(Date.now() - d * 864e5 - h * 3600e3).toISOString();

function importSource(db: DB, profileId: string, sourceId: string) {
  const src = getDemoSource(sourceId)!;
  const name = `${src.name} (${src.ehr})`;
  const originClinicId = src.clinic ? clinicByName(db, src.clinic).id : undefined;
  const n = store.addResources(db, profileId, src.resources, { name, kind: 'imported', originClinicId });
  store.logEvent(db, profileId, 'import', `${n} records imported from ${name}`);
}

function intake(db: DB, profileId: string, who: string, items: IntakeItem[]) {
  store.addResources(db, profileId, items.map(intakeToResource), { name: who, kind: 'patient' });
  store.logEvent(db, profileId, 'intake', `${items.length} item${items.length === 1 ? '' : 's'} added`);
}

export function seedClinics(db: DB) {
  for (const c of DEMO_CLINICS) {
    if (db.prepare('SELECT 1 FROM clinics WHERE name = ?').get(c.name)) continue;
    const id = store.newId();
    db.prepare('INSERT INTO clinics (id, name, created_at) VALUES (?, ?, ?)').run(id, c.name, nowIso());
    db.prepare('INSERT INTO clinic_users (id, clinic_id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(store.newId(), id, c.email, c.staff, hashPassword(DEMO_PASSWORD), nowIso());
  }
}

const clinicByName = (db: DB, name: string) => db.prepare('SELECT id, name FROM clinics WHERE name = ?').get(name) as { id: string; name: string };
const user = (db: DB, id: string) => db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(id) as unknown as store.Actor;

export async function seedDemo(db: DB) {
  seedClinics(db);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(DEMO_EMAIL)) return false;
  const baseUrl = 'http://localhost';

  // Dana and her son Eli
  const { userId: danaId, profileId: dana } = store.createUser(db, { name: 'Dana Whitfield', email: DEMO_EMAIL, password: DEMO_PASSWORD, birthDate: '1968-04-12' });
  db.prepare('UPDATE users SET identity_verified = 1 WHERE id = ?').run(danaId);
  const danaUser = user(db, danaId);
  importSource(db, dana, 'county-hospital');
  importSource(db, dana, 'town-pharmacy');
  intake(db, dana, 'Entered by you', [
    { kind: 'allergy', substance: 'Sulfa drugs', reaction: 'Rash' },
    { kind: 'insurance', payer: 'Medicare (demo)', memberId: 'DEMO00012345' }
  ]);

  const eli = store.createChildProfile(db, danaUser, { givenName: 'Eli', familyName: 'Whitfield', birthDate: '2017-05-09', authorityConfirmed: true }).id;
  importSource(db, eli, 'valley-clinic');
  intake(db, eli, 'Entered by Dana Whitfield (caregiver)', [
    { kind: 'allergy', substance: 'Peanuts', reaction: 'Anaphylaxis; carries epinephrine', severe: true },
    { kind: 'insurance', payer: 'SoonerCare (demo)', memberId: 'DEMO00024680' }
  ]);

  // Ruth has her own account; Dana asked for access and Ruth approved full access.
  const { userId: ruthId, profileId: ruth } = store.createUser(db, { name: 'Ruth Whitfield', email: 'ruth@example.com', password: DEMO_PASSWORD, birthDate: '1944-02-20' });
  const ruthUser = user(db, ruthId);
  importSource(db, ruth, 'regional-medical');
  intake(db, ruth, 'Entered by you', [
    { kind: 'medication', name: 'Donepezil', dose: '10 mg', frequency: 'At bedtime' },
    { kind: 'allergy', substance: 'Codeine', reaction: 'Nausea' },
    { kind: 'insurance', payer: 'Medicare (demo)', memberId: 'DEMO00067890' }
  ]);
  const req = store.requestAccess(db, danaUser, { email: 'ruth@example.com', relationship: 'parent' });
  store.approveRequest(db, ruthUser, req.id, 'full');

  // Sam: view-only caregiver on Dana's record (Dana invited him); his request to Ruth is waiting.
  const { userId: samId } = store.createUser(db, { name: 'Sam Whitfield', email: 'sam@example.com', password: DEMO_PASSWORD, birthDate: '1966-09-30' });
  const samUser = user(db, samId);
  const inv = store.inviteCaregiver(db, danaUser, store.getProfile(db, dana)!, { email: 'sam@example.com', level: 'view', relationship: 'spouse' });
  store.acceptInvite(db, samUser, inv.id);
  store.requestAccess(db, samUser, { email: 'ruth@example.com', relationship: 'other' });

  // Dana has been sharing with Prairie Valley Clinic for two days (1 week share).
  const pv = clinicByName(db, 'Prairie Valley Clinic');
  db.prepare('UPDATE resources SET created_at = ? WHERE profile_id = ?').run(daysAgo(3), dana);
  const share = await shares.createShare(db, baseUrl, store.getProfile(db, dana)!, danaUser, {
    clinicId: pv.id, categories: ['medications', 'allergies', 'conditions', 'labs', 'vitals', 'immunizations', 'procedures', 'insurance', 'summaries', 'notes'], hours: 24 * 7
  });
  db.prepare('UPDATE shares SET created_at = ?, exp = ?, first_opened_at = ? WHERE id = ?')
    .run(daysAgo(2), Math.floor((Date.now() - 2 * 864e5) / 1000) + 7 * 86400, daysAgo(2, -1), share.id);
  shares.markSeen(db, pv.id, dana);
  db.prepare('UPDATE clinic_patients SET seen_at = ? WHERE clinic_id = ? AND profile_id = ?').run(daysAgo(2, -1), pv.id, dana);
  // Since then Dana added a new medication: the clinic sees it flagged as new.
  intake(db, dana, 'Entered by you', [{ kind: 'medication', name: 'Vitamin D3', dose: '2,000 IU', frequency: 'Once daily' }]);
  db.prepare("UPDATE resources SET created_at = ? WHERE profile_id = ? AND json LIKE '%Vitamin D3%'").run(daysAgo(1), dana);

  clinic.clinicSendMessage(db, pv, 'Maria Lopez', dana,
    'Hi Dana, this is Maria at Prairie Valley Clinic. Before your follow-up on Monday, could you sign the release form we sent? It lets us request your County Hospital imaging. Thanks!');
  forms.assignForm(db, pv, 'Maria Lopez', dana, 'release-of-information');
  const ack = forms.assignForm(db, pv, 'Maria Lopez', dana, 'hipaa-notice');
  forms.signForm(db, forms.getForm(db, ack.id)!, danaUser, 'Patient', {
    answers: { contactPreference: ['Text message'], messageOk: ['Yes'] }, signature: 'Dana Whitfield', agreed: [true]
  });
  db.prepare('UPDATE forms SET assigned_at = ?, signed_at = ? WHERE id = ?').run(daysAgo(2), daysAgo(2, -1), ack.id);
  clinic.clinicSendItems(db, pv, 'Maria Lopez', dana, [
    intakeToResource({ kind: 'lab', name: 'Hemoglobin A1c', value: '6.9', unit: '%', date: daysAgo(2).slice(0, 10) }),
    intakeToResource({
      kind: 'note', title: 'Visit summary: diabetes follow-up', date: daysAgo(2).slice(0, 10),
      text: 'A1c improved from 7.2% to 6.9%. Continue metformin 500 mg twice daily. Keep walking 30 minutes most days. Recheck A1c in 3 months. Follow-up visit Monday.'
    })
  ]);

  // Ruth shares with Regional Medical Center until she stops (Dana set it up as her caregiver).
  await shares.createShare(db, baseUrl, store.getProfile(db, ruth)!, danaUser, {
    clinicId: clinicByName(db, 'Regional Medical Center').id, categories: ['medications', 'allergies', 'conditions', 'insurance', 'notes'], hours: null
  });

  // Provider notes: Dana has asked County Hospital ER to release her ED note (waiting at their
  // front desk); Prairie Valley already released Eli's well-child note to Dana.
  const noteOf = (pid: string, like: string) => (db.prepare("SELECT id FROM resources WHERE profile_id = ? AND category = 'notes' AND json LIKE ?").get(pid, `%${like}%`) as { id: string }).id;
  notes.requestNote(db, danaUser, dana, noteOf(dana, 'Emergency department note'));
  const eliReq = notes.requestNote(db, danaUser, eli, noteOf(eli, 'Well-child visit'));
  db.prepare('UPDATE note_requests SET created_at = ? WHERE id = ?').run(daysAgo(4), eliReq.id);
  notes.respondToNoteRequest(db, pv, 'Maria Lopez', eliReq.id, true);
  db.prepare('UPDATE note_requests SET responded_at = ? WHERE id = ?').run(daysAgo(3), eliReq.id);
  return true;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.DB_FILE || 'data/risingstar.db';
  if (process.argv.includes('--reset')) for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  const db = openDb(file);
  console.log((await seedDemo(db)) ? `Demo data created in ${file}` : 'Demo data already exists.');
  console.log(`Patient: ${DEMO_EMAIL} / ${DEMO_PASSWORD}   Front desk: ${DEMO_DESK_EMAIL} / ${DEMO_PASSWORD}`);
}
