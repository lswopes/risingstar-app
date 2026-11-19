// Starts the RisingStar server. Serves the API, the SMART Health Link endpoints,
// and (after `npm run build`) the patient app and front-desk console.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { seedClinics, seedDemo, DEMO_DESK_EMAIL, DEMO_EMAIL, DEMO_PASSWORD } from './seed.ts';
import { walletConfigFromEnv } from './wallet.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const baseUrl = process.env.BASE_URL || `http://localhost:${port}`;
const dbFile = process.env.DB_FILE || path.join(here, '..', 'data', 'risingstar.db');
const webDist = path.join(here, '..', '..', 'web', 'dist');

const { app, db } = await buildApp({
  dbFile,
  baseUrl,
  webDist,
  secureCookies: baseUrl.startsWith('https://'),
  logger: process.env.LOG !== 'quiet',
  wallet: walletConfigFromEnv()
});

seedClinics(db); // clinics and their front desk sign-ins are always there
if (process.env.SEED_DEMO !== 'false' && (await seedDemo(db))) {
  console.log('Demo data created.');
}

await app.listen({ port, host: process.env.HOST || '0.0.0.0' });
console.log(`\nRisingStar prototype running at ${baseUrl}`);
console.log(`  Patient app:     ${baseUrl}/`);
console.log(`  Front desk view: ${baseUrl}/desk\n`);
if (process.env.SEED_DEMO !== 'false') {
  console.log(`  Demo patient:    ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  console.log(`  Demo front desk: ${DEMO_DESK_EMAIL} / ${DEMO_PASSWORD}\n`);
}
