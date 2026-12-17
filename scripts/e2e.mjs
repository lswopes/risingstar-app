// End-to-end check in a real browser (Playwright). Start the server on a fresh demo
// database first (`npm run seed && npm run demo`), then run `npm run e2e`.
// Set BASE_URL to test another host. Screenshots land in e2e-screenshots/.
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
const PASSWORD = 'risingstar-demo';
fs.mkdirSync(OUT, { recursive: true });
const step = (msg) => console.log('✓', msg);
const fail = (msg) => { throw new Error(msg); };

const browser = await chromium.launch();
const errors = [];
let shot = 0;
const snap = (page, name, full = false) => page.screenshot({ path: `${OUT}/${String(++shot).padStart(2, '0')}-${name}.png`, fullPage: full });

async function phone(email) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${email}: ${e.message}`));
  await page.goto(BASE + '/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return page;
}

async function deskPage(email) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`desk ${email ?? ''}: ${e.message}`));
  await page.goto(BASE + '/desk');
  if (email) {
    await page.getByRole('button', { name: 'Clinic sign-in' }).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('heading', { name: 'Patients sharing with your clinic' }).waitFor();
  }
  return page;
}
const go = (page, route) => page.evaluate((r) => { location.hash = '/' + r; }, route);

try {
  // ---------- Patient: inbox from Prairie Valley Clinic ----------
  const dana = await phone('dana@example.com');
  await dana.getByText('Hi, Dana.').waitFor();
  await dana.getByText('1 form to sign').waitFor();
  await snap(dana, 'home');
  step('Dana signs in; home shows a form to sign, updates to review and a message');

  await go(dana, 'inbox');
  await dana.getByText('Updates to review').waitFor();
  await snap(dana, 'inbox', true);
  await dana.getByRole('link', { name: /Authorization to release health information/ }).click();
  await dana.getByLabel('Release to (person or organization) *').fill('County Hospital imaging department');
  await dana.getByLabel('Imaging reports').check();
  await dana.getByLabel('Purpose *').fill('Continuing care');
  await dana.getByLabel('This authorization ends on *').fill('2027-12-31');
  await dana.getByRole('button', { name: 'Sign form' }).click();
  await dana.getByText('Check each statement').waitFor();
  for (const box of await dana.getByRole('checkbox', { name: /I understand/ }).all()) await box.check();
  await dana.getByLabel(/Type your full name to sign/).fill('Dana Whitfield');
  await snap(dana, 'form-filled', true);
  await dana.getByRole('button', { name: 'Sign form' }).click();
  await dana.getByText('Signed forms').waitFor();
  step('Dana fills in and signs the release form (validation enforced)');

  const a1c = dana.locator('.item', { hasText: 'Hemoglobin A1c' });
  await a1c.getByRole('button', { name: 'Add to record' }).click();
  await dana.getByText('Added Hemoglobin A1c to the record').waitFor();
  step('Dana accepts the lab result the clinic sent');

  await dana.getByRole('link', { name: /Prairie Valley Clinic/ }).click();
  await dana.getByText('could you sign the release form').waitFor();
  await dana.getByLabel('Message').fill('Signed it just now. See you Monday!');
  await dana.getByRole('button', { name: 'Send' }).click();
  await dana.getByText('Signed it just now').waitFor();
  await snap(dana, 'thread');
  step('Dana reads and answers the clinic message');

  // ---------- Patient: share with another clinic ----------
  await go(dana, 'share');
  await dana.getByLabel('Clinic', { exact: true }).selectOption({ label: 'Town Family Practice' });
  await dana.getByRole('button', { name: '1 month' }).click();
  await snap(dana, 'share-options', true);
  await dana.getByRole('button', { name: 'Create QR code' }).click();
  const qr = dana.getByAltText('QR code for your shared record');
  await qr.waitFor();
  await qr.screenshot({ path: `${OUT}/qr-only.png` });
  await snap(dana, 'share-qr');
  step('Dana shares with Town Family Practice for 1 month');

  // ---------- Desk: Town Family Practice scans ----------
  const town = await deskPage('desk@townfamily.example');
  await town.getByRole('tab', { name: 'Scan QR code' }).click();
  await town.locator('input[type=file]').setInputFiles(`${OUT}/qr-only.png`);
  await town.getByRole('heading', { name: 'Dana Whitfield' }).waitFor({ timeout: 10000 });
  await snap(town, 'desk-scan', true);
  await dana.getByText(/Opened by the clinic/).waitFor({ timeout: 10000 });
  await town.getByRole('tab', { name: /Patients/ }).click();
  await town.getByRole('button', { name: 'Open Dana Whitfield' }).waitFor();
  step('Town Family Practice scans the QR; Dana appears in its patient list, and Dana sees it was opened');

  // ---------- Desk: Prairie Valley Clinic patient contact ----------
  const pv = await deskPage('desk@prairievalley.example');
  const danaRow = pv.getByRole('button', { name: 'Open Dana Whitfield' });
  await danaRow.getByText('1 new to upload').waitFor();
  await danaRow.getByText('1 new message').waitFor();
  await snap(pv, 'desk-patients');
  await danaRow.click();
  await pv.getByText('since your last download').waitFor();
  if (!(await pv.getByText('Vitamin D3').isVisible())) fail('new item not shown');
  if (await pv.getByText('Metformin 500 mg').isVisible()) fail('"New only" should hide older items');
  await snap(pv, 'desk-new-info', true);
  const [dl] = await Promise.all([pv.waitForEvent('download'), pv.getByRole('button', { name: 'Download FHIR R4' }).click()]);
  const bundle = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  if (bundle.entry.length !== 2 || !JSON.stringify(bundle).includes('Vitamin D3')) fail('export should hold the patient and the one new item');
  await pv.getByText('Nothing new since your last download.').waitFor();
  step('Prairie Valley sees "1 new to upload", downloads just the new item, and the flag clears');

  await pv.getByRole('tab', { name: /Messages/ }).click();
  await pv.getByText('Signed it just now').waitFor();
  await pv.getByLabel('Message to Dana').fill('Thanks Dana! We sent the consent to treat form for Monday too.');
  await pv.getByRole('button', { name: 'Send' }).click();
  await pv.getByText('We sent the consent to treat form').waitFor();
  await pv.getByRole('tab', { name: 'Consent forms' }).click();
  await pv.locator('.item', { hasText: 'Authorization to release' }).getByText('Signed', { exact: true }).waitFor();
  await pv.getByLabel('Form', { exact: true }).selectOption({ label: 'Consent to treatment' });
  await pv.getByRole('button', { name: 'Send form' }).click();
  await pv.getByText('Sent. The patient can fill it in').waitFor();
  await snap(pv, 'desk-forms', true);
  await pv.getByRole('tab', { name: 'Send to patient' }).click();
  await pv.getByRole('button', { name: 'Medication' }).click();
  await pv.getByLabel('Medication').fill('Lisinopril');
  await pv.getByLabel('Dose').fill('20 mg');
  await pv.getByLabel('How often').fill('Once daily (dose increased)');
  await pv.getByRole('button', { name: '+ Add to list' }).click();
  await pv.getByRole('button', { name: /Send 1 to Dana/ }).click();
  await pv.getByText(/1 item sent for Dana to review/).waitFor();
  await snap(pv, 'desk-send', true);
  step('Prairie Valley replies, sends a consent form and a medication update');

  await go(dana, 'inbox');
  await dana.reload();
  await dana.getByRole('link', { name: /Consent to treatment/ }).waitFor();
  await dana.locator('.item', { hasText: 'Lisinopril 20 mg' }).getByRole('button', { name: 'Add to record' }).waitFor();
  step('the new form and update arrive in Dana\'s inbox');

  // ---------- Provider notes ----------
  await pv.getByRole('tab', { name: /^Record/ }).click();
  const everything = pv.getByRole('button', { name: 'Everything' });
  if (await everything.count()) await everything.click();
  const edNote = pv.locator('.desk-item', { hasText: 'Emergency department note' });
  await edNote.getByText('Read note').click();
  await edNote.getByText(/Glucose 64/).waitFor();
  await snap(pv, 'desk-reads-note', true);
  step('Prairie Valley can read the provider note County Hospital wrote');

  await go(dana, 'record');
  await dana.getByRole('button', { name: /Provider notes/ }).click();
  const raw = await dana.locator('main').innerText();
  if (/Glucose|PHQ-9|Behavioral/.test(raw)) fail('patient can see note content before release');
  await dana.getByRole('button', { name: /Ask County Hospital Emergency Room to release it/ }).click();
  await dana.getByRole('status').getByText(/Request sent to County Hospital/).waitFor();
  await snap(dana, 'notes-locked', true);
  step('Dana sees her provider notes are locked (no content) and asks County Hospital to release one');

  const county = await deskPage('desk@countyer.example');
  await county.getByRole('tab', { name: /Note requests/ }).click();
  await county.getByRole('heading', { name: 'Patients asking to read your notes' }).waitFor();
  const cards = county.locator('.card', { hasText: 'Waiting for you' });
  if ((await cards.count()) !== 2) fail(`expected 2 waiting requests, saw ${await cards.count()}`);
  const ed = cards.filter({ hasText: 'Emergency department note' });
  await ed.getByRole('button', { name: 'Show note' }).click();
  await ed.getByText(/Glucose 64/).waitFor();
  await snap(county, 'desk-note-requests', true);
  await ed.getByRole('button', { name: 'Release to patient' }).click();
  const bh = county.locator('.card', { hasText: 'Behavioral health progress note' }).filter({ hasText: 'Waiting for you' });
  await bh.getByRole('button', { name: 'Decline…' }).click();
  await bh.getByLabel('Reason the patient will see').fill('Please book a visit so your counselor can go over this note with you.');
  await bh.getByRole('button', { name: 'Decline request' }).click();
  await county.getByText('No requests waiting.').waitFor();
  step('County Hospital\'s front desk reviews both requests: releases one, declines one with a reason');

  await dana.reload();
  await dana.getByRole('button', { name: /Provider notes/ }).click();
  await dana.getByText(/Please book a visit so your counselor/).waitFor();
  await dana.getByRole('link', { name: 'Read note' }).first().click();
  await dana.getByText(/Glucose 64 on arrival/).waitFor();
  await snap(dana, 'note-released', true);
  step('Dana sees the decline reason, and reads the released note');

  // ---------- Patient: who has access, stop sharing ----------
  await go(dana, 'activity');
  await dana.getByRole('heading', { name: 'Who has access now' }).waitFor();
  await snap(dana, 'activity-access', true);
  const townItem = dana.locator('.item', { hasText: 'Town Family Practice' }).first();
  await townItem.getByRole('button', { name: 'Stop sharing' }).click();
  await townItem.getByRole('button', { name: 'Yes, stop sharing' }).click();
  await dana.getByRole('status').getByText('Stopped sharing with Town Family Practice').waitFor();
  await town.getByRole('button', { name: 'Open Dana Whitfield' }).click().catch(() => {});
  await town.getByText(/No longer sharing|No patients are sharing/).first().waitFor({ timeout: 20000 });
  step('Dana stops sharing with Town Family Practice; their desk loses access');

  // ---------- Caregivers ----------
  const ruth = await phone('ruth@example.com');
  await ruth.getByText('1 caregiver request waiting for you').click();
  const samReq = ruth.locator('.item', { hasText: 'Sam Whitfield wants access' });
  await samReq.getByText('View only').click();
  await snap(ruth, 'ruth-approve', true);
  await samReq.getByRole('button', { name: 'Approve' }).click();
  await ruth.getByText('Access approved').waitFor();
  await ruth.getByText('People with access to your records').waitFor();
  await snap(ruth, 'ruth-caregivers', true);
  step('Ruth approves Sam\'s request with view-only access');

  const sam = await phone('sam@example.com');
  await go(sam, 'people');
  await sam.getByRole('button', { name: /Ruth Whitfield/ }).click();
  await sam.getByText(/view-only access to Ruth/).waitFor();
  if (await sam.getByRole('button', { name: 'Share at check-in' }).count()) fail('view-only caregiver should not see Share');
  await snap(sam, 'sam-view-only');
  step('Sam can open Ruth\'s record view-only, without share controls');

  await go(dana, 'people');
  await dana.getByRole('button', { name: /Add a child/ }).click();
  await dana.getByLabel('First name').fill('Maya');
  await dana.getByLabel('Last name').fill('Whitfield');
  await dana.getByLabel('Date of birth').fill('2001-03-03');
  await dana.getByText("I am this child's parent").click();
  await dana.getByRole('button', { name: 'Add child' }).click();
  await dana.getByText(/18 or older/).waitFor();
  await dana.getByLabel('Date of birth').fill('2020-03-03');
  await dana.getByRole('button', { name: 'Add child' }).click();
  await dana.getByRole('heading', { name: "Maya's record" }).waitFor();
  step('adding an adult as a "child" is refused; a real child is added');

  await go(dana, 'people');
  await dana.getByRole('button', { name: /Add a caregiver/ }).click();
  await dana.getByLabel('Whose record').selectOption({ label: "Eli's" });
  await dana.getByLabel("Caregiver's email address").fill('grandpa@example.com');
  await dana.getByRole('radio', { name: /^Full access/ }).check();
  await dana.getByRole('button', { name: 'Send invitation' }).click();
  await dana.getByText('Invitation not accepted yet').waitFor();
  await dana.getByRole('button', { name: /Connect to an adult/ }).click();
  await dana.getByLabel('Their email address').fill('aunt.jo@example.com');
  await dana.getByRole('button', { name: 'Send request' }).click();
  await dana.getByText('Waiting for approval').waitFor();
  await snap(dana, 'people', true);
  step('Dana invites a caregiver for Eli and sends a connection request to another adult');

  // ---------- Wallet card ----------
  await dana.getByRole('button', { name: /Eli Whitfield/ }).click();
  await go(dana, 'card');
  await dana.getByRole('button', { name: 'Create wallet card' }).click();
  await dana.getByAltText('Wallet card QR code').waitFor();
  await dana.getByRole('button', { name: 'Add to Apple Wallet' }).click();
  await dana.getByText(/Apple Wallet is not set up on this server yet/).waitFor();
  await snap(dana, 'wallet-card');
  step('Eli\'s wallet card shows Add to Apple Wallet (explains setup) and Print');

  if (errors.length) fail('page errors:\n' + errors.join('\n'));
  console.log(`\nAll end-to-end checks passed. Screenshots are in ${OUT}/`);
} catch (e) {
  console.error('✗', e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
