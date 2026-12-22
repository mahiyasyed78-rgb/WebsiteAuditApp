import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Opens (or creates) a SQLite database using Node's built-in node:sqlite module
 * and ensures all required tables and indexes exist.
 */
export function createDatabase(databasePath) {
  if (databasePath !== ':memory:') {
    const dir = path.dirname(databasePath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(databasePath);

  // Enable WAL mode for better durability on file-backed DBs and enforce foreign keys
  if (databasePath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_url TEXT NOT NULL,
      final_url TEXT,
      http_status INTEGER,
      audit_status TEXT NOT NULL CHECK (audit_status IN ('success', 'failed')),
      error_message TEXT,
      page_title TEXT,
      meta_description TEXT,
      canonical_url TEXT,
      first_h1 TEXT,
      og_title TEXT,
      og_description TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      test_phone TEXT NOT NULL,
      whatsapp_consent INTEGER NOT NULL CHECK (whatsapp_consent IN (0, 1)),
      consent_recorded_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS message_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
      provider_message_id TEXT,
      message_body TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('accepted', 'failed', 'mock_sent')),
      delivery_status TEXT NOT NULL DEFAULT 'not_confirmed',
      mode TEXT NOT NULL CHECK (mode IN ('live', 'mock')),
      request_payload_preview TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
      transaction_id TEXT NOT NULL UNIQUE,
      service_name TEXT NOT NULL,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL,
      customer_name TEXT,
      customer_email TEXT,
      customer_phone TEXT,
      provider_reference TEXT UNIQUE,
      checkout_url TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
      mode TEXT NOT NULL CHECK (mode IN ('sandbox', 'simulated')),
      last_status_id INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payment_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      event_key TEXT NOT NULL UNIQUE,
      provider_reference TEXT,
      status_id INTEGER,
      mapped_status TEXT NOT NULL,
      signature_verified INTEGER NOT NULL CHECK (signature_verified IN (0, 1)),
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_audits_created_at ON audits(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_created_at ON message_attempts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_provider_ref ON payments(provider_reference);
  `);

  return db;
}
