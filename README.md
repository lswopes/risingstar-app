# RisingStar — working prototype

A patient-controlled health record hub. Patients gather their records once, then share
them at check-in with a QR code. The front desk scans it, reviews each item, and sends
what it accepts into its own EHR in the format that EHR takes.

> **Prototype. Fictional data only.** Never load real patient information into this
> build. It has not been through a security review and is not hosted to HIPAA standards.

## What works

**Patient app** (installable web app, built for phones)
- Create an account or sign in with the demo account
- One record per person: yourself, plus children, parents or others you care for
  (you confirm you have authority to manage their information)
- Import from four fictional providers (Epic, MEDITECH, TruBridge and a pharmacy), upload
  a FHIR R4 Bundle, or type in medications, allergies, conditions and insurance yourself
- Every item shows where it came from: *Imported* from a provider, or *Patient-provided*
- Share at check-in: pick the facility, choose which categories (visit notes stay off
  unless you turn them on), pick 1 hour, 4 hours or 1 day, and get a QR code
- See the moment the clinic opens it, end the share early, or download a PDF summary
- Activity log of every share and every time a record was opened, and by whom
- Printable wallet card for emergencies, valid one year, cancellable at any time

**Front desk console** (`/desk`, for a desktop or tablet at check-in)
- Scan the QR with a webcam, upload a photo of it, or paste the link
- The record is decrypted in the browser; the server never sends it in the clear
- Items grouped by category and labelled by source; accept or reject each one
- Download the accepted items as FHIR R4, or as an HL7 v2 ADT^A08 message (preview), or print

Shares use the **SMART Health Links** standard (HL7 SMART Health Cards and Links IG), the
same one behind the CMS *Kill the Clipboard* initiative, so other compliant readers can open them.

## Run it

You need **Node.js 22.13 or newer** (it uses Node's built-in SQLite).

```bash
npm install
npm run demo
```

Then open:

- Patient app: <http://localhost:3000> — sign in as `dana@example.com` / `risingstar-demo`
- Front desk: <http://localhost:3000/desk>

Try it: in the patient app tap **Share at check-in → Create QR code**. On the front desk
page click **Upload a photo of the QR** with a screenshot of it, or **Copy link instead**
in the app and paste it at the desk.

To scan with a real phone on the same Wi-Fi, start it with your computer's address so the
links point there, e.g. `BASE_URL=http://192.168.1.20:3000 npm run demo`, then open that
address on the phone. Phone browsers only allow the camera on `https://` or `localhost`,
so for the camera scanner use a tunnel with HTTPS (e.g. `cloudflared tunnel --url http://localhost:3000`)
and set `BASE_URL` to the tunnel's address.

The demo data is created on first run. Reset it with `npm run seed`.

### Development

```bash
npm run dev        # API on :3000 with reload, web app on :5173 with hot reload
npm test           # 13 API tests (auth, isolation, sharing, encryption, expiry, revoke…)
npm run typecheck
npm run e2e        # full browser walk-through; needs the server running and Playwright
```

After `npm run build`, restart the server so it picks up the new files.

### Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `BASE_URL` | `http://localhost:PORT` | Public address put inside share links |
| `DB_FILE` | `server/data/risingstar.db` | SQLite database file |
| `SEED_DEMO` | `true` | Create the demo family on first start |

## Layout

```
server/   Node + Fastify API, SQLite, SMART Health Link encryption, PDF, tests
web/      React app: patient app (index.html) and front desk console (desk.html)
scripts/  end-to-end browser test
docs/     ARCHITECTURE.md — how it fits together, and what production needs
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design, the data flow, the known
limits of this prototype and the path to a pilot.
