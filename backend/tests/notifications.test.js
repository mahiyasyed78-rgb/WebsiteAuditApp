import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';
import {
  analyzeAuditFindings,
  dispatchAuditEvent,
  getOrCreatePreferences,
} from '../src/services/notificationService.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('Email (SMTP / Nodemailer) Notifications Integration', () => {
  const smtpPassword = 'fake-gmail-app-password';

  let db;
  let server;
  let baseUrl;
  let emailCalls = [];
  let emailShouldFail = false;

  const config = {
    port: 0,
    frontendOrigin: 'http://localhost:5173',
    audit: { timeoutMs: 5000, maxBytes: 1024 * 1024, maxRedirects: 5, userAgent: 'TestAgent/1.0' },
    skipcash: {
      mode: 'sandbox',
      environment: 'sandbox',
      baseUrl: 'https://skipcashtest.azurewebsites.net',
      currency: 'QAR',
      extendedAuditPrice: '49.00',
      serviceName: 'Extended Website Audit',
      hasCredentials: false,
      isConfigured: false,
    },
    email: {
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      user: 'sender@example.com',
      password: smtpPassword,
      from: 'sender@example.com',
      isConfigured: true,
    },
  };

  before(async () => {
    db = createDatabase(':memory:');

    const auditDependencies = {
      validateUrl: async (rawUrl) => ({
        url: new URL(rawUrl),
        hostname: new URL(rawUrl).hostname,
        pinnedAddress: '93.184.216.34',
        pinnedFamily: 4,
      }),
      requestHop: async (target) => {
        if (target.url.hostname === 'fail-site.example') {
          throw Object.assign(new Error('Connection refused by target'), {
            code: 'UNREACHABLE',
            statusCode: 502,
          });
        }
        if (target.url.hostname === 'insecure-site.example') {
          return {
            isRedirect: false,
            statusCode: 500,
            url: 'http://insecure-site.example/',
            headers: {},
            body: '<html><head></head><body>no metadata</body></html>',
          };
        }
        return {
          isRedirect: false,
          statusCode: 200,
          url: target.url.toString(),
          headers: {
            'strict-transport-security': 'max-age=31536000',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'self'",
            'x-frame-options': 'DENY',
          },
          body: `
            <html>
              <head>
                <title>Healthy Site</title>
                <meta name="description" content="Healthy description." />
                <link rel="canonical" href="https://healthy.example/" />
                <meta property="og:title" content="Healthy OG" />
                <meta property="og:description" content="Healthy OG Desc" />
              </head>
              <body><h1>Healthy Heading</h1></body>
            </html>
          `,
        };
      },
    };

    const notificationDependencies = {
      email: {
        transporter: {
          sendMail: async (mail) => {
            emailCalls.push(mail);
            if (emailShouldFail) {
              throw new Error('SMTP connection rejected');
            }
            return { messageId: `<msg-${emailCalls.length}@example.com>` };
          },
        },
      },
    };

    const app = createApp({ db, config, auditDependencies, notificationDependencies });
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(() => {
    server.close();
    db.close();
  });

  it('saves email preferences cleanly and sends SMTP test email without leaking credentials', async () => {
    emailCalls = [];

    // Requires email address when enabling notifications
    const missingEmail = await fetch(`${baseUrl}/api/notifications/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emailEnabled: true }),
    });
    assert.equal(missingEmail.status, 400);
    assert.equal((await missingEmail.json()).code, 'EMAIL_REQUIRED');

    const saveRes = await fetch(`${baseUrl}/api/notifications/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        emailAddress: 'owner@example.com',
        emailEnabled: true,
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedData = await saveRes.json();
    assert.equal(savedData.preferences.emailEnabled, true);
    assert.equal(savedData.preferences.emailAddress, 'owner@example.com');
    assert.equal(JSON.stringify(savedData).includes(smtpPassword), false);

    // Confirm Telegram routes are removed (404)
    const tgGone = await fetch(`${baseUrl}/api/notifications/telegram/connect`, { method: 'POST' });
    assert.equal(tgGone.status, 404);

    // Send test email
    const emailTestRes = await fetch(`${baseUrl}/api/notifications/email/test`, { method: 'POST' });
    assert.equal(emailTestRes.status, 200);
    assert.equal((await emailTestRes.json()).sent, true);
    assert.equal(emailCalls.length, 1);
    assert.equal(emailCalls[0].to, 'owner@example.com');
    assert.ok(emailCalls[0].html.includes('Test Email Notification'));
  });

  it('sends formatted HTML emails for audit completion, failure, and critical issues', async () => {
    // 1. Completed audit
    emailCalls = [];
    const okRes = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://healthy.example' }),
    });
    assert.equal(okRes.status, 201);
    const { audit, findings } = await okRes.json();
    assert.equal(findings.seoScore, 100);
    assert.equal(findings.securityScore, 100);
    const completedEmail = emailCalls.find((e) => e.subject.startsWith('Audit Completed:'));
    assert.ok(completedEmail);
    assert.ok(completedEmail.html.includes('100/100'));
    assert.ok(completedEmail.html.includes(`/audits/${audit.id}`));
    assert.ok(completedEmail.html.includes('View Full Report'));

    // 2. Failed audit
    emailCalls = [];
    const failRes = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://fail-site.example' }),
    });
    assert.equal(failRes.status, 502);
    assert.equal(emailCalls.some((e) => e.subject.startsWith('Audit Failed:')), true);

    // 3. Critical issue audit
    emailCalls = [];
    const critRes = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://insecure-site.example' }),
    });
    assert.equal(critRes.status, 201);
    const critData = await critRes.json();
    assert.ok(critData.findings.criticalIssues.length >= 2);
    assert.equal(emailCalls.some((e) => e.subject.startsWith('Critical Issue Alert:')), true);
  });

  it('creates an audit email draft from persisted findings and sends the reviewed content', async () => {
    emailCalls = [];
    const auditRes = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://healthy.example' }),
    });
    const { audit } = await auditRes.json();
    assert.equal(auditRes.status, 201);

    const draftRes = await fetch(`${baseUrl}/api/notifications/email/audit-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auditId: audit.id }),
    });
    assert.equal(draftRes.status, 200);
    const { draft } = await draftRes.json();
    assert.equal(draft.to, 'owner@example.com');
    assert.equal(draft.from, 'sender@example.com');
    assert.equal(draft.websiteName, 'Healthy Site');
    assert.equal(draft.overallScore, 100);
    assert.equal(draft.performanceScore, null);
    assert.match(draft.description, /overall score of 100\/100/);
    assert.ok(draft.reportUrl.endsWith(`/audits/${audit.id}`));

    const editedDescription = 'The audit found missing social metadata. Add the recommended Open Graph details.';
    const sendRes = await fetch(`${baseUrl}/api/notifications/email/audit-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auditId: audit.id,
        to: 'reviewer@example.com',
        subject: 'Reviewed website report',
        description: `${editedDescription} <script>alert(1)</script>`,
      }),
    });
    assert.equal(sendRes.status, 200);
    assert.equal((await sendRes.json()).recipient, 'reviewer@example.com');
    const sent = emailCalls[emailCalls.length - 1];
    assert.equal(sent.to, 'reviewer@example.com');
    assert.equal(sent.subject, 'Reviewed website report');
    assert.ok(sent.html.includes(editedDescription));
    assert.ok(sent.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.equal(sent.html.includes('<script>alert(1)</script>'), false);
    assert.ok(sent.text.includes(editedDescription));
  });

  it('suppresses emails when disabled and does not fail audits on SMTP errors', async () => {
    emailCalls = [];
    await fetch(`${baseUrl}/api/notifications/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emailEnabled: false }),
    });
    const disabledAudit = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://healthy.example' }),
    });
    assert.equal(disabledAudit.status, 201);
    assert.equal(emailCalls.length, 0);

    // Re-enable and simulate SMTP failure
    await fetch(`${baseUrl}/api/notifications/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emailEnabled: true }),
    });
    emailShouldFail = true;

    const testErr = await fetch(`${baseUrl}/api/notifications/email/test`, { method: 'POST' });
    assert.equal(testErr.status, 502);
    assert.equal((await testErr.json()).code, 'EMAIL_SEND_FAILED');

    const auditDespiteFailure = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://healthy.example' }),
    });
    assert.equal(auditDespiteFailure.status, 201);
    emailShouldFail = false;
  });

  it('prevents duplicate email notifications and migrates legacy Telegram columns cleanly', async () => {
    emailCalls = [];
    const audit = db
      .prepare("INSERT INTO audits (original_url, final_url, http_status, audit_status, page_title) VALUES ('https://dup.example', 'https://dup.example/', 200, 'success', 'Dup')")
      .run();
    const auditRow = db.prepare('SELECT * FROM audits WHERE id = ?').get(Number(audit.lastInsertRowid));
    const findings = analyzeAuditFindings(auditRow);

    const mockDeps = {
      email: {
        transporter: {
          sendMail: async (m) => {
            emailCalls.push(m);
            return { messageId: '<dup-1@example.com>' };
          },
        },
      },
    };

    const first = await dispatchAuditEvent(
      db,
      config,
      { userId: 'default', eventType: 'audit_completed', audit: auditRow, findings },
      mockDeps,
    );
    assert.equal(first.results.email.sent, true);

    const second = await dispatchAuditEvent(
      db,
      config,
      { userId: 'default', eventType: 'audit_completed', audit: auditRow, findings },
      mockDeps,
    );
    assert.equal(second.results.email.duplicate, true);
    assert.equal(emailCalls.length, 1);

    // Ensure migration strips legacy telegram columns & telegram log rows while keeping email rows
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-tg-drop-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE notification_preferences (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL UNIQUE,
          email_address TEXT,
          telegram_chat_id TEXT,
          telegram_username TEXT,
          telegram_verified INTEGER NOT NULL DEFAULT 0,
          telegram_connected_at TEXT,
          telegram_verification_code TEXT,
          telegram_verification_expires_at TEXT,
          email_enabled INTEGER NOT NULL DEFAULT 0,
          telegram_enabled INTEGER NOT NULL DEFAULT 0,
          notify_audit_started INTEGER NOT NULL DEFAULT 1,
          notify_audit_completed INTEGER NOT NULL DEFAULT 1,
          notify_audit_failed INTEGER NOT NULL DEFAULT 1,
          notify_critical_issues INTEGER NOT NULL DEFAULT 1,
          notify_poor_performance INTEGER NOT NULL DEFAULT 1,
          notify_report_available INTEGER NOT NULL DEFAULT 1,
          last_email_sent_at TEXT,
          last_telegram_sent_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO notification_preferences (user_id, email_address, email_enabled, telegram_chat_id)
        VALUES ('default', 'kept@example.com', 1, '12345');

        CREATE TABLE notification_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          audit_id INTEGER,
          channel TEXT NOT NULL CHECK (channel IN ('telegram', 'email')),
          event_type TEXT NOT NULL,
          event_key TEXT NOT NULL UNIQUE,
          recipient TEXT,
          status TEXT NOT NULL,
          provider_message_id TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO notification_logs (user_id, channel, event_type, event_key, status)
        VALUES ('default', 'telegram', 'test', 'k-tg', 'sent'), ('default', 'email', 'test', 'k-em', 'sent');
      `);
      legacy.close();

      const migrated = createDatabase(dbPath);
      const pref = getOrCreatePreferences(migrated, 'default');
      assert.equal(pref.email_address, 'kept@example.com');
      assert.equal('telegram_chat_id' in pref, false);
      const logs = migrated.prepare('SELECT channel FROM notification_logs').all();
      assert.equal(logs.length, 1);
      assert.equal(logs[0].channel, 'email');
      migrated.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
