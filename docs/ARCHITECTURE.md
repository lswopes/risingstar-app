# Architecture

## The pieces

```
 Patient's phone                    RisingStar hub                       Clinic front desk
 ───────────────                    ──────────────                       ─────────────────
 Patient app (PWA)  ── HTTPS ──▶   API (Fastify)                         Desk console (/desk)
  · record                          · accounts, sessions                  · scan / upload / paste
  · share → QR  ◀── link + QR ──    · records (FHIR R4 in SQLite)          · decrypt in browser
                                    · shares (encrypted JWE)  ◀── SHL ──  · accept / reject
                                    · activity log                        · export FHIR / HL7 v2
```

- **server/** — Node 22, Fastify 5, Node's built-in SQLite (`node:sqlite`), `jose` for
  encryption, `qrcode`, `pdfkit`. Run with `tsx`, so there is no compile step.
- **web/** — React 19 + Vite, two pages: the patient app and the desk console. The
  server serves the built files, so one process runs everything.

## Data model

| Table | Holds |
|---|---|
| `users` | Account holder: email, name, scrypt password hash, identity-verified flag |
| `sessions` | Random session tokens (HTTP-only cookie, 7 days) |
| `profiles` | People whose records the user manages: `self`, `child`, `parent`, `spouse`, `other` |
| `resources` | One FHIR R4 resource per row, with category, source name and source kind (`imported` / `patient`) |
| `shares` | One SMART Health Link: facility, categories, encryption key, encrypted bundle, expiry, revoked/opened times |
| `events` | Activity log shown to the patient |

Every profile and share lookup checks the owner, and returns "not found" rather than
"forbidden" so one account cannot learn about another's data.

## How a share works (SMART Health Links)

1. The patient picks a facility, categories and a duration.
2. The server builds a FHIR `Bundle` (Patient first, every resource pointing to it and
   tagged `imported` or `patient-provided`), and encrypts it as a compact JWE
   (`alg: dir`, `enc: A256GCM`) with a fresh random 256-bit key.
3. The link is `shlink:/` + base64url JSON `{url, key, exp, label, v: 1}`, prefixed with
   the desk viewer address so a phone camera opens it directly: `https://…/desk#shlink:/…`.
   The part after `#` is never sent to a server.
4. The desk `POST`s `{recipient}` to `url` and gets a manifest listing the file; it
   fetches the JWE and decrypts it with the key from the link, in the browser (WebCrypto).
5. The manifest request records who opened it; the patient sees it in near real time.
6. Revoking or expiry makes the manifest and file return 404 straight away.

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

- **The server holds the share key.** Here the server makes the key so the app stays
  simple. In production the patient's device should generate the key and encrypt the
  bundle, so RisingStar's servers only ever store ciphertext for shares.
- **Records at rest are not encrypted** beyond what the disk provides. Production needs
  field- or volume-level encryption with managed keys.
- **Identity verification is a stand-in button.** Production needs IAL2 proofing
  (e.g. CLEAR, ID.me or a mobile driver's licence).
- **Provider connections are fictional.** Production uses SMART on FHIR patient access
  to each portal, and TEFCA individual access services where available.
- **Caregiver authority is self-attested** with a checkbox. Production needs proxy
  verification, age-based rules for teenagers (Oklahoma and federal rules on minors'
  consent), and handling when a child turns 18.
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
