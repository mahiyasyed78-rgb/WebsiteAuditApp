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
      findings_json TEXT,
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
      email TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
      lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT,
      body_html TEXT NOT NULL,
      body_text TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
      provider_message_id TEXT,
      error_details TEXT,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
      uid TEXT,
      transaction_id TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      service_name TEXT NOT NULL,
      subject TEXT,
      description TEXT,
      custom1 TEXT,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL,
      customer_name TEXT,
      customer_email TEXT,
      customer_phone TEXT,
      street TEXT,
      city TEXT,
      state TEXT,
      country TEXT,
      postal_code TEXT,
      provider_reference TEXT UNIQUE,
      visa_id TEXT,
      checkout_url TEXT,
      return_url TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'failed', 'expired', 'refunded')),
      mode TEXT NOT NULL CHECK (mode IN ('sandbox', 'production', 'simulated')),
      environment TEXT NOT NULL DEFAULT 'sandbox',
      last_status_id INTEGER,
      verified_at TEXT,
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

    CREATE TABLE IF NOT EXISTS notification_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL UNIQUE,
      email_address TEXT,
      email_enabled INTEGER NOT NULL DEFAULT 0 CHECK (email_enabled IN (0, 1)),
      notify_audit_started INTEGER NOT NULL DEFAULT 1 CHECK (notify_audit_started IN (0, 1)),
      notify_audit_completed INTEGER NOT NULL DEFAULT 1 CHECK (notify_audit_completed IN (0, 1)),
      notify_audit_failed INTEGER NOT NULL DEFAULT 1 CHECK (notify_audit_failed IN (0, 1)),
      notify_critical_issues INTEGER NOT NULL DEFAULT 1 CHECK (notify_critical_issues IN (0, 1)),
      notify_poor_performance INTEGER NOT NULL DEFAULT 1 CHECK (notify_poor_performance IN (0, 1)),
      notify_report_available INTEGER NOT NULL DEFAULT 1 CHECK (notify_report_available IN (0, 1)),
      last_email_sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
      channel TEXT NOT NULL CHECK (channel IN ('email')),
      event_type TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE,
      recipient TEXT,
      status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
      provider_message_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_audits_created_at ON audits(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_email_history_created_at ON email_history(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_provider_ref ON payments(provider_reference);
    CREATE INDEX IF NOT EXISTS idx_notification_logs_created_at ON notification_logs(created_at DESC);
  `);

  migrateAuditFindings(db);
  migrateLegacyMessagingTables(db, databasePath);
  migratePaymentsTableIfNeeded(db);
  migrateNotificationsTablesIfNeeded(db);

  return db;
}

function migrateAuditFindings(db) {
  const columns = new Set(
    db.prepare('PRAGMA table_info(audits)').all().map((column) => column.name),
  );
  if (!columns.has('findings_json')) {
    db.exec('ALTER TABLE audits ADD COLUMN findings_json TEXT;');
  }
}

function migrateLegacyMessagingTables(db, databasePath) {
  const hasMessageAttempts = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'message_attempts'")
    .get();
  if (hasMessageAttempts) {
    db.exec('DROP TABLE IF EXISTS message_attempts;');
  }

  const leadsInfo = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'leads'")
    .get();
  if (leadsInfo?.sql && !leadsInfo.sql.includes('email TEXT')) {
    const columns = new Set(
      db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name),
    );
    const selectEmail = columns.has('email') ? "COALESCE(email, '')" : "''";
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        CREATE TABLE leads_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO leads_new (id, audit_id, name, email, created_at)
        SELECT id, audit_id, name, ${selectEmail}, created_at FROM leads;
        DROP TABLE leads;
        ALTER TABLE leads_new RENAME TO leads;
        CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  if (hasMessageAttempts) {
    db.exec('VACUUM;');
    if (databasePath !== ':memory:') {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    }
  }
}

/**
 * Removes legacy non-email settings and log entries while preserving email data.
 */
function migrateNotificationsTablesIfNeeded(db) {
  const prefInfo = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notification_preferences'")
    .get();
  const allowedPreferenceColumns = new Set([
    'id',
    'user_id',
    'email_address',
    'email_enabled',
    'notify_audit_started',
    'notify_audit_completed',
    'notify_audit_failed',
    'notify_critical_issues',
    'notify_poor_performance',
    'notify_report_available',
    'last_email_sent_at',
    'created_at',
    'updated_at',
  ]);
  const preferenceColumns = db
    .prepare('PRAGMA table_info(notification_preferences)')
    .all()
    .map((column) => column.name);
  const hasNonEmailPreferences = preferenceColumns.some(
    (column) => !allowedPreferenceColumns.has(column),
  );
  if (prefInfo?.sql && hasNonEmailPreferences) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        DROP INDEX IF EXISTS idx_notification_prefs_tg_code;
        CREATE TABLE notification_preferences_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL UNIQUE,
          email_address TEXT,
          email_enabled INTEGER NOT NULL DEFAULT 0 CHECK (email_enabled IN (0, 1)),
          notify_audit_started INTEGER NOT NULL DEFAULT 1 CHECK (notify_audit_started IN (0, 1)),
          notify_audit_completed INTEGER NOT NULL DEFAULT 1 CHECK (notify_audit_completed IN (0, 1)),
          notify_audit_failed INTEGER NOT NULL DEFAULT 1 CHECK (notify_audit_failed IN (0, 1)),
          notify_critical_issues INTEGER NOT NULL DEFAULT 1 CHECK (notify_critical_issues IN (0, 1)),
          notify_poor_performance INTEGER NOT NULL DEFAULT 1 CHECK (notify_poor_performance IN (0, 1)),
          notify_report_available INTEGER NOT NULL DEFAULT 1 CHECK (notify_report_available IN (0, 1)),
          last_email_sent_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO notification_preferences_new (
          id, user_id, email_address, email_enabled,
          notify_audit_started, notify_audit_completed, notify_audit_failed,
          notify_critical_issues, notify_poor_performance, notify_report_available,
          last_email_sent_at, created_at, updated_at
        )
        SELECT
          id, user_id, email_address, email_enabled,
          notify_audit_started, notify_audit_completed, notify_audit_failed,
          notify_critical_issues, notify_poor_performance, notify_report_available,
          last_email_sent_at, created_at, updated_at
        FROM notification_preferences;

        DROP TABLE notification_preferences;
        ALTER TABLE notification_preferences_new RENAME TO notification_preferences;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const logInfo = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notification_logs'")
    .get();
  if (logInfo?.sql && !logInfo.sql.includes("channel IN ('email')")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        CREATE TABLE notification_logs_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
          channel TEXT NOT NULL CHECK (channel IN ('email')),
          event_type TEXT NOT NULL,
          event_key TEXT NOT NULL UNIQUE,
          recipient TEXT,
          status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
          provider_message_id TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO notification_logs_new (
          id, user_id, audit_id, channel, event_type, event_key,
          recipient, status, provider_message_id, error_message, created_at
        )
        SELECT
          id, user_id, audit_id, channel, event_type, event_key,
          recipient, status, provider_message_id, error_message, created_at
        FROM notification_logs
        WHERE channel = 'email';

        DROP TABLE notification_logs;
        ALTER TABLE notification_logs_new RENAME TO notification_logs;
        CREATE INDEX IF NOT EXISTS idx_notification_logs_created_at ON notification_logs(created_at DESC);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

/**
 * Safely migrates pre-existing payments tables while preserving existing payment columns and rows.
 */
function migratePaymentsTableIfNeeded(db) {
  const tableInfo = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'")
    .get();
  if (!tableInfo?.sql) return;

  const sql = tableInfo.sql;
  const needsRebuild =
    !sql.includes("'cancelled'") ||
    !sql.includes("'production'") ||
    !sql.includes("'refunded'") ||
    !sql.includes("'expired'") ||
    !sql.includes('idempotency_key') ||
    !sql.includes('environment') ||
    !sql.includes('visa_id') ||
    !sql.includes('verified_at');

  const columns = new Set(
    db
      .prepare('PRAGMA table_info(payments)')
      .all()
      .map((col) => col.name),
  );

  if (needsRebuild) {
    const sourceColumn = (name, fallback = 'NULL') => (columns.has(name) ? `"${name}"` : fallback);
    const paymentColumns = [
      ['id', sourceColumn('id')],
      ['audit_id', sourceColumn('audit_id')],
      ['uid', sourceColumn('uid')],
      ['transaction_id', sourceColumn('transaction_id')],
      ['idempotency_key', sourceColumn('idempotency_key')],
      ['service_name', sourceColumn('service_name')],
      ['subject', sourceColumn('subject')],
      ['description', sourceColumn('description')],
      ['custom1', sourceColumn('custom1')],
      ['amount', sourceColumn('amount')],
      ['currency', sourceColumn('currency')],
      ['customer_name', sourceColumn('customer_name')],
      ['customer_email', sourceColumn('customer_email')],
      ['customer_phone', sourceColumn('customer_phone')],
      ['street', sourceColumn('street')],
      ['city', sourceColumn('city')],
      ['state', sourceColumn('state')],
      ['country', sourceColumn('country')],
      ['postal_code', sourceColumn('postal_code')],
      ['provider_reference', sourceColumn('provider_reference')],
      ['visa_id', sourceColumn('visa_id')],
      ['checkout_url', sourceColumn('checkout_url')],
      ['return_url', sourceColumn('return_url')],
      ['status', sourceColumn('status')],
      ['mode', sourceColumn('mode', "'sandbox'")],
      ['environment', sourceColumn('environment', columns.has('mode') ? "COALESCE(mode, 'sandbox')" : "'sandbox'")],
      ['last_status_id', sourceColumn('last_status_id')],
      ['verified_at', sourceColumn('verified_at')],
      ['error_message', sourceColumn('error_message')],
      ['created_at', sourceColumn('created_at', "datetime('now')")],
      ['updated_at', sourceColumn('updated_at', "datetime('now')")],
    ];
    const insertColumns = paymentColumns.map(([name]) => name).join(', ');
    const selectColumns = paymentColumns.map(([, expression]) => expression).join(', ');

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        CREATE TABLE payments_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          audit_id INTEGER REFERENCES audits(id) ON DELETE SET NULL,
          transaction_id TEXT NOT NULL UNIQUE,
          idempotency_key TEXT UNIQUE,
          service_name TEXT NOT NULL,
          amount TEXT NOT NULL,
          currency TEXT NOT NULL,
          uid TEXT,
          customer_name TEXT,
          customer_email TEXT,
          customer_phone TEXT,
          subject TEXT,
          description TEXT,
          custom1 TEXT,
          street TEXT,
          city TEXT,
          state TEXT,
          country TEXT,
          postal_code TEXT,
          provider_reference TEXT UNIQUE,
          visa_id TEXT,
          checkout_url TEXT,
          return_url TEXT,
          status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'failed', 'expired', 'refunded')),
          mode TEXT NOT NULL CHECK (mode IN ('sandbox', 'production', 'simulated')),
          environment TEXT NOT NULL DEFAULT 'sandbox',
          last_status_id INTEGER,
          verified_at TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO payments_new (${insertColumns})
        SELECT ${selectColumns}
        FROM payments;

        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;
        CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_payments_provider_ref ON payments(provider_reference);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Safely append optional metadata columns for older databases not rebuilt above.
  const refreshedColumns = new Set(
    db
      .prepare('PRAGMA table_info(payments)')
      .all()
      .map((col) => col.name),
  );
  const extraColumns = [
    ['uid', 'TEXT'],
    ['subject', 'TEXT'],
    ['description', 'TEXT'],
    ['custom1', 'TEXT'],
    ['street', 'TEXT'],
    ['city', 'TEXT'],
    ['state', 'TEXT'],
    ['country', 'TEXT'],
    ['postal_code', 'TEXT'],
    ['return_url', 'TEXT'],
  ];
  for (const [colName, colType] of extraColumns) {
    if (!refreshedColumns.has(colName)) {
      db.exec(`ALTER TABLE payments ADD COLUMN ${colName} ${colType};`);
    }
  }
}
