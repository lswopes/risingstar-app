// SQLite storage using Node's built-in node:sqlite module (Node 22.13+).
// One file database; schema is created on first start.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type DB = DatabaseSync;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  given_name TEXT NOT NULL,
  family_name TEXT NOT NULL,
  birth_date TEXT,
  relationship TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  json TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('imported', 'patient')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resources_profile ON resources(profile_id, category);

CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  facility TEXT NOT NULL,
  categories TEXT NOT NULL,
  label TEXT NOT NULL,
  key TEXT NOT NULL,
  jwe TEXT NOT NULL,
  is_card INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  first_opened_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shares_profile ON shares(profile_id);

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
  db.exec(SCHEMA);
  return db;
}

export const nowIso = () => new Date().toISOString();
