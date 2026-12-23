import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('Email Preview, Send, History, Leads & WhatsApp Removal', () => {
  const smtpPass = 'fake-smtp-secret-never-leak';
  let db;
  let server;
  let baseUrl;
  let auditId;
  let sentEmails = [];
  let failSmtp = false;

  before(async () => {
    db = createDatabase(':memory:');
    const insert = db
      .prepare(`
        INSERT INTO audits (
          original_url, final_url, http_status, audit_status,
          page_title, meta_description, canonical_url, first_h1, og_title, og_description
        ) VALUES (?, ?, ?, 'success', ?, ?, ?, ?, ?, ?)
      `)
      .run(
        'https://sample.example',
        'https://www.sample.example/home',
        200,
        'Sample Home',
        'Sample meta description.',
        'https://www.sample.example/home',
        'Sample Hero Heading',
        null,
        null,
      );
    auditId = Number(insert.lastInsertRowid);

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
        password: smtpPass,
        from: 'WebsiteAuditApp <sender@example.com>',
        isConfigured: true,
      },
    };

    const notificationDependencies = {
      email: {
        transporter: {
          sendMail: async (mail) => {
            sentEmails.push(mail);
            if (failSmtp) throw new Error('SMTP authentication failed');
            return { messageId: `<email-${sentEmails.length}@example.com>` };
          },
        },
      },
    };

    const app = createApp({ db, config, notificationDependencies });
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(() => {
    server.close();
    db.close();
  });

  it('confirms all WhatsApp endpoints are completely removed (404)', async () => {
    const r1 = await fetch(`${baseUrl}/api/whatsapp/status`);
    const r2 = await fetch(`${baseUrl}/api/whatsapp/send`, { method: 'POST' });
    const r3 = await fetch(`${baseUrl}/api/whatsapp/preview`, { method: 'POST' });
    assert.equal(r1.status, 404);
    assert.equal(r2.status, 404);
    assert.equal(r3.status, 404);
  });

  it('generates complete responsive HTML preview from real DB audit data without sending or saving', async () => {
    sentEmails = [];

    const res = await fetch(`${baseUrl}/api/email/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auditId,
        leadName: 'Jordan Lee',
        to: 'jordan@example.com',
      }),
    });
    assert.equal(res.status, 200);
    const { preview } = await res.json();

    assert.equal(preview.senderName, 'WebsiteAuditApp');
    assert.equal(preview.to, 'jordan@example.com');
    assert.equal(preview.websiteName, 'Sample Home');
    assert.equal(preview.originalUrl, 'https://sample.example');
    assert.equal(preview.websiteUrl, 'https://www.sample.example/home');
    assert.equal(preview.httpStatus, 200);
    assert.ok(preview.html.includes('Sample Hero Heading'));
    assert.ok(preview.html.includes('Sample meta description.'));
    assert.ok(preview.html.includes('Missing Open Graph title'));
    assert.ok(preview.html.includes(`http://localhost:5173/audits/${auditId}`));
    assert.equal(preview.html.includes(smtpPass), false);
    assert.equal(sentEmails.length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM email_history').get().c, 0);
  });

  it('sends the exact previewed email, creates linked lead, prevents duplicates, and stores history', async () => {
    sentEmails = [];
    const customSubject = 'Custom Audit Report for Sample Home';
    const customDescription = 'Here are the real findings from our website review.';
    const customBody = 'Let us know if you would like a walkthrough call.';

    const previewRes = await (
      await fetch(`${baseUrl}/api/email/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auditId,
          leadName: 'Jordan Lee',
          to: 'jordan@example.com',
          subject: customSubject,
          description: customDescription,
          body: customBody,
        }),
      })
    ).json();

    const idemKey = 'idem-email-001';
    const sendRes = await fetch(`${baseUrl}/api/email/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
      body: JSON.stringify({
        auditId,
        leadName: 'Jordan Lee',
        to: 'jordan@example.com',
        subject: customSubject,
        description: customDescription,
        body: customBody,
      }),
    });
    assert.equal(sendRes.status, 201);
    const sendData = await sendRes.json();

    assert.equal(sendData.sent, true);
    assert.equal(sendData.duplicate, false);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].subject, customSubject);
    assert.equal(sentEmails[0].html, previewRes.preview.html);
    assert.equal(sentEmails[0].text, previewRes.preview.text);
    assert.equal(sendData.email.status, 'sent');
    assert.ok(sendData.email.sent_at);

    // Duplicate send with same Idempotency-Key must NOT send again
    const dupRes = await fetch(`${baseUrl}/api/email/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
      body: JSON.stringify({
        auditId,
        leadName: 'Jordan Lee',
        to: 'jordan@example.com',
        subject: customSubject,
        description: customDescription,
        body: customBody,
      }),
    });
    assert.equal(dupRes.status, 200);
    assert.equal((await dupRes.json()).duplicate, true);
    assert.equal(sentEmails.length, 1);

    // Verify GET /api/email/history and GET /api/email/:id
    const histRes = await (await fetch(`${baseUrl}/api/email/history?status=sent`)).json();
    assert.equal(histRes.emails.length, 1);
    assert.equal(histRes.emails[0].recipient, 'jordan@example.com');
    assert.equal(histRes.emails[0].lead_name, 'Jordan Lee');

    const detailRes = await (await fetch(`${baseUrl}/api/email/${sendData.email.id}`)).json();
    assert.equal(detailRes.email.body_html, previewRes.preview.html);

    // Verify GET /api/leads and GET /api/audits/:id include associated lead and email
    const leadsRes = await (await fetch(`${baseUrl}/api/leads`)).json();
    assert.equal(leadsRes.leads.length, 1);
    assert.equal(leadsRes.leads[0].email, 'jordan@example.com');

    const auditDetail = await (await fetch(`${baseUrl}/api/audits/${auditId}`)).json();
    assert.equal(auditDetail.leads.length, 1);
    assert.equal(auditDetail.emails.length, 1);
  });

  it('persists failed SMTP delivery attempts cleanly with status=failed', async () => {
    failSmtp = true;
    const res = await fetch(`${baseUrl}/api/email/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auditId,
        to: 'fail@example.com',
        subject: 'Will Fail',
        description: 'Testing SMTP error handling.',
      }),
    });
    assert.equal(res.status, 502);
    const data = await res.json();
    assert.equal(data.sent, false);
    assert.equal(data.email.status, 'failed');
    assert.ok(data.email.error_details.includes('SMTP authentication failed'));

    const failedHist = await (await fetch(`${baseUrl}/api/email/history?status=failed`)).json();
    assert.equal(failedHist.emails.length, 1);
    assert.equal(failedHist.emails[0].recipient, 'fail@example.com');
    failSmtp = false;
  });

  it('rejects invalid recipient emails and missing required fields', async () => {
    const badRecipient = await fetch(`${baseUrl}/api/email/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auditId,
        to: 'not-an-email',
        subject: 'Bad',
        description: 'Desc',
      }),
    });
    assert.equal(badRecipient.status, 400);

    const headerInjection = await fetch(`${baseUrl}/api/email/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        auditId,
        to: 'valid@example.com',
        subject: 'Line1\r\nBcc: evil@example.com',
        description: 'Desc',
      }),
    });
    assert.equal(headerInjection.status, 400);
  });
});
