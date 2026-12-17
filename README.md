# RisingStar — working prototype

A patient-controlled health record hub. Patients gather their records once, then share
them at check-in with a QR code. The front desk scans it, reviews each item, and sends
what it accepts into its own EHR in the format that EHR takes. While a patient keeps
sharing, the clinic and the patient stay connected: messages, consent forms and updates
flow both ways.

> **Prototype. Fictional data only.** Never load real patient information into this
> build. It has not been through a security review and is not hosted to HIPAA standards.

## What works

**Patient app** (installable web app, built for phones)
- Records for yourself and for the people you care for:
  - **Add a child** (under 18): you manage the record as parent or guardian
  - **Connect to an adult's account**: they get a request and must approve it, choosing
    *view only* or *full access*
  - **Add a caregiver** to your own record (or your child's): they accept the invitation;
    you can change their access or remove it at any time
- Import from four fictional providers, upload a FHIR R4 Bundle, or type information in.
  Every item shows where it came from
- Share at check-in for **1 day, 1 week, 1 month, or until you stop**. The clinic sees
  updates for as long as you share
- **Provider notes** travel with the record to every clinic the patient shares with (on by
  default; the patient can leave them out of a share). The patient sees that a note exists,
  when and where it came from, but not what it says. **Ask to release it** sends a request to
  the front desk of the clinic that wrote it; once released, the patient can read it
- **Activity → Who has access now**: every clinic (and wallet card) with access, with
  *Stop sharing* that takes effect immediately; plus the full history
- **Inbox**: messages with clinics, consent forms to fill in and sign (with a PDF copy
  you can open any time), and updates clinics sent for your record, which you add or decline
- Wallet card for emergencies with **Add to Apple Wallet** and **Print**
  (Apple Wallet needs a certificate first; see [docs/APPLE_WALLET.md](docs/APPLE_WALLET.md))

**Front desk** (`/desk`, for a desktop or tablet at check-in)
- **Scan QR code**: webcam, photo upload or pasted link. Works without signing in, so
  emergency staff can read a wallet card. Accept or reject each item; download FHIR R4 or
  HL7 v2 (preview); print
- **Note requests** (clinic sign-in): patients asking to read notes this clinic wrote,
  with the note to review, how long they've waited, and **Release** or **Decline** (with a
  reason the patient sees)
- Provider notes are readable by any signed-in clinic that receives the record, whether by QR
  or the Patients list. Anonymous QR readers (including the patient opening their own link)
  get everything except the notes
- **Patients** (clinic sign-in): everyone currently sharing with the clinic, flagged with
  *new to upload*, *new message* and *unsigned forms*. For each patient:
  - **Record**: new items since your last download, highlighted, with a *New only* filter
  - **Messages** with the patient
  - **Consent forms**: send one of four sample forms; see status; open the signed PDF
  - **Send to patient**: provider notes (added straight to the record, locked), visit
    summaries the patient reads, lab results, medications, allergies, conditions, or a FHIR
    file from your EHR
  - Everything disappears the moment the patient stops sharing or the share ends

## Run it

You need **Node.js 22.13 or newer** (it uses Node's built-in SQLite).

```bash
npm install
npm run demo
```

| Open | Sign in as (password `risingstar-demo` for all) |
|---|---|
| Patient app: <http://localhost:3000> | `dana@example.com` — Dana, with her son Eli and her mother Ruth |
| | `ruth@example.com` — Ruth; Sam's request to connect is waiting for her |
| | `sam@example.com` — Sam, view-only caregiver on Dana's record |
| Front desk: <http://localhost:3000/desk> | `desk@prairievalley.example` — already has Dana sharing, with a message, a form and new information |
| | `desk@countyer.example` — Dana's request to read her ER note is waiting here |
| | `desk@townfamily.example`, `desk@regional.example`, `desk@lakeside.example` |

Use two browser windows (or a normal and a private window) to be the patient and the
front desk at the same time. See [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) for a guided walk-through.

The demo data is created on first run. Reset it with `npm run seed`. Databases from the
first prototype are rebuilt automatically.

To scan with a real phone on the same Wi-Fi, start with your computer's address so links
point there: `BASE_URL=http://192.168.1.20:3000 npm run demo`. Phone browsers only allow
the camera on `https://` or `localhost`, so for the desk's camera scanner use an HTTPS
tunnel (e.g. `cloudflared tunnel --url http://localhost:3000`) and set `BASE_URL` to it.

### Development

```bash
npm run dev        # API on :3000 with reload, web app on :5173 with hot reload
npm test           # 24 API tests: access rules, caregivers, sharing, desk, forms, messages, provider notes, Wallet pass
npm run typecheck
npm run e2e        # browser walk-through; needs a fresh demo server running and Playwright
```

After `npm run build`, restart the server so it picks up the new files.

### Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `BASE_URL` | `http://localhost:PORT` | Public address put inside share links |
| `DB_FILE` | `server/data/risingstar.db` | SQLite database file |
| `SEED_DEMO` | `true` | Create the demo family on first start |
| `WALLET_*` | unset | Apple Wallet signing; see [docs/APPLE_WALLET.md](docs/APPLE_WALLET.md) |

## Layout

```
server/   Node + Fastify API, SQLite, SMART Health Links, forms, messages, Wallet passes, tests
web/      React app: patient app (index.html) and front desk (desk.html)
scripts/  end-to-end browser test
docs/     ARCHITECTURE.md, APPLE_WALLET.md, DEMO_SCRIPT.md
```
