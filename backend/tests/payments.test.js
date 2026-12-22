import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';
import { generateWebhookSignature } from '../src/services/skipcashService.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('SkipCash Idempotent Notifications & WhatsApp Consent Guard', () => {
  const webhookKey = 'test-webhook-secret-key-for-ci';
  let db;
  let server;
  let baseUrl;

  before(async () => {
    db = createDatabase(':memory:');
    const config = {
      port: 0,
      frontendOrigin: '*',
      audit: { timeoutMs: 5000, maxBytes: 1024 * 1024, maxRedirects: 5, userAgent: 'TestAgent/1.0' },
      whatsapp: {
        mode: 'live',
        apiVersion: 'v22.0',
        phoneNumberId: '123456789012345',
        accessToken: 'fake-test-token-do-not-use',
        approvedTestRecipient: '97455501234',
        hasCredentials: true,
      },
      skipcash: {
        mode: 'sandbox',
        baseUrl: 'https://skipcashtest.azurewebsites.net',
        keyId: 'test-key-id',
        keySecret: 'test-key-secret',
        webhookKey,
        returnUrl: 'http://localhost:5173/payments',
        currency: 'QAR',
        extendedAuditPrice: '49.00',
        serviceName: 'Extended Website Audit',
        hasCredentials: true,
      },
    };

    const whatsappDependencies = {
      fetch: async () =>
        new Response(
          JSON.stringify({
            messaging_product: 'whatsapp',
            messages: [{ id: 'wamid.TEST_ACCEPTED_001' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    };

    const paymentDependencies = {
      fetch: async () =>
        new Response(
          JSON.stringify({
            isSuccess: true,
            resultObj: {
              id: 'sc-pay-uuid-001',
              payUrl: 'https://skipcashtest.azurewebsites.net/pay/sc-pay-uuid-001',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    };

    const app = createApp({ db, config, whatsappDependencies, paymentDependencies });
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(() => {
    server.close();
    db.close();
  });

  it('rejects invalid webhook signatures and handles repeated Paid notifications idempotently', async () => {
    // 1. Initiate payment order (mocked SkipCash sandbox API)
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Alex Test',
        customerEmail: 'alex.test@example.com',
        customerPhone: '0097455501234',
      }),
    });
    assert.equal(createRes.status, 201);
    const { payment } = await createRes.json();
    assert.equal(payment.status, 'pending');
    assert.equal(payment.mode, 'sandbox');
    assert.equal(payment.provider_reference, 'sc-pay-uuid-001');

    const webhookPayload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 2, // Paid
      TransactionId: payment.transaction_id,
      Custom1: 'extended_audit',
      VisaId: 'VISA-TEST-999',
    };

    // 2. Reject forged/invalid webhook signature
    const badSigRes = await fetch(`${baseUrl}/api/payments/notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'invalid-signature',
      },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(badSigRes.status, 401);

    // 3. First valid webhook transitions Pending -> Paid
    const validSignature = generateWebhookSignature(webhookPayload, webhookKey);
    const firstRes = await fetch(`${baseUrl}/api/payments/notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: validSignature,
      },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(firstRes.status, 200);
    const firstData = await firstRes.json();
    assert.equal(firstData.duplicate, false);
    assert.equal(firstData.applied, true);
    assert.equal(firstData.payment.status, 'paid');

    // 4. Repeat the exact same webhook twice — must NOT duplicate events or side effects
    const secondRes = await fetch(`${baseUrl}/api/payments/notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: validSignature,
      },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(secondRes.status, 200);
    const secondData = await secondRes.json();
    assert.equal(secondData.duplicate, true);
    assert.equal(secondData.applied, false);
    assert.equal(secondData.payment.status, 'paid');

    const thirdRes = await fetch(`${baseUrl}/api/payments/notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: validSignature,
      },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(thirdRes.status, 200);
    const thirdData = await thirdRes.json();
    assert.equal(thirdData.duplicate, true);
    assert.equal(thirdData.event.duplicate_count, 2);

    // Verify only ONE event row exists for that notification
    const detailRes = await fetch(`${baseUrl}/api/payments/${payment.id}`);
    const detailData = await detailRes.json();
    assert.equal(detailData.payment.status, 'paid');
    assert.equal(detailData.events.length, 1);
    assert.equal(detailData.events[0].duplicate_count, 2);

    // 5. Ensure a late Failed webhook never downgrades an already-Paid payment
    const lateFailedPayload = {
      ...webhookPayload,
      StatusId: 4, // Failed
    };
    const lateSig = generateWebhookSignature(lateFailedPayload, webhookKey);
    const lateRes = await fetch(`${baseUrl}/api/payments/notification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: lateSig,
      },
      body: JSON.stringify(lateFailedPayload),
    });
    assert.equal(lateRes.status, 200);
    const lateData = await lateRes.json();
    assert.equal(lateData.applied, false);
    assert.equal(lateData.payment.status, 'paid');
  });

  it('requires explicit WhatsApp consent and records API acceptance separately from delivery', async () => {
    // Reject without consent
    const noConsentRes = await fetch(`${baseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Lead',
        testPhone: '97455501234',
        whatsappConsent: false,
      }),
    });
    assert.equal(noConsentRes.status, 400);
    const noConsentData = await noConsentRes.json();
    assert.equal(noConsentData.code, 'CONSENT_REQUIRED');

    // Accept with explicit consent & approved test number (mocked Graph API call)
    const okRes = await fetch(`${baseUrl}/api/whatsapp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Lead',
        testPhone: '97455501234',
        whatsappConsent: true,
      }),
    });
    assert.equal(okRes.status, 201);
    const okData = await okRes.json();
    assert.equal(okData.attempt.status, 'accepted');
    assert.equal(okData.attempt.delivery_status, 'accepted_by_api_pending_delivery');
    assert.equal(okData.attempt.provider_message_id, 'wamid.TEST_ACCEPTED_001');
  });

  it('sends WhatsApp messages through Twilio Sandbox API when provider is twilio', async () => {
    const twilioDb = createDatabase(':memory:');
    let capturedUrl = '';
    let capturedAuth = '';
    let capturedContentType = '';
    let capturedBody = '';

    const twilioConfig = {
      port: 0,
      frontendOrigin: '*',
      audit: { timeoutMs: 5000, maxBytes: 1024 * 1024, maxRedirects: 5, userAgent: 'TestAgent/1.0' },
      whatsapp: {
        mode: 'live',
        provider: 'twilio',
        apiVersion: 'v22.0',
        twilioAccountSid: 'AC00000000000000000000000000000000',
        twilioAuthToken: 'fake-twilio-token',
        twilioWhatsAppFrom: 'whatsapp:+14155238886',
        approvedTestRecipient: '97455501234',
        hasCredentials: true,
      },
      skipcash: {
        mode: 'simulated',
        baseUrl: 'https://skipcashtest.azurewebsites.net',
        currency: 'QAR',
        extendedAuditPrice: '49.00',
        serviceName: 'Extended Website Audit',
        hasCredentials: false,
      },
    };

    const twilioApp = createApp({
      db: twilioDb,
      config: twilioConfig,
      whatsappDependencies: {
        fetch: async (url, init) => {
          capturedUrl = url;
          capturedAuth = init.headers.Authorization;
          capturedContentType = init.headers['Content-Type'];
          capturedBody = init.body;
          return new Response(
            JSON.stringify({
              sid: 'SM1234567890abcdef1234567890abcdef',
              status: 'queued',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        },
      },
    });

    const { server: twServer, baseUrl: twUrl } = await startTestServer(twilioApp);
    try {
      const res = await fetch(`${twUrl}/api/whatsapp/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Twilio Tester',
          testPhone: '+974 5550 1234',
          whatsappConsent: true,
          messageBody: 'Hello from Twilio test',
        }),
      });
      assert.equal(res.status, 201);
      const data = await res.json();

      assert.equal(
        capturedUrl,
        'https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000000/Messages.json',
      );
      assert.equal(capturedContentType, 'application/x-www-form-urlencoded');
      assert.ok(capturedAuth.startsWith('Basic '));

      const params = new URLSearchParams(capturedBody);
      assert.equal(params.get('From'), 'whatsapp:+14155238886');
      assert.equal(params.get('To'), 'whatsapp:+97455501234');
      assert.equal(params.get('Body'), 'Hello from Twilio test');

      assert.equal(data.provider, 'twilio');
      assert.equal(data.attempt.status, 'accepted');
      assert.equal(data.attempt.delivery_status, 'accepted_by_twilio_pending_delivery');
      assert.equal(data.attempt.provider_message_id, 'SM1234567890abcdef1234567890abcdef');
      // Ensure secrets are never leaked in the stored request preview
      assert.equal(data.attempt.request_payload_preview.includes('fake-twilio-token'), false);
    } finally {
      twServer.close();
      twilioDb.close();
    }
  });
});
