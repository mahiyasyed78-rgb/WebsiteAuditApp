import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';
import {
  buildSignaturePayload,
  CREATE_PAYMENT_SIGNATURE_ORDER,
  createExtendedAuditPayment,
  generateCreatePaymentSignature,
  generateWebhookSignature,
  mapSkipCashStatusId,
} from '../src/services/skipcashService.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function validCustomer(firstName, email, extra = {}) {
  return {
    firstName,
    lastName: 'Customer',
    email,
    phone: '+97455501234',
    ...extra,
  };
}

describe('Official SkipCash Payment Gateway', () => {
  const keyId = '4b3d3a6e-210e-4e50-9bb1-23c52af18601';
  const secretKey = 'test-secret-key';
  const clientId = 'test-client-id';
  const webhookKey = 'test-webhook-secret-key-for-ci';
  const adminToken = 'test-payment-admin-token-long-enough-for-ci';

  let db;
  let server;
  let baseUrl;
  let payCounter = 0;
  let lastCreateHeaders = null;
  let lastCreateBody = null;
  let nextCreateResponse = null;
  let lastVerifyRequest = null;
  let nextVerifyResponse = null;

  before(async () => {
    db = createDatabase(':memory:');
    const config = {
      port: 0,
      frontendOrigin: '*',
      paymentAdminToken: adminToken,
      audit: { timeoutMs: 5000, maxBytes: 1024 * 1024, maxRedirects: 5, userAgent: 'TestAgent/1.0' },
      skipcash: {
        mode: 'sandbox',
        environment: 'sandbox',
        baseUrl: 'https://skipcashtest.azurewebsites.net',
        sandboxUrl: 'https://skipcashtest.azurewebsites.net',
        productionUrl: 'https://api.skipcash.app',
        keyId,
        keySecret: secretKey,
        secretKey,
        clientId,
        webhookKey,
        webhookUrl: 'https://merchant.example.com/api/payments/webhook',
        returnUrl: 'http://localhost:5173/payments/status',
        currency: 'QAR',
        extendedAuditPrice: '49.00',
        serviceName: 'Extended Website Audit',
        hasCredentials: true,
        isConfigured: true,
        hasClientId: true,
        hasWebhookKey: true,
      },
    };

    const paymentDependencies = {
      fetch: async (url, init = {}) => {
        if (init.method === 'POST' && url.endsWith('/api/v1/payments')) {
          payCounter += 1;
          lastCreateHeaders = init.headers || {};
          lastCreateBody = JSON.parse(init.body || '{}');

          if (nextCreateResponse) {
            const custom = nextCreateResponse;
            nextCreateResponse = null;
            return new Response(JSON.stringify(custom.body), {
              status: custom.status,
              headers: { 'Content-Type': 'application/json' },
            });
          }

          const id = `sc-pay-uuid-${String(payCounter).padStart(3, '0')}`;
          return new Response(
            JSON.stringify({
              isSuccess: true,
              resultObj: {
                id,
                payUrl: `https://skipcashtest.azurewebsites.net/pay/${id}`,
                statusId: 0,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (init.method === 'GET' && url.includes('/api/v1/payments/')) {
          lastVerifyRequest = { url, headers: init.headers || {} };
          const payload =
            typeof nextVerifyResponse === 'function' ? nextVerifyResponse(url) : nextVerifyResponse;
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response(JSON.stringify({ isSuccess: false, errorMessage: 'Unexpected mock call' }), {
          status: 500,
        });
      },
    };

    const app = createApp({ db, config, paymentDependencies });
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(() => {
    server.close();
    db.close();
  });

  it('reports payment readiness without exposing provider credentials', async () => {
    const response = await fetch(`${baseUrl}/api/payments/config`);
    const data = await response.json();
    const serialized = JSON.stringify(data);

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(data.isConfigured, true);
    assert.equal(data.adminAccessConfigured, true);
    assert.deepEqual(data.configurationErrors, []);
    assert.equal(serialized.includes(keyId), false);
    assert.equal(serialized.includes(secretKey), false);
    assert.equal(serialized.includes(clientId), false);
    assert.equal(serialized.includes(webhookKey), false);

    const healthResponse = await fetch(`${baseUrl}/api/health`);
    const health = await healthResponse.json();
    assert.equal(health.skipcashConfigured, true);
    assert.deepEqual(health.skipcashConfigurationErrors, []);
    assert.equal(healthResponse.headers.get('cache-control'), 'no-store');
    assert.equal(JSON.stringify(health).includes(secretKey), false);
    assert.equal(JSON.stringify(health).includes(webhookKey), false);
  });

  it('protects administrative payment records and exposes only non-PII public status data', async () => {
    const createResponse = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Private', 'private.customer@example.com')),
    });
    const created = await createResponse.json();
    assert.equal(createResponse.status, 201);
    assert.equal(JSON.stringify(created).includes('private.customer@example.com'), false);
    assert.equal('customer_name' in created.payment, false);

    const listWithoutToken = await fetch(`${baseUrl}/api/payments`);
    assert.equal(listWithoutToken.status, 401);
    assert.equal((await listWithoutToken.json()).code, 'PAYMENTS_ADMIN_UNAUTHORIZED');

    const listWithWrongToken = await fetch(`${baseUrl}/api/payments`, {
      headers: { Authorization: 'Bearer invalid-admin-token' },
    });
    assert.equal(listWithWrongToken.status, 401);

    const detailWithoutToken = await fetch(`${baseUrl}/api/payments/${created.payment.id}`);
    assert.equal(detailWithoutToken.status, 401);

    const verifyWithoutToken = await fetch(
      `${baseUrl}/api/payments/${created.payment.id}/verify`,
      { method: 'POST' },
    );
    assert.equal(verifyWithoutToken.status, 401);

    const listWithToken = await fetch(`${baseUrl}/api/payments`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listWithToken.status, 200);
    const listed = await listWithToken.json();
    assert.equal(listed.payments[0].customer_email, 'private.customer@example.com');

    const detailWithToken = await fetch(`${baseUrl}/api/payments/${created.payment.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(detailWithToken.status, 200);
    assert.equal((await detailWithToken.json()).payment.customer_email, 'private.customer@example.com');

    const publicStatus = await fetch(
      `${baseUrl}/api/payments/ref/${encodeURIComponent(created.payment.transaction_id)}`,
    );
    assert.equal(publicStatus.status, 200);
    const publicData = await publicStatus.json();
    assert.equal(publicData.payment.status, 'pending');
    assert.equal('customer_name' in publicData.payment, false);
    assert.equal('customer_email' in publicData.payment, false);
    assert.equal('customer_phone' in publicData.payment, false);
    assert.equal('visa_id' in publicData.payment, false);
    assert.equal('error_message' in publicData.payment, false);
    assert.equal(JSON.stringify(publicData).includes('private.customer@example.com'), false);
  });

  it('Scenario 1: Payment creation with official PascalCase fields, UUID Uid, exact HMAC-SHA256 order, and payUrl', async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...validCustomer('John', 'john.doe@example.com'),
        lastName: 'Doe',
        street: 'Legacy Street',
        city: 'Legacy City',
        state: 'QA',
        country: 'qa',
        postalCode: '00000',
        subject: 'Extended Audit Invoice',
        description: 'Full extended audit package',
        custom2: 'source_web',
        custom10: 'tier_pro',
      }),
    });
    assert.equal(createRes.status, 201);
    const data = await createRes.json();

    assert.equal(data.status, 'pending');
    assert.equal(data.environment, 'sandbox');
    assert.equal(data.amount, '49.00');
    assert.equal(data.currency, 'QAR');
    assert.ok(data.payUrl.startsWith('https://skipcashtest.azurewebsites.net/pay/'));
    assert.equal(data.paymentId, data.payment.provider_reference);
    assert.equal(data.transactionId, data.payment.transaction_id);

    // Ensure secrets are NEVER returned to frontend
    const rawJson = JSON.stringify(data);
    assert.equal(rawJson.includes(secretKey), false);
    assert.equal(rawJson.includes(webhookKey), false);
    assert.equal(rawJson.includes(clientId), false);
    assert.equal(rawJson.includes(keyId), false);

    // Verify exact documented body fields and HMAC-SHA256 Authorization signature
    assert.match(lastCreateBody.Uid, /^[0-9a-f-]{36}$/i);
    assert.match(lastCreateBody.KeyId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
    assert.equal(lastCreateBody.KeyId, keyId);
    assert.equal('ClientId' in lastCreateBody, false);
    assert.equal(JSON.stringify(lastCreateBody).includes(secretKey), false);
    assert.equal(lastCreateBody.Amount, '49.00');
    assert.equal(lastCreateBody.FirstName, 'John');
    assert.equal(lastCreateBody.LastName, 'Doe');
    assert.equal(lastCreateBody.Phone, '+97455501234');
    assert.equal(lastCreateBody.Email, 'john.doe@example.com');
    for (const field of ['Street', 'City', 'State', 'Country', 'PostalCode']) {
      assert.equal(field in lastCreateBody, false);
    }
    assert.equal(lastCreateBody.Subject, 'Extended Audit Invoice');
    assert.equal(lastCreateBody.Description, 'Full extended audit package');
    assert.equal(lastCreateBody.Custom2, 'source_web');
    assert.equal(lastCreateBody.Custom10, 'tier_pro');
    assert.equal(lastCreateBody.ReturnUrl, 'http://localhost:5173/payments/status');
    assert.equal(lastCreateBody.WebhookUrl, 'https://merchant.example.com/api/payments/webhook');
    assert.equal('Custom3' in lastCreateBody, false); // Empty optional fields strictly omitted

    assert.equal(
      buildSignaturePayload(lastCreateBody, CREATE_PAYMENT_SIGNATURE_ORDER),
      `Uid=${lastCreateBody.Uid},KeyId=${keyId},Amount=49.00,FirstName=John,LastName=Doe,Phone=+97455501234,Email=john.doe@example.com,TransactionId=${lastCreateBody.TransactionId},Custom1=${lastCreateBody.Custom1}`,
    );
    const expectedSig = generateCreatePaymentSignature(lastCreateBody, secretKey);
    assert.equal(lastCreateHeaders.Authorization, expectedSig);

    // Verify the full documented canonical order; address fields are omitted when not sent.
    assert.deepEqual(CREATE_PAYMENT_SIGNATURE_ORDER, [
      'Uid',
      'KeyId',
      'Amount',
      'FirstName',
      'LastName',
      'Phone',
      'Email',
      'Street',
      'City',
      'State',
      'Country',
      'PostalCode',
      'TransactionId',
      'Custom1',
    ]);
    const signingPayload = {
      Uid: 'u1',
      KeyId: 'k1',
      Amount: '49.00',
      FirstName: 'John',
      LastName: 'Doe',
      Phone: '+97455501234',
      Email: 'a@b.com',
      Street: '1 Test St',
      City: 'Doha',
      State: 'QA',
      Country: 'QA',
      PostalCode: '00000',
      TransactionId: 'T1',
      Custom1: 'audit_id:1',
      Custom2: 'not-signed',
      Subject: 'not-signed',
      Description: 'not-signed',
      ReturnUrl: 'https://example.com/return',
      WebhookUrl: 'https://example.com/webhook',
    };
    const sigStr =
      'Uid=u1,KeyId=k1,Amount=49.00,FirstName=John,LastName=Doe,Phone=+97455501234,Email=a@b.com,Street=1 Test St,City=Doha,State=QA,Country=QA,PostalCode=00000,TransactionId=T1,Custom1=audit_id:1';
    assert.equal(buildSignaturePayload(signingPayload, CREATE_PAYMENT_SIGNATURE_ORDER), sigStr);
    assert.equal(
      generateCreatePaymentSignature(signingPayload, secretKey),
      crypto.createHmac('sha256', secretKey).update(sigStr, 'utf8').digest('base64'),
    );

    // Preserve legacy columns while leaving them empty for new transactions.
    const saved = db.prepare('SELECT * FROM payments WHERE id = ?').get(data.payment.id);
    assert.equal(saved.uid, lastCreateBody.Uid);
    assert.equal(saved.street, null);
    assert.equal(saved.city, null);
    assert.equal(saved.state, null);
    assert.equal(saved.country, null);
    assert.equal(saved.postal_code, null);
  });

  it('never marks a payment paid from the creation response alone', async () => {
    nextCreateResponse = {
      status: 200,
      body: {
        isSuccess: true,
        resultObj: {
          id: 'sc-created-but-not-verified',
          payUrl: 'https://skipcashtest.azurewebsites.net/pay/unverified',
          statusId: 2,
        },
      },
    };
    const response = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Create Status', 'create-status@example.com')),
    });
    assert.equal(response.status, 201);
    const data = await response.json();
    assert.equal(data.payment.status, 'pending');
    assert.equal(
      db.prepare('SELECT status FROM payments WHERE id = ?').get(data.payment.id).status,
      'pending',
    );
  });

  it('Scenario 2: Successful payment via signed StatusId=2 webhook and verified status persistence', async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Alex', 'alex.paid@example.com', { lastName: 'Paid' })),
    });
    const { payment } = await createRes.json();

    const webhookPayload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 2, // Paid
      TransactionId: payment.transaction_id,
      Custom1: 'extended_audit',
      VisaId: 'VISA-PAID-001',
    };

    const res = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(webhookPayload, webhookKey),
      },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.applied, true);
    assert.equal(data.payment.status, 'paid');
    assert.equal(data.payment.last_status_id, 2);
    assert.equal(
      db.prepare('SELECT visa_id FROM payments WHERE id = ?').get(payment.id).visa_id,
      'VISA-PAID-001',
    );
    assert.ok(data.payment.verified_at);
  });

  it('Scenario 3: Failed payment (StatusId=4 & 5) and never downgrades previously Paid order', async () => {
    const failCreate = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Fail', 'fail@example.com')),
    });
    const { payment: failOrder } = await failCreate.json();

    const failPayload = {
      PaymentId: failOrder.provider_reference,
      Amount: failOrder.amount,
      StatusId: 4, // Failed
      TransactionId: failOrder.transaction_id,
      Custom1: 'extended_audit',
    };
    const failRes = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(failPayload, webhookKey),
      },
      body: JSON.stringify(failPayload),
    });
    assert.equal(failRes.status, 200);
    assert.equal((await failRes.json()).payment.status, 'failed');

    // StatusId=5 (Rejected) maps to failed
    assert.equal(mapSkipCashStatusId(5), 'failed');
    assert.equal(mapSkipCashStatusId(6), 'refunded');

    // Ensure a late Failed webhook never downgrades an already-Paid order
    const paidCreate = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('NoDowngrade', 'nodowngrade@example.com')),
    });
    const { payment: paidOrder } = await paidCreate.json();
    const p2 = {
      PaymentId: paidOrder.provider_reference,
      Amount: paidOrder.amount,
      StatusId: 2,
      TransactionId: paidOrder.transaction_id,
    };
    await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: generateWebhookSignature(p2, webhookKey) },
      body: JSON.stringify(p2),
    });

    const lateFail = { ...p2, StatusId: 4 };
    const lateRes = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(lateFail, webhookKey),
      },
      body: JSON.stringify(lateFail),
    });
    assert.equal(lateRes.status, 200);
    const lateData = await lateRes.json();
    assert.equal(lateData.applied, false);
    assert.equal(lateData.payment.status, 'paid');
  });

  it('Scenario 4: Canceled payment (StatusId=3 -> cancelled)', async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Cancel', 'cancel@example.com')),
    });
    const { payment } = await createRes.json();

    const cancelPayload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 3, // Canceled
      TransactionId: payment.transaction_id,
    };
    const res = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(cancelPayload, webhookKey),
      },
      body: JSON.stringify(cancelPayload),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.payment.status, 'cancelled');
    assert.equal(data.statusLabel, 'Canceled');
  });

  it('rejects a signed webhook when PaymentId and TransactionId resolve to different orders', async () => {
    const first = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('First', 'first@example.com')),
      })
    ).json();
    const second = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('Second', 'second@example.com')),
      })
    ).json();

    const payload = {
      PaymentId: first.payment.provider_reference,
      Amount: first.payment.amount,
      StatusId: 2,
      TransactionId: second.payment.transaction_id,
    };
    const response = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(payload, webhookKey),
      },
      body: JSON.stringify(payload),
    });

    it('uses a signed TransactionId when SkipCash sends an unknown retry PaymentId', async () => {
      const { payment } = await (
        await fetch(`${baseUrl}/api/payments/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(validCustomer('Retry Callback', 'retry-callback@example.com')),
        })
      ).json();
      const payload = {
        PaymentId: 'provider-generated-retry-payment',
        Amount: payment.amount,
        StatusId: 4,
        TransactionId: payment.transaction_id,
      };
      const response = await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: generateWebhookSignature(payload, webhookKey),
        },
        body: JSON.stringify(payload),
      });

      assert.equal(response.status, 200);
      assert.equal((await response.json()).payment.status, 'failed');
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM payments WHERE transaction_id = ?').get(payment.transaction_id).count, 1);
    });

    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'PAYMENT_REFERENCE_MISMATCH');
    assert.equal(
      db.prepare('SELECT status FROM payments WHERE id = ?').get(first.payment.id).status,
      'pending',
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM payment_events WHERE payment_id = ?').get(first.payment.id).count,
      0,
    );
  });

  it('stores SkipCash StatusId=6 as a distinct refunded payment state', async () => {
    const { payment } = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('Refund', 'refund@example.com')),
      })
    ).json();
    const paidPayload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 2,
      TransactionId: payment.transaction_id,
    };
    const paidResponse = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(paidPayload, webhookKey),
      },
      body: JSON.stringify(paidPayload),
    });
    assert.equal((await paidResponse.json()).payment.status, 'paid');

    const payload = { ...paidPayload, StatusId: 6 };
    const response = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(payload, webhookKey),
      },
      body: JSON.stringify(payload),
    });

    assert.equal(response.status, 200);
    assert.equal((await response.json()).payment.status, 'refunded');
    assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(payment.id).status, 'refunded');

    const latePaid = { ...paidPayload, StatusId: 2 };
    const latePaidResponse = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(latePaid, webhookKey),
      },
      body: JSON.stringify(latePaid),
    });
    assert.equal((await latePaidResponse.json()).payment.status, 'refunded');
  });

  it('Scenario 5: Pending payment including StatusId=0, 1, and 12 (Customer started payment process)', async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Pending', 'pending@example.com')),
    });
    const { payment } = await createRes.json();
    assert.equal(payment.status, 'pending');

    // StatusId = 12 (Customer started payment process)
    const startedPayload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 12,
      TransactionId: payment.transaction_id,
    };
    const s12Res = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(startedPayload, webhookKey),
      },
      body: JSON.stringify(startedPayload),
    });
    assert.equal(s12Res.status, 200);
    const s12Data = await s12Res.json();
    assert.equal(s12Data.payment.status, 'pending');
    assert.equal(s12Data.payment.last_status_id, 12);
    assert.equal(s12Data.statusLabel, 'Customer started payment process');

    // StatusId = 1 (Pending)
    const p1 = { ...startedPayload, StatusId: 1 };
    const s1Res = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: generateWebhookSignature(p1, webhookKey) },
      body: JSON.stringify(p1),
    });
    assert.equal(s1Res.status, 200);
    assert.equal((await s1Res.json()).payment.status, 'pending');
  });

  it('Scenario 6: Invalid Authorization signature rejected by SkipCash API is handled securely', async () => {
    nextCreateResponse = {
      status: 401,
      body: { isSuccess: false, errorMessage: 'Invalid signature' },
    };

    const res = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('BadSig', 'badsig@example.com')),
    });
    assert.equal(res.status, 502);
    const data = await res.json();
    assert.equal(data.code, 'SKIPCASH_AUTH_ERROR');
    assert.equal(data.payment.status, 'failed');
    assert.equal(JSON.stringify(data).includes(secretKey), false);
  });

  it('Scenario 7: Invalid webhook signatures rejected (missing, forged, tampered payload, unknown payment)', async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('WebhookGuard', 'guard@example.com')),
    });
    const { payment } = await createRes.json();

    const basePayload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 2,
      TransactionId: payment.transaction_id,
    };

    // Missing Authorization header
    const noSig = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    assert.equal(noSig.status, 401);

    // Forged signature
    const badSig = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'forged-signature' },
      body: JSON.stringify(basePayload),
    });
    assert.equal(badSig.status, 401);

    // Valid signature computed for StatusId=1, replayed with tampered StatusId=2
    const sigForPending = generateWebhookSignature({ ...basePayload, StatusId: 1 }, webhookKey);
    const tamperedStatus = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: sigForPending },
      body: JSON.stringify(basePayload),
    });
    assert.equal(tamperedStatus.status, 401);

    // Unknown payment returns 404
    const unknown = { PaymentId: 'missing-id', Amount: '49.00', StatusId: 2, TransactionId: 'AUDIT-MISSING' };
    const unknownRes = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(unknown, webhookKey),
      },
      body: JSON.stringify(unknown),
    });
    assert.equal(unknownRes.status, 404);
  });

  it('Scenario 8: Duplicate webhook events are handled idempotently', async () => {
    const createRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('DupHook', 'duphook@example.com')),
    });
    const { payment } = await createRes.json();

    const payload = {
      PaymentId: payment.provider_reference,
      Amount: payment.amount,
      StatusId: 2,
      TransactionId: payment.transaction_id,
    };
    const sig = generateWebhookSignature(payload, webhookKey);

    const w1 = await (
      await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: sig },
        body: JSON.stringify(payload),
      })
    ).json();
    assert.equal(w1.duplicate, false);
    assert.equal(w1.applied, true);

    const w2 = await (
      await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: sig },
        body: JSON.stringify(payload),
      })
    ).json();
    assert.equal(w2.duplicate, true);
    assert.equal(w2.applied, false);

    const w3 = await (
      await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: sig },
        body: JSON.stringify(payload),
      })
    ).json();
    assert.equal(w3.duplicate, true);
    assert.equal(w3.event.duplicate_count, 2);

    const detail = await (
      await fetch(`${baseUrl}/api/payments/${payment.id}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json();
    assert.equal(detail.events.length, 1);
  });

  it('Scenario 9: Pending orders suppress repeated creates until verified failed', async () => {
    const attempt1 = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-multi-1' },
        body: JSON.stringify(validCustomer('Multi', 'multi@example.com')),
      })
    ).json();

    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: attempt1.payment.provider_reference,
        statusId: 1,
        amount: attempt1.payment.amount,
        currency: attempt1.payment.currency,
        transactionId: attempt1.payment.transaction_id,
      },
    };
    const pendingRetry = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-multi-2' },
      body: JSON.stringify(validCustomer('Multi', 'multi@example.com')),
    });
    assert.equal(pendingRetry.status, 409);
    assert.equal((await pendingRetry.json()).code, 'PAYMENT_PENDING');

    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: attempt1.payment.provider_reference,
        statusId: 4,
        amount: attempt1.payment.amount,
        currency: attempt1.payment.currency,
        transactionId: attempt1.payment.transaction_id,
      },
    };
    const attempt2Response = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-multi-2' },
      body: JSON.stringify(validCustomer('Multi', 'multi@example.com')),
    });
    assert.equal(attempt2Response.status, 201);
    const attempt2 = await attempt2Response.json();
    assert.notEqual(attempt1.transactionId, attempt2.transactionId);
    assert.notEqual(attempt1.paymentId, attempt2.paymentId);

    // Repeating same Idempotency-Key returns existing order (200) without calling SkipCash again
    const before = payCounter;
    const dupRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-multi-1' },
      body: JSON.stringify(validCustomer('Multi', 'multi@example.com')),
    });
    assert.equal(dupRes.status, 200);
    const dupData = await dupRes.json();
    assert.equal(dupData.duplicate, true);
    assert.equal(dupData.payment.id, attempt1.payment.id);
    assert.equal(payCounter, before);

    const customerConflict = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-multi-1' },
      body: JSON.stringify(validCustomer('Different', 'different@example.com')),
    });
    assert.equal(customerConflict.status, 409);
    assert.equal((await customerConflict.json()).code, 'IDEMPOTENCY_CONFLICT');

    // Conflicting reuse of Idempotency-Key fails with 409
    const audit = db
      .prepare("INSERT INTO audits (original_url, audit_status) VALUES ('https://example.com', 'success')")
      .run();
    const conflictRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-multi-1' },
      body: JSON.stringify({
        auditId: Number(audit.lastInsertRowid),
        firstName: 'Multi',
        lastName: 'Customer',
        email: 'multi@example.com',
        phone: '+97455501234',
      }),
    });
    assert.equal(conflictRes.status, 409);
  });

  it('suppresses concurrent duplicate payment requests with different idempotency keys', async () => {
    const before = payCounter;
    const requests = ['idem-concurrent-1', 'idem-concurrent-2'].map((key) =>
      fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(validCustomer('Concurrent', 'concurrent@example.com')),
      }),
    );
    const responses = await Promise.all(requests);

    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.equal(payCounter, before + 1);
    const paymentCount = db
      .prepare('SELECT COUNT(*) AS count FROM payments WHERE customer_email = ?')
      .get('concurrent@example.com').count;
    assert.equal(paymentCount, 1);
  });

  it('Scenario 10: Incorrect payment amounts rejected across create, webhook, and verification', async () => {
    // Negative amount
    const negRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Amt', 'amt@example.com', { amount: '-5.00' })),
    });
    assert.equal(negRes.status, 400);
    assert.equal((await negRes.json()).code, 'INVALID_AMOUNT');

    // Tampered lower price
    const tamperedRes = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Amt', 'amt@example.com', { amount: '1.00' })),
    });
    assert.equal(tamperedRes.status, 400);
    assert.equal((await tamperedRes.json()).code, 'AMOUNT_TAMPERED');

    // Webhook amount mismatch
    const { payment } = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('Amt', 'amt@example.com')),
      })
    ).json();
    const badWebhook = {
      PaymentId: payment.provider_reference,
      Amount: '10.00',
      StatusId: 2,
      TransactionId: payment.transaction_id,
    };
    const badHookRes = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: generateWebhookSignature(badWebhook, webhookKey),
      },
      body: JSON.stringify(badWebhook),
    });
    assert.equal(badHookRes.status, 400);
    assert.equal((await badHookRes.json()).code, 'AMOUNT_MISMATCH');

    // Verification amount mismatch
    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: payment.provider_reference,
        statusId: 2,
        amount: '12.00',
        currency: 'QAR',
        transactionId: payment.transaction_id,
      },
    };
    const badVerifyRes = await fetch(`${baseUrl}/api/payments/${payment.id}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badVerifyRes.status, 400);
    assert.equal((await badVerifyRes.json()).code, 'AMOUNT_MISMATCH');

    // Verification currency mismatch
    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: payment.provider_reference,
        statusId: 2,
        amount: payment.amount,
        currency: 'USD',
        transactionId: payment.transaction_id,
      },
    };
    const badCurrRes = await fetch(`${baseUrl}/api/payments/${payment.id}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badCurrRes.status, 400);
    assert.equal((await badCurrRes.json()).code, 'CURRENCY_MISMATCH');
  });

  it('Scenario 11: Backend payment status verification confirms Paid via GET /api/v1/payments/{id}', async () => {
    const { payment } = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('Verify', 'verify@example.com')),
      })
    ).json();
    assert.equal(payment.status, 'pending');

    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: payment.provider_reference,
        statusId: 2,
        amount: payment.amount,
        currency: 'QAR',
        transactionId: payment.transaction_id,
        visaId: 'VISA-VERIFIED-777',
      },
    };

    const verifyRes = await fetch(`${baseUrl}/api/payments/${payment.transaction_id}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.verified, true);
    assert.equal(verifyData.statusChanged, true);
    assert.equal(verifyData.payment.status, 'paid');
    assert.equal(verifyData.payment.visa_id, 'VISA-VERIFIED-777');
    assert.equal(
      lastVerifyRequest.url,
      `https://skipcashtest.azurewebsites.net/api/v1/payments/${payment.provider_reference}`,
    );
    assert.equal(lastVerifyRequest.headers.Authorization, clientId);
  });

  it('keeps customer status verification public while excluding customer PII', async () => {
    const { payment } = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('Public Status', 'public.status@example.com')),
      })
    ).json();
    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: payment.provider_reference,
        statusId: 2,
        amount: payment.amount,
        currency: payment.currency,
        transactionId: payment.transaction_id,
      },
    };

    const response = await fetch(
      `${baseUrl}/api/payments/status/${encodeURIComponent(payment.transaction_id)}/verify`,
      { method: 'POST' },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.payment.status, 'paid');
    assert.equal('customer_name' in body.payment, false);
    assert.equal('customer_email' in body.payment, false);
    assert.equal(JSON.stringify(body).includes('public.status@example.com'), false);
  });

  it('allows a new order only after verified gateway expiry and updates the existing record', async () => {
    const { payment } = await (
      await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('Expired', 'expired@example.com')),
      })
    ).json();

    nextVerifyResponse = {
      isSuccess: true,
      resultObj: {
        id: payment.provider_reference,
        statusId: 3,
        status: 'expired',
        amount: payment.amount,
        currency: payment.currency,
        transactionId: payment.transaction_id,
      },
    };
    const verifyResponse = await fetch(
      `${baseUrl}/api/payments/status/${encodeURIComponent(payment.transaction_id)}/verify`,
      { method: 'POST' },
    );
    assert.equal(verifyResponse.status, 200);
    assert.equal((await verifyResponse.json()).payment.status, 'expired');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM payments WHERE id = ?').get(payment.id).count, 1);

    const retry = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validCustomer('Expired', 'expired@example.com')),
    });
    assert.equal(retry.status, 201);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM payments WHERE customer_email = ?').get('expired@example.com').count,
      2,
    );
  });

  it('accepts john doe across camelCase, snake_case, PascalCase, and customerName while rejecting empty/whitespace names', async () => {
    const formats = [
      { firstName: 'john', lastName: 'doe', email: 'john-camel@example.com', phone: '+97455501234' },
      { first_name: '  john  ', last_name: '  doe  ', customer_email: 'john-snake@example.com', customer_phone: '+97455501234' },
      { FirstName: 'john', LastName: 'doe', Email: 'john-pascal@example.com', Phone: '+97455501234' },
      { customerName: 'john doe', email: 'john-name@example.com', phone: '+97455501234' },
      { customer_name: 'john doe', email: 'john-snake-name@example.com', phone: '+97455501234' },
    ];

    for (const payload of formats) {
      const res = await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(lastCreateBody.FirstName, 'john');
      assert.equal(lastCreateBody.LastName, 'doe');
      assert.equal(lastCreateHeaders.Authorization, generateCreatePaymentSignature(lastCreateBody, secretKey));
      const saved = db.prepare('SELECT customer_name FROM payments WHERE id = ?').get(data.payment.id);
      assert.equal(saved.customer_name, 'john doe');
      assert.ok(data.payUrl);
    }

    const invalidCases = [
      { firstName: '   ', lastName: '   ', email: 'john@example.com', phone: '+97455501234' },
      { firstName: '', lastName: 'doe', email: 'john@example.com', phone: '+97455501234' },
      { email: 'john@example.com', phone: '+97455501234' },
    ];

    for (const payload of invalidCases) {
      const res = await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.equal(data.code, 'VALIDATION_ERROR');
      assert.equal(data.error, 'First name is required.');
    }

    const badEmail = await fetch(`${baseUrl}/api/payments/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName: 'john', lastName: 'doe', email: 'not-an-email', phone: '+97455501234' }),
    });
    assert.equal(badEmail.status, 400);
  });

  it('requires shopper contact fields and rejects invalid inputs before contacting the gateway', async () => {
    const before = payCounter;
    const invalidInputs = [
      { lastName: 'MissingFirst', email: 'missing-first@example.com', phone: '+97455501234' },
      { firstName: 'MissingPhone', lastName: 'Customer', email: 'missing-phone@example.com' },
      { firstName: 'MissingLast', email: 'missing-last@example.com', phone: '+97455501234' },
      { firstName: 'MissingEmail', lastName: 'Customer', phone: '+97455501234' },
      { ...validCustomer('LongPhone', 'long-phone@example.com'), phone: '+974123456789012' },
    ];

    for (const input of invalidInputs) {
      const response = await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, 'VALIDATION_ERROR');
    }

    assert.equal(payCounter, before);
  });

  it('refuses mock payment fallback when SkipCash credentials are missing (503 SKIPCASH_NOT_CONFIGURED)', async () => {
    const unconfDb = createDatabase(':memory:');
    const unconfApp = createApp({
      db: unconfDb,
      config: {
        port: 0,
        frontendOrigin: '*',
        audit: { timeoutMs: 5000, maxBytes: 1024 * 1024, maxRedirects: 5, userAgent: 'TestAgent/1.0' },
        skipcash: {
          mode: 'sandbox',
          environment: 'sandbox',
          baseUrl: 'https://skipcashtest.azurewebsites.net',
          sandboxUrl: 'https://skipcashtest.azurewebsites.net',
          productionUrl: 'https://api.skipcash.app',
          keyId: '',
          secretKey: '',
          keySecret: '',
          clientId: '',
          webhookKey: '',
          currency: 'QAR',
          extendedAuditPrice: '49.00',
          serviceName: 'Extended Website Audit',
          hasCredentials: false,
          isConfigured: false,
        },
      },
    });

    const { server: uServer, baseUrl: uUrl } = await startTestServer(unconfApp);
    try {
      const configRes = await fetch(`${uUrl}/api/payments/config`);
      const configData = await configRes.json();
      assert.equal(configData.isConfigured, false);
      assert.equal(configData.adminAccessConfigured, false);
      assert.ok(configData.configurationErrors.includes('SKIPCASH_KEY_ID is required.'));
      assert.ok(configData.configurationErrors.includes('SKIPCASH_CLIENT_ID is required for payment verification.'));

      const res = await fetch(`${uUrl}/api/payments/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validCustomer('NoCreds', 'nocreds@example.com')),
      });
      assert.equal(res.status, 503);
      const data = await res.json();
      assert.equal(data.code, 'SKIPCASH_NOT_CONFIGURED');
      assert.equal(unconfDb.prepare('SELECT COUNT(*) AS c FROM payments').get().c, 0);

      const adminListRes = await fetch(`${uUrl}/api/payments`);
      assert.equal(adminListRes.status, 503);
      assert.equal((await adminListRes.json()).code, 'PAYMENTS_ADMIN_NOT_CONFIGURED');
    } finally {
      uServer.close();
      unconfDb.close();
    }
  });

  it('rejects invalid credentials or webhook configuration before contacting SkipCash', async () => {
    const invalidConfigs = [
      {
        code: 'SKIPCASH_KEY_ID_INVALID',
        config: {
          keyId: 'not-a-guid',
          secretKey,
          clientId,
          webhookKey,
          baseUrl: 'https://skipcashtest.azurewebsites.net',
          webhookUrl: 'https://merchant.example.com/api/payments/webhook',
        },
      },
      {
        code: 'SKIPCASH_CLIENT_ID_MISSING',
        config: {
          keyId,
          secretKey,
          webhookKey,
          baseUrl: 'https://skipcashtest.azurewebsites.net',
          webhookUrl: 'https://merchant.example.com/api/payments/webhook',
        },
      },
      {
        code: 'SKIPCASH_WEBHOOK_KEY_MISSING',
        config: {
          keyId,
          secretKey,
          clientId,
          baseUrl: 'https://skipcashtest.azurewebsites.net',
          webhookUrl: 'https://merchant.example.com/api/payments/webhook',
        },
      },
      {
        code: 'SKIPCASH_WEBHOOK_URL_INVALID',
        config: {
          keyId,
          secretKey,
          clientId,
          webhookKey,
          baseUrl: 'https://skipcashtest.azurewebsites.net',
          webhookUrl: 'https://merchant.example.com/api/webhooks/skipcash',
        },
      },
    ];
    let fetchCalls = 0;

    for (const { code, config } of invalidConfigs) {
      await assert.rejects(
        createExtendedAuditPayment(
          db,
          validCustomer('Test', 'test@example.com'),
          config,
          { fetch: async () => { fetchCalls += 1; } },
        ),
        (error) => error.code === code && error.statusCode === 503,
      );
    }

    assert.equal(fetchCalls, 0);
  });

  it('migrates legacy SQLite payments table cleanly with billing columns and preserves rows', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-db-migrate-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    let migrated = null;
    try {
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE leads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          audit_id INTEGER,
          name TEXT NOT NULL,
          test_phone TEXT,
          whatsapp_consent INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO leads (name, test_phone, whatsapp_consent) VALUES ('Legacy Lead', '97455501234', 1);
        CREATE TABLE message_attempts (
          id INTEGER PRIMARY KEY,
          lead_id INTEGER NOT NULL REFERENCES leads(id)
        );
        CREATE TABLE payments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          audit_id INTEGER,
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
          status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
          mode TEXT NOT NULL CHECK (mode IN ('sandbox', 'simulated')),
          last_status_id INTEGER,
          verified_at TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO payments (
          uid, transaction_id, idempotency_key, service_name, subject, description, custom1,
          amount, currency, customer_name, customer_email, customer_phone,
          street, city, state, country, postal_code, provider_reference, checkout_url, return_url,
          status, mode, last_status_id, verified_at, error_message
        ) VALUES (
          'legacy-uid', 'AUDIT-LEGACY-1', 'legacy-idem', 'Extended Website Audit',
          'Legacy subject', 'Legacy description', 'legacy custom', '49.00', 'QAR',
          'Legacy Customer', 'legacy@example.com', '+97455501234',
          'Legacy Street', 'Doha', 'Doha', 'QA', '00000', 'SIM-LEGACY-1',
          'https://checkout.example/legacy', 'http://localhost/return',
          'paid', 'simulated', 2, '2025-01-02 03:04:05', 'legacy error'
        );
        CREATE TABLE payment_events (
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
        INSERT INTO payment_events (
          payment_id, event_key, provider_reference, status_id, mapped_status, signature_verified
        )
        SELECT id, 'legacy-payment-event', provider_reference, 2, 'paid', 1
        FROM payments WHERE transaction_id = 'AUDIT-LEGACY-1';
      `);
      legacyDb.close();

      migrated = createDatabase(dbPath);
      const preserved = migrated.prepare("SELECT * FROM payments WHERE transaction_id = 'AUDIT-LEGACY-1'").get();
      assert.equal(preserved.status, 'paid');
      assert.equal(preserved.amount, '49.00');
      assert.equal(preserved.uid, 'legacy-uid');
      assert.equal(preserved.idempotency_key, 'legacy-idem');
      assert.equal(preserved.subject, 'Legacy subject');
      assert.equal(preserved.description, 'Legacy description');
      assert.equal(preserved.custom1, 'legacy custom');
      assert.equal(preserved.customer_email, 'legacy@example.com');
      assert.equal(preserved.street, 'Legacy Street');
      assert.equal(preserved.city, 'Doha');
      assert.equal(preserved.country, 'QA');
      assert.equal(preserved.checkout_url, 'https://checkout.example/legacy');
      assert.equal(preserved.return_url, 'http://localhost/return');
      assert.equal(preserved.verified_at, '2025-01-02 03:04:05');
      assert.equal(
        migrated.prepare("SELECT event_key FROM payment_events WHERE event_key = 'legacy-payment-event'").get().event_key,
        'legacy-payment-event',
      );
      assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);

      const remainingMessageTable = migrated
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'message_attempts'")
        .all();
      assert.equal(remainingMessageTable.length, 0);

      const leadCols = migrated.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
      assert.equal(leadCols.includes('email'), true);
      assert.equal(leadCols.includes('test_phone'), false);
      assert.equal(leadCols.includes('whatsapp_consent'), false);
      const preservedLead = migrated.prepare("SELECT name, email FROM leads WHERE name = 'Legacy Lead'").get();
      assert.equal(preservedLead.name, 'Legacy Lead');

      migrated.prepare(`
        INSERT INTO payments (
          uid, transaction_id, idempotency_key, service_name, amount, currency,
          street, city, country, provider_reference, status, mode, environment
        ) VALUES ('u-1', 'AUDIT-CANCEL-NEW', 'idem-mig-1', 'Extended Website Audit', '49.00', 'QAR', 'Main St', 'Doha', 'QA', 'SC-NEW-1', 'cancelled', 'sandbox', 'sandbox')
      `).run();

      migrated.prepare(`
        INSERT INTO payments (
          transaction_id, service_name, amount, currency, status, mode, environment, last_status_id
        ) VALUES ('AUDIT-REFUNDED', 'Extended Website Audit', '49.00', 'QAR', 'refunded', 'sandbox', 'sandbox', 6)
      `).run();
      assert.equal(
        migrated.prepare("SELECT status FROM payments WHERE transaction_id = 'AUDIT-REFUNDED'").get().status,
        'refunded',
      );
      const inserted = migrated.prepare("SELECT * FROM payments WHERE transaction_id = 'AUDIT-CANCEL-NEW'").get();
      assert.equal(inserted.status, 'cancelled');
      assert.equal(inserted.city, 'Doha');
      migrated.prepare(`
        INSERT INTO payments (
          transaction_id, service_name, amount, currency, status, mode, environment
        ) VALUES ('AUDIT-EXPIRED', 'Extended Website Audit', '49.00', 'QAR', 'expired', 'sandbox', 'sandbox')
      `).run();
      assert.equal(
        migrated.prepare("SELECT status FROM payments WHERE transaction_id = 'AUDIT-EXPIRED'").get().status,
        'expired',
      );
    } finally {
      if (migrated) migrated.close();
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

});
