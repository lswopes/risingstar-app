# Architecture

## The pieces

```
 Patient's phone                    RisingStar hub                       Clinic front desk
 ───────────────                    ──────────────                       ─────────────────
 Patient app (PWA)  ── HTTPS ──▶   API (Fastify)                ◀──────  Desk (/desk)
  · records, people, caregivers     · accounts and access levels          · Scan QR (no sign-in)
  · share → QR  ◀── link + QR ──    · records (FHIR R4 in SQLite)         · Patients (clinic sign-in)
  · inbox: messages, forms,         · live shares (SHL) ◀──── SHL ─────     new info, messages,
    clinic updates                  · messages, forms, clinic updates       forms, send updates
  · Wallet card                     · Wallet pass signing                 · export FHIR / HL7 v2
```

- **server/** — Node 22, Fastify 5, Node's built-in SQLite (`node:sqlite`), `jose` for
  encryption, `qrcode`, `pdfkit`, `node-forge` (Wallet pass signing). Run with `tsx`, so
  there is no compile step.
- **web/** — React 19 + Vite, two pages: the patient app and the desk. The server serves
  the built files, so one process runs everything.

## Data model

| Table | Holds |
|---|---|
| `users`, `sessions` | Patient and caregiver accounts (scrypt hashes, HTTP-only cookie) |
| `profiles` | A person's record: `self` (the account holder) or `child` (a minor managed by the account holder) |
| `connections` | Caregiver access to someone else's record: `request` (caregiver asks, owner approves and picks the level) or `invite` (owner invites, caregiver accepts); level `view` or `full` |
| `clinics`, `clinic_users`, `clinic_sessions` | Clinics and front desk staff (separate cookie from patients) |
| `resources` | One FHIR R4 resource per row, with category, source and (for clinic updates) the clinic it came from |
| `shares` | A SMART Health Link: clinic (or free-text place), categories, key, expiry (`NULL` = until stopped), revoked/opened times |
| `clinic_patients` | When each clinic last downloaded each patient's record (drives "new to upload") |
| `messages` | Patient ↔ clinic messages, with read times |
| `forms` | Forms a clinic assigned: template, answers, typed signature, signer and role |
| `inbound` | Items a clinic sent, waiting for the patient to accept or decline |
| `events` | Activity log shown to the patient |

### Access rules

| Who | Can |
|---|---|
| Owner (account holder for `self`, parent/guardian for `child`) | Everything, including managing caregivers |
| Caregiver, full access | View, add information, share, stop sharing, message clinics, sign forms, accept clinic updates |
| Caregiver, view only | View the record, shares, activity, messages and forms |
| Anyone else | Nothing. A record you can't see is reported as "not found", never "forbidden" |
| A clinic | Only patients with an active share to that clinic, and only the shared categories. Signed forms, messages and updates are visible to the clinic while the share is active; the patient keeps copies after it ends |

Children's records can only be created for people under 18. Adults must be connected through
their own account with their approval. Connection requests answer the same way whether or not
an account exists for the email, so they can't be used to discover accounts.

## How a share works (SMART Health Links)

1. The patient picks a clinic (or types another place), the categories and a duration:
   1 day, 1 week, 1 month, or until they stop.
2. The server stores the share with a fresh random 256-bit key. It doesn't store a copy of the
   data: **each time the link is read, the server builds a FHIR `Bundle` from the record as
   it is now** (Patient first, every resource pointing to it and tagged `imported` or
   `patient-provided`) and encrypts it as a compact JWE (`alg: dir`, `enc: A256GCM`).
   That is how a clinic with ongoing access sees updates.
3. The link is `shlink:/` + base64url JSON `{url, key, exp?, flag: "L", label, v: 1}`.
   Flag `L` tells readers it's a long-lived link whose contents can change. It is prefixed
   with the desk address, so a phone camera opens it directly (`https://…/desk#shlink:/…`).
   The part after `#` is never sent to a server.
4. The desk `POST`s `{recipient}` to `url`, gets a manifest, fetches the JWE and decrypts it
   in the browser (WebCrypto). If a signed-in desk from the share's own clinic reads it,
   the server records that clinic's download time.
5. Stopping a share or reaching its expiry makes the link return 404 immediately, removes
   the patient from the clinic's list and closes messaging, forms and updates.

## Clinic ↔ patient

- **New information.** Items in the shared categories that were added after the clinic's
  last download count as new, except items the clinic sent itself. Downloading (or *Mark new
  items as added*) clears the flag.
- **Messages.** Either side can write while a share is active. Afterwards the patient keeps
  the history read-only.
- **Forms.** Four sample templates (consent to treat, privacy notice acknowledgment, release
  of information, financial policy). The server validates required answers and every
  acknowledgment, records the typed signature, signer and role (patient, parent or guardian,
  or caregiver with full access), and renders a PDF. *The wording is sample text; each clinic
  supplies its own.*
- **Updates for the patient's record.** A clinic sends visit summaries, labs, medications,
  allergies, conditions or a FHIR bundle. They wait in the patient's Inbox; accepted items
  enter the record labelled with the clinic's name.

## Provider notes

Notes are FHIR `DocumentReference`s. A document tagged as written for the patient (a visit
summary) is ordinary, readable data; any other document is a **provider note**.

- **Where they come from.** Imported from a provider (each demo source names the RisingStar
  clinic it belongs to), or sent by a clinic's front desk. Each note remembers its origin clinic.
  Notes from a provider that isn't on RisingStar can't be requested through the app.
- **What the patient sees.** The record lists "Provider note · date · source" and a status:
  locked, requested, released, declined (with the reason), or unavailable. The API never sends a
  note's title or text to the patient's app until it is released; the share PDF counts notes but
  doesn't print them. Patients can't delete notes, but can leave them out of a share.
- **Requests.** A patient or full-access caregiver asks; the request goes to the origin clinic's
  **Note requests** queue (that clinic only). Staff see the note, who asked and how long they've
  waited, then release it or decline with a reason. Everything is time-stamped and logged in the
  patient's activity. A declined note can be requested again.
- **Who can read notes.** Any clinic signed in to RisingStar that receives the record: through
  its Patients list, or by scanning the patient's QR while signed in. Because the patient holds
  the link and its key, the hub never puts notes in what an anonymous reader receives;
  the bundle instead carries a tag saying how many notes were held back, and the desk tells
  staff to sign in.
- **Legal review needed.** HIPAA's right of access and the 21st Century Cures Act
  information-blocking rule generally entitle patients to their clinical notes, and delaying or
  conditioning access can count as information blocking for the clinic, and possibly for
  RisingStar as a health IT developer or network. This release-on-request model must be
  reviewed by counsel before any real use (for example, whether release should be automatic
  after a set time, and which narrow exceptions, such as preventing harm, the clinics rely on).

## Apple Wallet

`GET /api/shares/:id/pkpass` builds a generic pass (name, birth date, top allergies, expiry,
the card's QR) and signs its manifest with a detached PKCS #7 signature using the clinic's
Pass Type ID certificate and Apple's WWDR certificate. Without those settings it answers 501
with a plain explanation. Setup: [APPLE_WALLET.md](APPLE_WALLET.md).

## From the desk into the EHR

The prototype stops at downloads: FHIR R4 (accepted items only, references intact) and a
sample HL7 v2.5.1 ADT^A08 with PID, AL1, DG1 and IN1 segments. In the pilot this becomes
per-facility delivery adapters:

| EHR situation | Delivery |
|---|---|
| Reads SMART Health Links (CMS-aligned) | Nothing to do; the desk uses its own reader |
| Has a FHIR write API or app marketplace | SMART on FHIR app writes accepted items |
| Has an HL7 v2 interface engine | ADT / ORU messages over MLLP or SFTP |
| Takes C-CDA documents (Direct, HIE) | C-CDA built from the accepted bundle |
| None of the above | PDF into the scanned-documents queue |

## Known limits of this prototype

- **Clinic accounts are seeded.** Production needs clinic onboarding, staff roles, MFA and
  a business associate agreement with each clinic.
- **Signatures are typed names.** Check with counsel whether that meets Oklahoma's UETA
  requirements for each form, and whether an audit trail or stronger signing is needed.
- **No notifications outside the app.** Production should send push or text alerts for new
  messages, forms and updates (without health details in the alert).
- **Live shares mean the server reads the record on every scan.** That fits the hub model,
  but the encryption design must change if the key moves to the device (next point).
- **The server holds the share key.** Here the server makes the key so the app stays
  simple. In production the patient's device should generate the key and encrypt the
  bundle, so RisingStar's servers only ever store ciphertext for shares.
- **Records at rest are not encrypted** beyond what the disk provides. Production needs
  field- or volume-level encryption with managed keys.
- **Identity verification is a stand-in button.** Production needs IAL2 proofing
  (e.g. CLEAR, ID.me or a mobile driver's licence).
- **Provider connections are fictional.** Production uses SMART on FHIR patient access
  to each portal, and TEFCA individual access services where available.
- **Guardian authority is self-attested** with a checkbox. Production needs proxy
  verification, age-based rules for teenagers (Oklahoma and federal rules on minors'
  consent, and confidential services teens can get on their own), and a hand-off when a
  child turns 18 (their record should move to their own account).
- **No rate limiting, audit export, MFA, password reset or account deletion yet.**
- **Hosting:** to handle real data this must run on HIPAA-eligible infrastructure with
  business associate agreements, logging and backups. The FTC Health Breach Notification
  Rule and Oklahoma's SB 546 (effective January 1, 2027) also apply. Have counsel confirm.

## Next steps toward a pilot

1. Move share encryption onto the device; encrypt data at rest.
2. Real provider connections: start with Epic and the pilot facilities' portals.
3. Identity proofing and MFA.
4. One real EHR delivery adapter, chosen with the first pilot clinic.
5. Hosting on a HIPAA-eligible cloud, security review, penetration test.
6. Usability test with patients and front desk staff in the pilot region.
