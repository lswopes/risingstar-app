// End-to-end check in a real browser (Playwright). Start the server first
// (`npm run demo`), then run `npm run e2e`. Set BASE_URL to test another host.
// Flow: sign in → create a share → screenshot the QR → front desk decodes that
// image, decrypts the record → patient sees "opened" → patient ends the share
// → the same link no longer works.
import fs from 'node:fs';

import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright')); } catch {
  try { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright')); } catch { /* not installed globally either */ }
}
if (!chromium) {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = 'e2e-screenshots';
fs.mkdirSync(OUT, { recursive: true });
const step = (msg) => console.log('✓', msg);
const fail = (msg) => { console.error('✗', msg); process.exit(1); };

const browser = await chromium.launch();
const errors = [];
try {
  const patient = await browser.newPage({ viewport: { width: 390, height: 844 } });
  patient.on('pageerror', (e) => errors.push('patient: ' + e.message));
  await patient.goto(BASE + '/');
  await patient.getByRole('button', { name: 'Sign in' }).click();
  await patient.getByText('Hi, Dana.').waitFor();
  await patient.screenshot({ path: `${OUT}/01-home.png` });
  step('signed in as the demo patient');

  await patient.goto(BASE + '/#/record');
  await patient.getByRole('button', { name: /Allergies/ }).click();
  await patient.getByText('Penicillin').first().waitFor();
  await patient.screenshot({ path: `${OUT}/02-record.png`, fullPage: true });
  step('record shows imported and patient-provided items');

  await patient.goto(BASE + '/#/share');
  await patient.getByLabel('Facility', { exact: true }).selectOption('Prairie Valley Clinic');
  await patient.getByRole('button', { name: 'Create QR code' }).click();
  const qr = patient.getByAltText('QR code for your shared record');
  await qr.waitFor();
  await patient.screenshot({ path: `${OUT}/03-share-qr.png` });
  const qrPng = `${OUT}/qr-only.png`;
  await qr.screenshot({ path: qrPng });
  step('created a share and showed its QR code');

  const desk = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  desk.on('pageerror', (e) => errors.push('desk: ' + e.message));
  await desk.goto(BASE + '/desk');
  await desk.getByLabel(/Your name or desk/).fill('Prairie Valley Clinic front desk');
  await desk.locator('input[type=file]').setInputFiles(qrPng);
  await desk.getByRole('heading', { name: 'Dana Whitfield' }).waitFor({ timeout: 10000 });
  await desk.getByRole('heading', { name: 'Allergies' }).waitFor();
  if (await desk.getByRole('heading', { name: 'Visit notes' }).count()) fail('visit notes were shared although they are off by default');
  await desk.screenshot({ path: `${OUT}/04-desk.png`, fullPage: true });
  step('front desk decoded the QR image and decrypted the record (notes withheld)');

  const [dl] = await Promise.all([desk.waitForEvent('download'), desk.getByRole('button', { name: 'Download FHIR R4' }).click()]);
  const bundle = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  if (bundle.resourceType !== 'Bundle' || bundle.entry[0].resource.resourceType !== 'Patient') fail('FHIR export is not a Bundle with a Patient first');
  const patientUrl = bundle.entry[0].fullUrl;
  const dangling = bundle.entry.slice(1).filter((e) => ![e.resource.subject, e.resource.patient, e.resource.beneficiary].some((r) => r?.reference === patientUrl));
  if (dangling.length) fail(`${dangling.length} exported resources do not reference the Patient`);
  const [dl2] = await Promise.all([desk.waitForEvent('download'), desk.getByRole('button', { name: /HL7 v2/ }).click()]);
  const hl7 = fs.readFileSync(await dl2.path(), 'utf8');
  if (!hl7.startsWith('MSH|') || !hl7.includes('\rAL1|')) fail('HL7 v2 export is missing MSH or AL1 segments');
  step(`exported ${bundle.entry.length - 1} items as FHIR R4 and as HL7 v2`);

  await patient.getByText(/Opened by the clinic/).waitFor({ timeout: 10000 });
  step('patient saw that the clinic opened the share');

  const link = await patient.evaluate(async () => {
    const me = await (await fetch('/api/me')).json();
    const r = await (await fetch(`/api/profiles/${me.profiles[0].id}/shares`)).json();
    return r.shares[0].link;
  });
  await patient.getByRole('button', { name: 'End share now' }).click();
  await patient.getByText('You ended this share.').waitFor();
  await desk.getByRole('button', { name: 'Next patient' }).click();
  await desk.getByLabel('Or paste the link').fill(link);
  await desk.getByRole('button', { name: 'Open link' }).click();
  await desk.getByText(/no longer available/).waitFor();
  step('after the patient ended the share, the link stopped working');

  await patient.goto(BASE + '/#/activity');
  await patient.getByText('Prairie Valley Clinic front desk opened your shared record').waitFor();
  await patient.screenshot({ path: `${OUT}/05-activity.png`, fullPage: true });
  step('activity log names who opened the record');

  await patient.goto(BASE + '/#/profiles');
  await patient.getByRole('button', { name: /Eli Whitfield/ }).click();
  await patient.getByText("Eli's record").waitFor();
  await patient.goto(BASE + '/#/card');
  await patient.getByRole('button', { name: 'Create wallet card' }).click();
  await patient.getByAltText('Wallet card QR code').waitFor();
  await patient.screenshot({ path: `${OUT}/06-wallet-card.png` });
  step('caregiver switched to a child profile and made a wallet card');

  if (errors.length) fail('page errors:\n' + errors.join('\n'));
  console.log(`\nAll end-to-end checks passed. Screenshots are in ${OUT}/`);
} finally {
  await browser.close();
}
