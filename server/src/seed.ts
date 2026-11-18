// Demo data: one account (Dana) managing three profiles. All fictional.
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import { openDb, type DB } from './db.ts';
import { getDemoSource } from './demo-sources.ts';
import { intakeToResource, type IntakeItem } from './fhir.ts';
import * as store from './store.ts';

export const DEMO_EMAIL = 'dana@example.com';
export const DEMO_PASSWORD = 'risingstar-demo';

function importSource(db: DB, profileId: string, sourceId: string) {
  const src = getDemoSource(sourceId)!;
  const name = `${src.name} (${src.ehr})`;
  const n = store.addResources(db, profileId, src.resources, { name, kind: 'imported' });
  store.logEvent(db, profileId, 'import', `${n} records imported from ${name}`);
}

function intake(db: DB, profileId: string, who: string, items: IntakeItem[]) {
  store.addResources(db, profileId, items.map(intakeToResource), { name: who, kind: 'patient' });
  store.logEvent(db, profileId, 'intake', `${items.length} items added to your record`);
}

export function seedDemo(db: DB) {
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(DEMO_EMAIL)) return false;
  const { userId, profileId: dana } = store.createUser(db, { name: 'Dana Whitfield', email: DEMO_EMAIL, password: DEMO_PASSWORD, birthDate: '1968-04-12' });
  db.prepare('UPDATE users SET identity_verified = 1 WHERE id = ?').run(userId);

  importSource(db, dana, 'county-hospital');
  importSource(db, dana, 'town-pharmacy');
  intake(db, dana, 'Entered by you', [
    { kind: 'allergy', substance: 'Sulfa drugs', reaction: 'Rash' },
    { kind: 'insurance', payer: 'Medicare (demo)', memberId: 'DEMO00012345' }
  ]);

  const ruth = store.createProfile(db, userId, { givenName: 'Ruth', familyName: 'Whitfield', birthDate: '1944-02-20', relationship: 'parent' }).id;
  importSource(db, ruth, 'regional-medical');
  intake(db, ruth, 'Entered by Dana Whitfield (caregiver)', [
    { kind: 'medication', name: 'Donepezil', dose: '10 mg', frequency: 'At bedtime' },
    { kind: 'allergy', substance: 'Codeine', reaction: 'Nausea' },
    { kind: 'insurance', payer: 'Medicare (demo)', memberId: 'DEMO00067890' }
  ]);

  const eli = store.createProfile(db, userId, { givenName: 'Eli', familyName: 'Whitfield', birthDate: '2017-05-09', relationship: 'child' }).id;
  importSource(db, eli, 'valley-clinic');
  intake(db, eli, 'Entered by Dana Whitfield (caregiver)', [
    { kind: 'allergy', substance: 'Peanuts', reaction: 'Anaphylaxis; carries epinephrine', severe: true },
    { kind: 'insurance', payer: 'SoonerCare (demo)', memberId: 'DEMO00024680' }
  ]);
  return true;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.DB_FILE || 'data/risingstar.db';
  if (process.argv.includes('--reset')) for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  const db = openDb(file);
  console.log(seedDemo(db) ? `Demo data created in ${file}` : 'Demo account already exists.');
  console.log(`Sign in with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}
