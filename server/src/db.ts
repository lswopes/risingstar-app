// SQLite storage using Node's built-in node:sqlite module (Node 22.13+).
// One file database; schema is created on first start.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type DB = DatabaseSync;

export const SCHEMA_VERSION = 3;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Patients and caregivers
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  identity_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- A person's record. relationship is 'self' (the account holder) or 'child'
-- (a minor whose record the account holder manages).
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  given_name TEXT NOT NULL,
  family_name TEXT NOT NULL,
  birth_date TEXT,
  relationship TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Caregiver access to someone else's record.
--   kind 'request': the caregiver asked; the record's owner must approve (and picks the level).
--   kind 'invite':  the owner invited someone; that person must accept.
-- relationship is what the person is to the caregiver (parent, spouse, child, other).
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('request', 'invite')),
  profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
  caregiver_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  caregiver_email TEXT,
  target_email TEXT,
  relationship TEXT NOT NULL,
  level TEXT CHECK (level IN ('view', 'full')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'declined', 'removed')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_connections_profile ON connections(profile_id, status);

-- Clinics and their front desk staff
CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clinic_users (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clinic_sessions (
  token TEXT PRIMARY KEY,
  clinic_user_id TEXT NOT NULL REFERENCES clinic_users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- Health data (one FHIR R4 resource per row)
CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  json TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('imported', 'patient')),
  origin_clinic_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resources_profile ON resources(profile_id, category);

-- SMART Health Links. exp is NULL for "until I stop sharing".
-- The bundle is built and encrypted fresh on every read, so clinics see updates.
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  clinic_id TEXT REFERENCES clinics(id),
  facility TEXT NOT NULL,
  categories TEXT NOT NULL,
  label TEXT NOT NULL,
  key TEXT NOT NULL,
  is_card INTEGER NOT NULL DEFAULT 0,
  exp INTEGER,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  first_opened_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shares_profile ON shares(profile_id);
CREATE INDEX IF NOT EXISTS idx_shares_clinic ON shares(clinic_id);

-- When each clinic last pulled each patient's record (for "new information" badges).
CREATE TABLE IF NOT EXISTS clinic_patients (
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  seen_at TEXT,
  PRIMARY KEY (clinic_id, profile_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('clinic', 'patient')),
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(profile_id, clinic_id, created_at);

-- Consent and release forms a clinic assigns to a patient.
CREATE TABLE IF NOT EXISTS forms (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('assigned', 'signed')),
  assigned_by TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  answers TEXT,
  signature TEXT,
  signer_role TEXT,
  signed_by_user_id TEXT,
  signed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_forms_profile ON forms(profile_id);

-- Information a clinic sends to a patient. The patient reviews it before it enters the record.
CREATE TABLE IF NOT EXISTS inbound (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  sender_name TEXT NOT NULL,
  json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_inbound_profile ON inbound(profile_id, status);

-- A patient's request to read a provider note. It goes to the front desk of the clinic the
-- note came from, which releases it (the patient can then read it) or declines with a reason.
CREATE TABLE IF NOT EXISTS note_requests (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  requested_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'released', 'declined')),
  reason TEXT,
  created_at TEXT NOT NULL,
  responded_at TEXT,
  responded_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_note_requests_clinic ON note_requests(clinic_id, status);
CREATE INDEX IF NOT EXISTS idx_note_requests_resource ON note_requests(resource_id, created_at);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  share_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_profile ON events(profile_id, at);
`;

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const hasTables = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (hasTables && user_version < SCHEMA_VERSION) {
    // Prototype databases hold demo data only, so an older layout is simply rebuilt.
    db.exec('PRAGMA foreign_keys = OFF');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    for (const t of tables) db.exec(`DROP TABLE IF EXISTS "${t.name}"`);
    console.log('Older prototype database found; rebuilt it with the new layout.');
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return db;
}

export const nowIso = () => new Date().toISOString();
