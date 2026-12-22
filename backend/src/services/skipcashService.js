import crypto from 'node:crypto';

/**
 * Official SkipCash create-payment signature field order per SkipCash Integration Manual:
 * Uid, KeyId, Amount, FirstName, LastName, Phone, Email, Street, City, State, Country, PostalCode, TransactionId, Custom1
 */
const CREATE_PAYMENT_SIGNATURE_ORDER = [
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
];

/**
 * Official SkipCash webhook signature field order per SkipCash Integration Manual:
 * PaymentId, Amount, StatusId, TransactionId, Custom1, VisaId
 */
const WEBHOOK_SIGNATURE_ORDER = [
  'PaymentId',
  'Amount',
  'StatusId',
  'TransactionId',
  'Custom1',
  'VisaId',
];

/**
 * Official SkipCash numeric StatusId reference mapped to WebsiteAuditApp states:
 * 0 = New, 1 = Pending, 2 = Paid, 3 = Canceled, 4 = Failed, 5 = Rejected,
 * 6 = Refunded, 7 = Pending Refund, 8 = Refund Failed
 */
export function mapSkipCashStatusId(statusId) {
  const numeric = Number(statusId);
  if (numeric === 2) return 'paid';
  if ([0, 1, 7].includes(numeric)) return 'pending';
  if ([3, 4, 5, 6, 8].includes(numeric)) return 'failed';
  return 'pending';
}

function getFieldValue(obj, key) {
  if (!obj) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  const lowerKey = key.charAt(0).toLowerCase() + key.slice(1);
  if (Object.prototype.hasOwnProperty.call(obj, lowerKey)) return obj[lowerKey];
  return undefined;
}

/**
 * Builds the canonical comma-separated "Key=Value,..." string and computes Base64 HMAC-SHA256.
 */
export function computeSkipCashSignature(payload, fieldOrder, secret) {
  const pairs = [];
  for (const field of fieldOrder) {
    const val = getFieldValue(payload, field);
    if (val !== undefined && val !== null && String(val) !== '') {
      pairs.push(`${field}=${String(val)}`);
    }
  }
  const combined = pairs.join(',');
  return crypto.createHmac('sha256', secret).update(combined, 'utf8').digest('base64');
}

export function generateCreatePaymentSignature(payload, keySecret) {
  return computeSkipCashSignature(payload, CREATE_PAYMENT_SIGNATURE_ORDER, keySecret);
}

export function generateWebhookSignature(payload, webhookKey) {
  return computeSkipCashSignature(payload, WEBHOOK_SIGNATURE_ORDER, webhookKey);
}

/**
 * Verifies an incoming SkipCash webhook Authorization header using constant-time comparison.
 */
export function verifyWebhookSignature(payload, providedHeader, webhookKey) {
  if (!webhookKey || !providedHeader) return false;
  const expected = generateWebhookSignature(payload, webhookKey);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(String(providedHeader).trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Creates a fixed-price Extended Audit payment order.
 * - Uses official SkipCash sandbox endpoint POST /api/v1/payments when credentials exist.
 * - Falls back to clearly labelled Simulated Payment Mode when sandbox credentials are absent.
 * - NEVER collects card details.
 * - Initial status is ALWAYS "pending".
 */
export async function createExtendedAuditPayment(db, input, skipcashConfig, dependencies = {}) {
  const fetchImpl = dependencies.fetch || globalThis.fetch;
  const uid = crypto.randomUUID();
  const transactionId = `AUDIT-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const amount = skipcashConfig.extendedAuditPrice;
  const currency = skipcashConfig.currency;
  const serviceName = skipcashConfig.serviceName;

  const nameParts = String(input.customerName || 'Test Customer').trim().split(/\s+/);
  const firstName = nameParts[0] || 'Test';
  const lastName = nameParts.slice(1).join(' ') || 'User';
  const email = String(input.customerEmail || 'test@example.com').trim();
  const phone = String(input.customerPhone || '0097455500000').trim();
  const custom1 = input.auditId ? `audit_id:${input.auditId}` : 'extended_audit';

  const requestPayload = {
    Uid: uid,
    KeyId: skipcashConfig.keyId || '<SKIPCASH_KEY_ID>',
    Amount: amount,
    FirstName: firstName,
    LastName: lastName,
    Phone: phone,
    Email: email,
    TransactionId: transactionId,
    Custom1: custom1,
  };

  // --- SIMULATED PAYMENT MODE (No organizer sandbox credentials configured) ---
  if (skipcashConfig.mode !== 'sandbox') {
    const simulatedReference = `SIM-PAY-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const stmt = db.prepare(`
      INSERT INTO payments (
        audit_id, transaction_id, service_name, amount, currency,
        customer_name, customer_email, customer_phone,
        provider_reference, checkout_url, status, mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending', 'simulated')
    `);
    const result = stmt.run(
      input.auditId || null,
      transactionId,
      serviceName,
      amount,
      currency,
      `${firstName} ${lastName}`.trim(),
      email,
      phone,
      simulatedReference,
    );
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(result.lastInsertRowid));
    return {
      payment,
      mode: 'simulated',
      apiRequestStructure: {
        method: 'POST',
        endpoint: `${skipcashConfig.baseUrl}/api/v1/payments`,
        headers: {
          'Content-Type': 'application/json',
          Authorization: '<HMAC_SHA256_BASE64_SIGNATURE>',
        },
        signatureFieldOrder: CREATE_PAYMENT_SIGNATURE_ORDER,
        body: requestPayload,
      },
      note: 'Simulated Payment Mode is active because SkipCash sandbox credentials are not configured. No real payment or card data is processed.',
    };
  }

  // --- OFFICIAL SKIPCASH SANDBOX MODE ---
  const endpoint = `${skipcashConfig.baseUrl}/api/v1/payments`;
  const signature = generateCreatePaymentSignature(requestPayload, skipcashConfig.keySecret);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  let response;
  let data = {};
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: signature,
      },
      body: JSON.stringify(requestPayload),
      signal: controller.signal,
    });
    data = await response.json().catch(() => ({}));
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok || data?.isSuccess === false) {
    const errMsg = data?.errorMessage || data?.returnCode || `SkipCash sandbox returned HTTP ${response.status}.`;
    const stmt = db.prepare(`
      INSERT INTO payments (
        audit_id, transaction_id, service_name, amount, currency,
        customer_name, customer_email, customer_phone,
        provider_reference, checkout_url, status, mode, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'failed', 'sandbox', ?)
    `);
    const result = stmt.run(
      input.auditId || null,
      transactionId,
      serviceName,
      amount,
      currency,
      `${firstName} ${lastName}`.trim(),
      email,
      phone,
      errMsg,
    );
    const failedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(result.lastInsertRowid));
    const err = new Error(errMsg);
    err.code = 'SKIPCASH_API_ERROR';
    err.statusCode = 502;
    err.payment = failedPayment;
    throw err;
  }

  const resultObj = data?.resultObj || {};
  const providerReference = resultObj.id || resultObj.paymentId || null;
  const checkoutUrl = resultObj.payUrl || null;

  const stmt = db.prepare(`
    INSERT INTO payments (
      audit_id, transaction_id, service_name, amount, currency,
      customer_name, customer_email, customer_phone,
      provider_reference, checkout_url, status, mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'sandbox')
  `);
  const insertResult = stmt.run(
    input.auditId || null,
    transactionId,
    serviceName,
    amount,
    currency,
    `${firstName} ${lastName}`.trim(),
    email,
    phone,
    providerReference,
    checkoutUrl,
  );

  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(insertResult.lastInsertRowid));
  return {
    payment,
    mode: 'sandbox',
    note: 'Payment initiated with SkipCash sandbox. Status stays Pending until a verified webhook notification confirms Paid or Failed.',
  };
}

/**
 * Handles an incoming payment notification (webhook) safely and idempotently.
 * - Verifies HMAC-SHA256 webhook signature when in sandbox mode (or when webhook key is configured).
 * - Uses payment_events.event_key UNIQUE constraint so repeated notifications NEVER duplicate effects.
 * - Never downgrades a confirmed 'paid' payment back to 'pending' or 'failed' via stale/duplicate retries.
 */
export function processPaymentNotification(db, payload, authorizationHeader, skipcashConfig, options = {}) {
  const isSimulatedTrigger = Boolean(options.isSimulatedTrigger);
  const paymentId = getFieldValue(payload, 'PaymentId');
  const amount = getFieldValue(payload, 'Amount');
  const statusId = getFieldValue(payload, 'StatusId');
  const transactionId = getFieldValue(payload, 'TransactionId');
  const custom1 = getFieldValue(payload, 'Custom1');
  const visaId = getFieldValue(payload, 'VisaId');

  if (statusId === undefined || statusId === null || (!paymentId && !transactionId)) {
    const err = new Error('Notification payload must include StatusId and either PaymentId or TransactionId.');
    err.code = 'INVALID_NOTIFICATION';
    err.statusCode = 400;
    throw err;
  }

  // Locate payment record by provider_reference (PaymentId) or transaction_id
  let payment = null;
  if (paymentId) {
    payment = db.prepare('SELECT * FROM payments WHERE provider_reference = ?').get(String(paymentId));
  }
  if (!payment && transactionId) {
    payment = db.prepare('SELECT * FROM payments WHERE transaction_id = ?').get(String(transactionId));
  }

  if (!payment) {
    const err = new Error('Referenced payment order was not found.');
    err.code = 'PAYMENT_NOT_FOUND';
    err.statusCode = 404;
    throw err;
  }

  // Verify authenticity signature
  let signatureVerified = false;
  if (payment.mode === 'sandbox' || (skipcashConfig.webhookKey && !isSimulatedTrigger)) {
    if (!skipcashConfig.webhookKey) {
      const err = new Error('Webhook verification key (SKIPCASH_WEBHOOK_KEY) is not configured on the server.');
      err.code = 'WEBHOOK_KEY_MISSING';
      err.statusCode = 500;
      throw err;
    }
    signatureVerified = verifyWebhookSignature(payload, authorizationHeader, skipcashConfig.webhookKey);
    if (!signatureVerified) {
      const err = new Error('Invalid webhook Authorization signature. Notification rejected.');
      err.code = 'INVALID_SIGNATURE';
      err.statusCode = 401;
      throw err;
    }
  } else if (isSimulatedTrigger && payment.mode === 'simulated') {
    // Clearly scoped to simulated payments only (never allowed on sandbox payments!)
    signatureVerified = true;
  } else {
    const err = new Error('Cannot accept unverified webhook notification for this payment.');
    err.code = 'UNAUTHORIZED_NOTIFICATION';
    err.statusCode = 401;
    throw err;
  }

  // Verify amount matches stored order amount when provided
  if (amount !== undefined && amount !== null && String(amount) !== '') {
    const expectedNum = Number.parseFloat(payment.amount);
    const receivedNum = Number.parseFloat(String(amount));
    if (!Number.isFinite(receivedNum) || Math.abs(expectedNum - receivedNum) > 0.001) {
      const err = new Error('Notification amount does not match the recorded payment order amount.');
      err.code = 'AMOUNT_MISMATCH';
      err.statusCode = 400;
      throw err;
    }
  }

  const mappedStatus = mapSkipCashStatusId(statusId);
  const eventKey = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        paymentId: payment.provider_reference || paymentId || '',
        transactionId: payment.transaction_id || transactionId || '',
        statusId: Number(statusId),
        amount: amount !== undefined ? String(amount) : payment.amount,
        custom1: custom1 ? String(custom1) : '',
        visaId: visaId ? String(visaId) : '',
      }),
    )
    .digest('hex');

  // Check idempotency key inside a transaction
  const existingEvent = db.prepare('SELECT * FROM payment_events WHERE event_key = ?').get(eventKey);
  if (existingEvent) {
    db.prepare('UPDATE payment_events SET duplicate_count = duplicate_count + 1 WHERE id = ?').run(existingEvent.id);
    const refreshedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
    const refreshedEvent = db.prepare('SELECT * FROM payment_events WHERE id = ?').get(existingEvent.id);
    return {
      duplicate: true,
      applied: false,
      message: 'Duplicate payment notification acknowledged safely without repeating state changes.',
      payment: refreshedPayment,
      event: refreshedEvent,
    };
  }

  // Insert unique event record
  db.prepare(`
    INSERT INTO payment_events (
      payment_id, event_key, provider_reference, status_id, mapped_status, signature_verified
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    payment.id,
    eventKey,
    paymentId ? String(paymentId) : payment.provider_reference,
    Number(statusId),
    mappedStatus,
    signatureVerified ? 1 : 0,
  );

  // Prevent downgrading an already-paid payment due to delayed/out-of-order notifications
  let applied = false;
  let nextStatus = payment.status;
  if (payment.status === 'paid' && mappedStatus !== 'paid') {
    applied = false;
    nextStatus = 'paid';
  } else if (payment.status !== mappedStatus || payment.last_status_id !== Number(statusId)) {
    db.prepare(`
      UPDATE payments
      SET status = ?, last_status_id = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(mappedStatus, Number(statusId), payment.id);
    applied = true;
    nextStatus = mappedStatus;
  }

  const updatedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
  const eventRecord = db.prepare('SELECT * FROM payment_events WHERE event_key = ?').get(eventKey);

  return {
    duplicate: false,
    applied,
    message: applied
      ? `Payment status updated to "${nextStatus}".`
      : `Notification logged; payment remained "${nextStatus}".`,
    payment: updatedPayment,
    event: eventRecord,
  };
}
