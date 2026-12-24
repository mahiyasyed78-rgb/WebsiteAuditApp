import crypto from 'node:crypto';

/**
 * Official SkipCash create-payment signature field order:
 * https://dev.skipcash.app/doc/authentication/
 * Uid, KeyId, Amount, FirstName, LastName, Phone, Email, Street, City, State,
 * Country, PostalCode, TransactionId, Custom1
 */
export const CREATE_PAYMENT_SIGNATURE_ORDER = [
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
 * Official SkipCash webhook signature field order:
 * https://dev.skipcash.app/doc/web-hooks/
 * PaymentId, Amount, StatusId, TransactionId, Custom1, VisaId
 */
export const WEBHOOK_SIGNATURE_ORDER = [
  'PaymentId',
  'Amount',
  'StatusId',
  'TransactionId',
  'Custom1',
  'VisaId',
];

/**
 * Official SkipCash documented StatusId values:
 * 0 = New, 1 = Pending, 2 = Paid, 3 = Canceled, 4 = Failed, 5 = Rejected,
 * 6 = Refunded, 7 = Pending refund, 8 = Refund failed, 12 = Customer started payment process
 */
export const SKIPCASH_STATUS_LABELS = Object.freeze({
  0: 'New',
  1: 'Pending',
  2: 'Paid',
  3: 'Canceled',
  4: 'Failed',
  5: 'Rejected',
  6: 'Refunded',
  7: 'Pending refund',
  8: 'Refund failed',
  12: 'Customer started payment process',
});

const SKIPCASH_TEXT_STATUS_LABELS = Object.freeze({
  expired: 'Expired',
});

const KNOWN_STATUS_IDS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 12]);
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;
const GUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const OPTIONAL_NON_SIGNATURE_FIELDS = [
  'ExpiryDate',
  'Subject',
  'Description',
  'Custom2',
  'Custom3',
  'Custom4',
  'Custom5',
  'Custom6',
  'Custom7',
  'Custom8',
  'Custom9',
  'Custom10',
  'ReturnUrl',
  'WebhookUrl',
];

function logPayment(level, event, details = {}) {
  const entry = {
    scope: 'skipcash',
    event,
    timestamp: new Date().toISOString(),
    ...details,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function isConfiguredSkipCash(skipcashConfig) {
  return getSkipCashConfigurationIssues(skipcashConfig).length === 0;
}

export function getSkipCashConfigurationIssues(skipcashConfig) {
  const keyId = String(skipcashConfig?.keyId || '').trim();
  const secretKey = String(skipcashConfig?.secretKey || skipcashConfig?.keySecret || '').trim();
  const clientId = normalizeOptionalString(skipcashConfig?.clientId);
  const webhookKey = normalizeOptionalString(skipcashConfig?.webhookKey);
  const baseUrl = String(skipcashConfig?.baseUrl || '').trim();
  const webhookUrl = normalizeOptionalString(skipcashConfig?.webhookUrl);
  const returnUrl = normalizeOptionalString(skipcashConfig?.returnUrl);
  const issues = [];

  if (skipcashConfig?.environmentValid === false) {
    issues.push({
      code: 'SKIPCASH_ENVIRONMENT_INVALID',
      message: 'SKIPCASH_ENVIRONMENT must be either sandbox or production.',
    });
  }
  if (!keyId) {
    issues.push({ code: 'SKIPCASH_KEY_ID_MISSING', message: 'SKIPCASH_KEY_ID is required.' });
  } else if (!GUID_PATTERN.test(keyId)) {
    issues.push({
      code: 'SKIPCASH_KEY_ID_INVALID',
      message: 'SKIPCASH_KEY_ID must be the GUID issued for the selected SkipCash environment.',
    });
  }
  if (!secretKey) {
    issues.push({ code: 'SKIPCASH_SECRET_KEY_MISSING', message: 'SKIPCASH_SECRET_KEY is required.' });
  }
  if (!clientId) {
    issues.push({
      code: 'SKIPCASH_CLIENT_ID_MISSING',
      message: 'SKIPCASH_CLIENT_ID is required for payment verification.',
    });
  }
  if (!webhookKey) {
    issues.push({
      code: 'SKIPCASH_WEBHOOK_KEY_MISSING',
      message: 'SKIPCASH_WEBHOOK_KEY is required for webhook verification.',
    });
  }
  if (!isAbsoluteHttpsUrl(baseUrl)) {
    issues.push({
      code: 'SKIPCASH_API_URL_INVALID',
      message: 'The configured SkipCash API URL must be a valid absolute HTTPS URL.',
    });
  }
  if (returnUrl && !isAbsoluteHttpUrl(returnUrl)) {
    issues.push({
      code: 'SKIPCASH_RETURN_URL_INVALID',
      message: 'SKIPCASH_RETURN_URL must be a valid absolute HTTP(S) URL.',
    });
  }
  if (webhookUrl && !isSkipCashWebhookUrl(webhookUrl)) {
    issues.push({
      code: 'SKIPCASH_WEBHOOK_URL_INVALID',
      message: 'SKIPCASH_WEBHOOK_URL must target /api/payments/webhook or /api/payments/notification.',
    });
  }

  return issues;
}

function isAbsoluteHttpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.host) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isAbsoluteHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.host) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isSkipCashWebhookUrl(value) {
  if (!isAbsoluteHttpUrl(value)) return false;
  const pathname = new URL(value).pathname.replace(/\/+$/, '');
  return pathname === '/api/payments/webhook' || pathname === '/api/payments/notification';
}

/**
 * Official SkipCash numeric StatusId reference mapped to WebsiteAuditApp states.
 */
export function mapSkipCashStatusId(statusId) {
  const numeric = Number(statusId);
  if (numeric === 2) return 'paid';
  if (numeric === 3) return 'cancelled';
  if (numeric === 6) return 'refunded';
  if ([0, 1, 7, 12].includes(numeric)) return 'pending';
  if ([4, 5, 8].includes(numeric)) return 'failed';
  return 'pending';
}

function preserveFinalPaymentStatus(currentStatus, incomingStatus) {
  if (currentStatus === 'refunded') return 'refunded';
  if (currentStatus === 'paid' && !['paid', 'refunded'].includes(incomingStatus)) return 'paid';
  if (['failed', 'cancelled', 'expired'].includes(currentStatus) && incomingStatus === 'pending') {
    return currentStatus;
  }
  return incomingStatus;
}

function getFieldValue(obj, key) {
  if (!obj) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  const lowerKey = key.charAt(0).toLowerCase() + key.slice(1);
  if (Object.prototype.hasOwnProperty.call(obj, lowerKey)) return obj[lowerKey];
  return undefined;
}

function normalizeOptionalString(value) {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  return trimmed === '' ? undefined : trimmed;
}

function findMatchingPendingPayments(db, input) {
  const identityClauses = [];
  const params = [];
  if (input.auditId) {
    identityClauses.push('audit_id = ?');
    params.push(input.auditId);
  }
  const email = normalizeOptionalString(input.email || input.customerEmail);
  if (email) {
    identityClauses.push('LOWER(customer_email) = LOWER(?)');
    params.push(email);
  }
  if (identityClauses.length === 0) return [];

  return db.prepare(`
    SELECT * FROM payments
    WHERE status = 'pending'
      AND mode IN ('sandbox', 'production')
      AND (${identityClauses.join(' OR ')})
    ORDER BY datetime(created_at) DESC, id DESC
  `).all(...params);
}

function createPendingPaymentError(payment, code = 'PAYMENT_PENDING') {
  const err = new Error(
    code === 'PAYMENT_STATUS_UNVERIFIED'
      ? 'An existing payment is still pending and could not be verified. Do not start another payment until its status is confirmed.'
      : 'An existing payment is still pending. Complete or verify that payment before starting another one.',
  );
  err.code = code;
  err.statusCode = 409;
  err.payment = serializePaymentStatusForClient(payment);
  return err;
}

async function verifyMatchingPendingPayments(db, input, skipcashConfig, dependencies) {
  const pendingPayments = findMatchingPendingPayments(db, input);
  for (const pendingPayment of pendingPayments) {
    if (!pendingPayment.provider_reference) {
      throw createPendingPaymentError(pendingPayment);
    }

    try {
      await verifyPaymentWithSkipCash(
        db,
        pendingPayment.transaction_id,
        skipcashConfig,
        dependencies,
      );
    } catch (verificationError) {
      logPayment('warn', 'pending_payment_status_unverified', {
        paymentId: pendingPayment.id,
        errorCode: verificationError.code || 'SKIPCASH_VERIFY_ERROR',
      });
      const currentPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(pendingPayment.id);
      throw createPendingPaymentError(currentPayment, 'PAYMENT_STATUS_UNVERIFIED');
    }

    const verifiedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(pendingPayment.id);
    if (!['failed', 'cancelled', 'expired'].includes(verifiedPayment.status)) {
      throw createPendingPaymentError(verifiedPayment);
    }
  }
}

function reservePaymentRecord(db, paymentFields) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (paymentFields.idempotencyKey) {
      const existing = db
        .prepare('SELECT * FROM payments WHERE idempotency_key = ?')
        .get(paymentFields.idempotencyKey);
      if (existing) {
        const sameAudit = (existing.audit_id || null) === (paymentFields.auditId || null);
        const sameAmount = Math.abs(Number.parseFloat(existing.amount) - Number.parseFloat(paymentFields.amount)) <= 0.001;
        const sameEmail =
          String(existing.customer_email || '').trim().toLowerCase() ===
          String(paymentFields.email || '').trim().toLowerCase();
        const samePhone = String(existing.customer_phone || '').trim() === String(paymentFields.phone || '').trim();
        if (!sameAudit || !sameAmount || !sameEmail || !samePhone) {
          const err = new Error('Idempotency key was already used for a different payment request.');
          err.code = 'IDEMPOTENCY_CONFLICT';
          err.statusCode = 409;
          throw err;
        }
        db.exec('COMMIT');
        return { existing };
      }
    }

    const pendingPayment = findMatchingPendingPayments(db, paymentFields)[0];
    if (pendingPayment) throw createPendingPaymentError(pendingPayment);

    const result = db.prepare(`
      INSERT INTO payments (
        audit_id, uid, transaction_id, idempotency_key, service_name, subject, description, custom1,
        amount, currency, customer_name, customer_email, customer_phone, return_url,
        status, mode, environment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(
      paymentFields.auditId,
      paymentFields.uid,
      paymentFields.transactionId,
      paymentFields.idempotencyKey,
      paymentFields.serviceName,
      paymentFields.subject,
      paymentFields.description,
      paymentFields.custom1,
      paymentFields.amount,
      paymentFields.currency,
      paymentFields.fullName,
      paymentFields.email,
      paymentFields.phone,
      paymentFields.returnUrl,
      paymentFields.environment,
      paymentFields.environment,
    );
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(result.lastInsertRowid));
    db.exec('COMMIT');
    return { payment };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (rollbackError) {
      if (!String(rollbackError.message || '').includes('no transaction is active')) throw rollbackError;
    }
    throw err;
  }
}

function duplicatePaymentResult(payment, fallbackEnvironment) {
  return {
    payment: serializePaymentStatusForClient(payment),
    payUrl: payment.checkout_url,
    paymentId: payment.provider_reference,
    transactionId: payment.transaction_id,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    mode: payment.mode,
    environment: payment.environment || fallbackEnvironment,
    duplicate: true,
    note: 'Duplicate payment request detected. Returned existing payment order without creating a new charge.',
  };
}

/**
 * Builds the canonical comma-separated "Key=Value,..." string for non-empty fields
 * and computes Base64 HMAC-SHA256.
 */
export function buildSignaturePayload(payload, fieldOrder) {
  const pairs = [];
  for (const field of fieldOrder) {
    const val = getFieldValue(payload, field);
    if (val !== undefined && val !== null && String(val) !== '') {
      pairs.push(`${field}=${String(val)}`);
    }
  }
  return pairs.join(',');
}

export function computeSkipCashSignature(payload, fieldOrder, secret) {
  const combined = buildSignaturePayload(payload, fieldOrder);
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
 * Validates payment amount strictly on the backend.
 * Format required by SkipCash: string with dot decimal separator, max 2 decimal places (e.g. "49.00").
 */
export function validatePaymentAmount(requestedAmount, expectedAmount) {
  const authoritative = Number.parseFloat(String(expectedAmount));
  if (!Number.isFinite(authoritative) || authoritative <= 0) {
    const err = new Error('Server payment amount configuration is invalid.');
    err.code = 'INVALID_SERVER_AMOUNT';
    err.statusCode = 500;
    throw err;
  }

  if (requestedAmount === undefined || requestedAmount === null || requestedAmount === '') {
    return authoritative.toFixed(2);
  }

  const raw = String(requestedAmount).trim();
  if (!AMOUNT_PATTERN.test(raw)) {
    const err = new Error('Payment amount must be a positive number with up to 2 decimal places.');
    err.code = 'INVALID_AMOUNT';
    err.statusCode = 400;
    throw err;
  }

  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
    const err = new Error('Payment amount must be between 0.01 and 100000.00.');
    err.code = 'INVALID_AMOUNT';
    err.statusCode = 400;
    throw err;
  }

  if (Math.abs(parsed - authoritative) > 0.001) {
    const err = new Error(
      `Payment amount mismatch. Expected ${authoritative.toFixed(2)} for Extended Website Audit.`,
    );
    err.code = 'AMOUNT_TAMPERED';
    err.statusCode = 400;
    throw err;
  }

  return authoritative.toFixed(2);
}

/**
 * Constructs the exact PascalCase request payload for SkipCash POST /api/v1/payments.
 * Empty optional fields are strictly omitted so signature and JSON body always match.
 */
export function buildCreatePaymentPayload(fields) {
  const payload = {};

  for (const field of CREATE_PAYMENT_SIGNATURE_ORDER) {
    const val = normalizeOptionalString(getFieldValue(fields, field));
    if (val !== undefined) {
      payload[field] = val;
    }
  }

  for (const field of OPTIONAL_NON_SIGNATURE_FIELDS) {
    const val = normalizeOptionalString(getFieldValue(fields, field));
    if (val !== undefined) {
      payload[field] = val;
    }
  }

  return payload;
}

/**
 * Looks up a payment by numeric internal ID, merchant transaction_id, or SkipCash provider_reference.
 */
export function findPaymentByIdentifier(db, identifier) {
  if (identifier === undefined || identifier === null) return null;
  const raw = String(identifier).trim();
  if (!raw) return null;

  if (/^\d+$/.test(raw)) {
    const byId = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number.parseInt(raw, 10));
    if (byId) return byId;
  }

  const byRef = db.prepare('SELECT * FROM payments WHERE provider_reference = ?').get(raw);
  if (byRef) return byRef;

  return db.prepare('SELECT * FROM payments WHERE transaction_id = ?').get(raw) || null;
}

/**
 * Strips internal/unnecessary fields before sending payment information to the frontend.
 */
export function serializePaymentForClient(payment) {
  if (!payment) return null;
  return {
    id: payment.id,
    audit_id: payment.audit_id ?? null,
    transaction_id: payment.transaction_id,
    provider_reference: payment.provider_reference ?? null,
    service_name: payment.service_name,
    subject: payment.subject ?? null,
    description: payment.description ?? null,
    amount: payment.amount,
    currency: payment.currency,
    customer_name: payment.customer_name ?? null,
    customer_email: payment.customer_email ?? null,
    customer_phone: payment.customer_phone ?? null,
    street: payment.street ?? null,
    city: payment.city ?? null,
    state: payment.state ?? null,
    country: payment.country ?? null,
    postal_code: payment.postal_code ?? null,
    checkout_url: payment.checkout_url ?? null,
    visa_id: payment.visa_id ?? null,
    status: payment.status,
    mode: payment.mode,
    environment: payment.environment || payment.mode,
    last_status_id: payment.last_status_id ?? null,
    verified_at: payment.verified_at ?? null,
    error_message: payment.error_message ?? null,
    event_count: payment.event_count ?? undefined,
    duplicate_event_count: payment.duplicate_event_count ?? undefined,
    audit_url: payment.audit_url ?? undefined,
    created_at: payment.created_at,
    updated_at: payment.updated_at,
  };
}

export function serializePaymentStatusForClient(payment) {
  if (!payment) return null;
  return {
    id: payment.id,
    audit_id: payment.audit_id ?? null,
    transaction_id: payment.transaction_id,
    provider_reference: payment.provider_reference ?? null,
    service_name: payment.service_name,
    amount: payment.amount,
    currency: payment.currency,
    checkout_url: payment.checkout_url ?? null,
    status: payment.status,
    mode: payment.mode,
    environment: payment.environment || payment.mode,
    last_status_id: payment.last_status_id ?? null,
    verified_at: payment.verified_at ?? null,
    created_at: payment.created_at,
    updated_at: payment.updated_at,
  };
}

export function serializePaymentEventForStatus(event) {
  if (!event) return null;
  return {
    id: event.id,
    status_id: event.status_id,
    mapped_status: event.mapped_status,
    signature_verified: event.signature_verified,
    duplicate_count: event.duplicate_count,
    received_at: event.received_at,
  };
}

/**
 * Creates a real SkipCash payment order via POST {baseUrl}/api/v1/payments.
 * - Requires SKIPCASH_KEY_ID and SKIPCASH_SECRET_KEY (returns 503 if unconfigured — never mocks!).
 * - Supports idempotencyKey to prevent duplicate payment creation.
 * - Generates UUID Uid, unique merchant TransactionId, and Base64 HMAC-SHA256 Authorization header.
 * - Initial status is ALWAYS "pending".
 */
export async function createExtendedAuditPayment(db, input, skipcashConfig, dependencies = {}) {
  const keyId = String(skipcashConfig?.keyId || '').trim();
  const secretKey = String(skipcashConfig?.secretKey || skipcashConfig?.keySecret || '').trim();
  const configurationIssue = getSkipCashConfigurationIssues(skipcashConfig)[0];
  if (configurationIssue) {
    const err = new Error(configurationIssue.message);
    err.code = ['SKIPCASH_KEY_ID_MISSING', 'SKIPCASH_SECRET_KEY_MISSING'].includes(configurationIssue.code)
      ? 'SKIPCASH_NOT_CONFIGURED'
      : configurationIssue.code;
    err.statusCode = 503;
    throw err;
  }
  const configuredWebhookUrl = normalizeOptionalString(skipcashConfig.webhookUrl);

  const fetchImpl = dependencies.fetch || globalThis.fetch;
  const amount = validatePaymentAmount(input.amount, skipcashConfig.extendedAuditPrice);
  const currency = skipcashConfig.currency;
  const serviceName = skipcashConfig.serviceName;
  const environment = skipcashConfig.environment === 'production' ? 'production' : 'sandbox';
  const idempotencyKey = normalizeOptionalString(input.idempotencyKey) || null;
  const email = normalizeOptionalString(input.email || input.customerEmail);
  const phone = normalizeOptionalString(input.phone || input.customerPhone);

  // Prevent duplicate payment creation when same Idempotency-Key is supplied
  if (idempotencyKey) {
    const existing = db.prepare('SELECT * FROM payments WHERE idempotency_key = ?').get(idempotencyKey);
    if (existing) {
      const sameAudit = (existing.audit_id || null) === (input.auditId || null);
      const sameAmount = Math.abs(Number.parseFloat(existing.amount) - Number.parseFloat(amount)) <= 0.001;
      const sameEmail =
        String(existing.customer_email || '').trim().toLowerCase() === String(email || '').trim().toLowerCase();
      const samePhone = String(existing.customer_phone || '').trim() === String(phone || '').trim();
      if (!sameAudit || !sameAmount || !sameEmail || !samePhone) {
        logPayment('warn', 'idempotency_conflict');
        const err = new Error('Idempotency key was already used for a different payment request.');
        err.code = 'IDEMPOTENCY_CONFLICT';
        err.statusCode = 409;
        throw err;
      }

      logPayment('info', 'duplicate_create_suppressed', {
        status: existing.status,
      });

      return duplicatePaymentResult(existing, environment);
    }
  }

  const uid = crypto.randomUUID();
  const transactionId = `AUDIT-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  // Split customerName if separate firstName/lastName weren't supplied
  let firstName = normalizeOptionalString(input.firstName);
  let lastName = normalizeOptionalString(input.lastName);
  if (!firstName && input.customerName) {
    const parts = String(input.customerName).trim().split(/\s+/);
    firstName = parts[0];
    if (!lastName && parts.length > 1) {
      lastName = parts.slice(1).join(' ');
    }
  }
  if (!firstName || !lastName || !email || !phone) {
    const err = new Error('First name, last name, email, and phone are required to create a SkipCash payment.');
    err.code = 'VALIDATION_ERROR';
    err.statusCode = 400;
    throw err;
  }
  await verifyMatchingPendingPayments(db, input, skipcashConfig, dependencies);
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();

  const custom1 =
    normalizeOptionalString(input.custom1) ||
    (input.auditId ? `audit_id:${input.auditId}` : 'extended_audit');
  const subject = normalizeOptionalString(input.subject) || serviceName;
  const description =
    normalizeOptionalString(input.description) ||
    (input.auditId ? `Extended Website Audit for audit #${input.auditId}` : 'Extended Website Audit service');
  const returnUrl = normalizeOptionalString(input.returnUrl) || normalizeOptionalString(skipcashConfig.returnUrl);
  const webhookUrl = configuredWebhookUrl;

  // Build exact PascalCase payload omitting empty optional fields
  const rawFields = {
    Uid: uid,
    KeyId: keyId,
    Amount: amount,
    FirstName: firstName,
    LastName: lastName,
    Phone: phone,
    Email: email,
    TransactionId: transactionId,
    Custom1: custom1,
    ExpiryDate: input.expiryDate,
    Subject: subject,
    Description: description,
    ReturnUrl: returnUrl,
    WebhookUrl: webhookUrl,
  };
  for (let i = 2; i <= 10; i += 1) {
    const key = `Custom${i}`;
    rawFields[key] = input[`custom${i}`] ?? input[key];
  }

  const requestPayload = buildCreatePaymentPayload(rawFields);
  const endpoint = `${skipcashConfig.baseUrl.replace(/\/+$/, '')}/api/v1/payments`;
  const signature = generateCreatePaymentSignature(requestPayload, secretKey);
  logPayment('info', 'payment_create_request', {
    environment,
    apiHost: new URL(endpoint).host,
    keyIdValidGuid: GUID_PATTERN.test(keyId),
    hasSecretKey: Boolean(secretKey),
    hasClientId: Boolean(normalizeOptionalString(skipcashConfig.clientId)),
    amountIsString: typeof requestPayload.Amount === 'string',
    amountFormatValid: typeof requestPayload.Amount === 'string' && AMOUNT_PATTERN.test(requestPayload.Amount),
    signedFields: CREATE_PAYMENT_SIGNATURE_ORDER.filter((field) =>
      Object.prototype.hasOwnProperty.call(requestPayload, field),
    ),
  });

  const reservation = reservePaymentRecord(db, {
    auditId: input.auditId || null,
    uid,
    transactionId,
    idempotencyKey,
    serviceName,
    subject,
    description,
    custom1,
    amount,
    currency,
    fullName: fullName || null,
    email: email || null,
    phone: phone || null,
    returnUrl: returnUrl || null,
    environment,
  });
  if (reservation.existing) {
    logPayment('info', 'duplicate_create_suppressed', {
      status: reservation.existing.status,
    });
    return duplicatePaymentResult(reservation.existing, environment);
  }
  const reservedPayment = reservation.payment;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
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
  } catch (networkErr) {
    const errMsg =
      networkErr?.name === 'AbortError'
        ? 'SkipCash API request timed out.'
        : `Could not reach SkipCash API: ${networkErr.message || 'network error'}`;

    db.prepare(`
      UPDATE payments
      SET error_message = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(errMsg, reservedPayment.id);
    const uncertainPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(reservedPayment.id);
    logPayment('error', 'payment_create_network_error', {
      environment,
      gatewayResponseReceived: false,
    });
    const err = new Error(errMsg);
    err.code = 'SKIPCASH_NETWORK_ERROR';
    err.statusCode = 502;
    err.payment = serializePaymentStatusForClient(uncertainPayment);
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const resultObj = data?.resultObj || {};
  const payUrl = resultObj.payUrl || resultObj.PayUrl || null;
  const providerReference = resultObj.id || resultObj.Id || resultObj.paymentId || resultObj.PaymentId || null;

  const definitiveRejection =
    data?.isSuccess === false || (response.status >= 400 && response.status < 500);
  if (definitiveRejection) {
    const errMsg = extractSkipCashErrorMessage(
      data,
      response.status,
      'SkipCash rejected the payment request.',
    );

    db.prepare(`
      UPDATE payments
      SET provider_reference = ?, status = 'failed', error_message = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(providerReference, errMsg, reservedPayment.id);
    const failedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(reservedPayment.id);
    logPayment('error', 'payment_create_rejected', {
      httpStatus: response.status,
      environment,
      gatewayResponseReceived: true,
      providerErrorCategory: classifySkipCashError(data, response.status),
    });
    const err = new Error(errMsg);
    err.code = response.status === 401 ? 'SKIPCASH_AUTH_ERROR' : 'SKIPCASH_API_ERROR';
    err.statusCode = 502;
    err.payment = serializePaymentStatusForClient(failedPayment);
    throw err;
  }

  if (!response.ok || !payUrl || !providerReference) {
    const errMsg = !payUrl
      ? 'SkipCash did not return a checkout URL.'
      : !providerReference
        ? 'SkipCash did not return a payment reference.'
        : `SkipCash returned HTTP ${response.status} without confirming payment creation.`;
    db.prepare(`
      UPDATE payments
      SET provider_reference = ?, error_message = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(providerReference, errMsg, reservedPayment.id);
    const uncertainPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(reservedPayment.id);
    logPayment('error', 'payment_create_response_unverified', {
      httpStatus: response.status,
      environment,
      hasProviderReference: Boolean(providerReference),
      hasCheckoutUrl: Boolean(payUrl),
    });
    const err = new Error(errMsg);
    err.code = 'SKIPCASH_INCOMPLETE_RESPONSE';
    err.statusCode = 502;
    err.payment = serializePaymentStatusForClient(uncertainPayment);
    throw err;
  }

  const initialStatusId = getFieldValue(resultObj, 'StatusId');
  const safeInitialStatus = 'pending';

  db.prepare(`
    UPDATE payments
    SET provider_reference = ?,
        checkout_url = ?,
        status = ?,
        last_status_id = ?,
        error_message = NULL,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    providerReference,
    payUrl,
    safeInitialStatus,
    initialStatusId !== undefined && initialStatusId !== null ? Number(initialStatusId) : 0,
    reservedPayment.id,
  );
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(reservedPayment.id);
  logPayment('info', 'payment_created', {
    environment,
    status: payment.status,
    hasProviderReference: Boolean(payment.provider_reference),
    gatewayResponseReceived: true,
  });

  return {
    payment: serializePaymentStatusForClient(payment),
    payUrl,
    paymentId: providerReference,
    transactionId,
    amount,
    currency,
    status: payment.status,
    mode: environment,
    environment,
    duplicate: false,
    note: `Redirect customer to SkipCash ${environment} checkout. Order stays Pending until verified by webhook or server-side lookup.`,
  };
}

function extractSkipCashErrorMessage(data, httpStatus, fallbackMessage) {
  if (data?.errorMessage) return String(data.errorMessage);
  if (data?.ErrorMessage) return String(data.ErrorMessage);
  if (data?.message) return String(data.message);
  if (data?.title) return String(data.title);
  if (data && typeof data === 'object') {
    const fieldSource = data.errors && typeof data.errors === 'object' ? data.errors : data;
    const parts = [];
    for (const [key, val] of Object.entries(fieldSource)) {
      if (Array.isArray(val) && val.length > 0) {
        parts.push(`${key}: ${val.join(' ')}`);
      }
    }
    if (parts.length > 0) return parts.join(' | ');
  }
  if (httpStatus === 401) {
    return 'SkipCash rejected the Authorization signature or API credentials.';
  }
  if (data?.returnCode) {
    return `SkipCash error code ${data.returnCode}.`;
  }
  return httpStatus && (httpStatus < 200 || httpStatus >= 300)
    ? `SkipCash returned HTTP ${httpStatus}.`
    : fallbackMessage;
}

function classifySkipCashError(data, httpStatus) {
  const message = extractSkipCashErrorMessage(data, httpStatus, '').toLowerCase();
  if (/signature.{0,30}(?:does not match|invalid)|(?:does not match|invalid).{0,30}signature/.test(message)) {
    return 'signature_mismatch';
  }
  if (httpStatus === 401 || httpStatus === 403) return 'authentication_rejected';
  if (httpStatus >= 400) return 'provider_rejected';
  return 'invalid_provider_response';
}

/**
 * Verifies a payment order directly against the official SkipCash endpoint:
 * GET {baseUrl}/api/v1/payments/{id}
 * Header: Authorization: <SKIPCASH_CLIENT_ID>
 * Verifies Payment ID, TransactionId, Amount, Currency, and final StatusId.
 */
export async function verifyPaymentWithSkipCash(db, identifier, skipcashConfig, dependencies = {}) {
  const fetchImpl = dependencies.fetch || globalThis.fetch;
  const payment = findPaymentByIdentifier(db, identifier);

  if (!payment) {
    const err = new Error('Payment order not found.');
    err.code = 'PAYMENT_NOT_FOUND';
    err.statusCode = 404;
    throw err;
  }

  if (payment.mode === 'simulated') {
    const events = db
      .prepare('SELECT * FROM payment_events WHERE payment_id = ? ORDER BY id DESC')
      .all(payment.id);
    return {
      verified: false,
      source: 'legacy_simulated_record',
      statusChanged: false,
      message: 'This is a historical simulated record and cannot be verified with SkipCash.',
      payment: serializePaymentForClient(payment),
      events,
    };
  }

  if (!payment.provider_reference) {
    const err = new Error('Payment does not have a SkipCash Payment ID to verify.');
    err.code = 'MISSING_PROVIDER_REFERENCE';
    err.statusCode = 400;
    throw err;
  }

  const clientId = normalizeOptionalString(skipcashConfig.clientId);
  if (!clientId) {
    const err = new Error(
      'SKIPCASH_CLIENT_ID is required on the backend to verify payments via GET /api/v1/payments/{id}.',
    );
    err.code = 'SKIPCASH_CLIENT_ID_MISSING';
    err.statusCode = 503;
    throw err;
  }

  const baseUrl =
    payment.mode === 'production'
      ? skipcashConfig.productionUrl || skipcashConfig.baseUrl
      : skipcashConfig.sandboxUrl || skipcashConfig.baseUrl;
  if (!isAbsoluteHttpsUrl(baseUrl)) {
    const err = new Error('The configured SkipCash API URL must be a valid absolute HTTPS URL.');
    err.code = 'SKIPCASH_API_URL_INVALID';
    err.statusCode = 503;
    throw err;
  }
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/v1/payments/${encodeURIComponent(payment.provider_reference)}`;

  logPayment('info', 'payment_verification_started', {
    environment: payment.environment || payment.mode,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let response;
  let data = {};
  try {
    response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: clientId,
      },
      signal: controller.signal,
    });
    data = await response.json().catch(() => ({}));
  } catch (networkErr) {
    const errMsg =
      networkErr?.name === 'AbortError'
        ? 'SkipCash verification request timed out.'
        : `Could not reach SkipCash verification API: ${networkErr.message || 'network error'}`;
    logPayment('error', 'payment_verify_network_error', {
      environment: payment.environment || payment.mode,
      gatewayResponseReceived: false,
    });
    const err = new Error(errMsg);
    err.code = 'SKIPCASH_NETWORK_ERROR';
    err.statusCode = 502;
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok || data?.isSuccess === false || !data?.resultObj) {
    const errMsg =
      data?.errorMessage ||
      data?.ErrorMessage ||
      `SkipCash verification returned HTTP ${response.status}.`;
    logPayment('error', 'payment_verify_failed', {
      environment: payment.environment || payment.mode,
      httpStatus: response.status,
      gatewayResponseReceived: true,
    });
    const err = new Error(errMsg);
    err.code = 'SKIPCASH_VERIFY_ERROR';
    err.statusCode = 502;
    throw err;
  }

  const resultObj = data.resultObj;
  const returnedId = getFieldValue(resultObj, 'Id') ?? getFieldValue(resultObj, 'PaymentId');
  const statusIdRaw = getFieldValue(resultObj, 'StatusId');
  const amountRaw = getFieldValue(resultObj, 'Amount');
  const currencyRaw = getFieldValue(resultObj, 'Currency');
  const transactionIdRaw = getFieldValue(resultObj, 'TransactionId');
  const visaIdRaw = getFieldValue(resultObj, 'VisaId');

  if (returnedId === undefined || returnedId === null || String(returnedId) !== payment.provider_reference) {
    const err = new Error('Verified Payment ID does not match the recorded SkipCash reference.');
    err.code = 'PAYMENT_ID_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  const statusId = Number(statusIdRaw);
  if (!Number.isInteger(statusId) || !KNOWN_STATUS_IDS.has(statusId)) {
    const err = new Error(`SkipCash verification returned an unrecognized StatusId: ${String(statusIdRaw)}.`);
    err.code = 'INVALID_STATUS_ID';
    err.statusCode = 502;
    throw err;
  }

  // Require matching order details before accepting the gateway status.
  if (amountRaw === undefined || amountRaw === null || !AMOUNT_PATTERN.test(String(amountRaw).trim())) {
    const err = new Error('SkipCash verification did not return a valid payment amount.');
    err.code = 'INVALID_VERIFIED_AMOUNT';
    err.statusCode = 502;
    throw err;
  }
  const expectedNum = Number.parseFloat(payment.amount);
  const receivedNum = Number.parseFloat(String(amountRaw));
  if (!Number.isFinite(receivedNum) || Math.abs(expectedNum - receivedNum) > 0.001) {
    logPayment('error', 'payment_verify_amount_mismatch');
    const err = new Error('Verified payment amount does not match the recorded order amount.');
    err.code = 'AMOUNT_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  if (currencyRaw === undefined || currencyRaw === null || String(currencyRaw).trim() === '') {
    const err = new Error('SkipCash verification did not return a payment currency.');
    err.code = 'INVALID_VERIFIED_CURRENCY';
    err.statusCode = 502;
    throw err;
  }
  if (String(currencyRaw).trim().toUpperCase() !== String(payment.currency).toUpperCase()) {
    logPayment('error', 'payment_verify_currency_mismatch');
    const err = new Error('Verified payment currency does not match the recorded order currency.');
    err.code = 'CURRENCY_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  if (transactionIdRaw === undefined || transactionIdRaw === null || String(transactionIdRaw) !== payment.transaction_id) {
    const err = new Error('Verified TransactionId does not match the recorded payment order.');
    err.code = 'TRANSACTION_ID_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  const statusText = normalizeOptionalString(getFieldValue(resultObj, 'Status'))?.toLowerCase();
  const mappedStatus = statusText === 'expired' ? 'expired' : mapSkipCashStatusId(statusId);
  const statusLabel = SKIPCASH_TEXT_STATUS_LABELS[statusText] || SKIPCASH_STATUS_LABELS[statusId] || 'Unknown';
  const eventKey = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        source: 'verify',
        paymentId: payment.provider_reference,
        transactionId: payment.transaction_id,
        statusId,
        amount: amountRaw !== undefined ? String(amountRaw) : payment.amount,
        currency: currencyRaw ? String(currencyRaw).toUpperCase() : payment.currency,
      }),
    )
    .digest('hex');

  const existingEvent = db.prepare('SELECT * FROM payment_events WHERE event_key = ?').get(eventKey);
  if (!existingEvent) {
    db.prepare(`
      INSERT INTO payment_events (
        payment_id, event_key, provider_reference, status_id, mapped_status, signature_verified
      ) VALUES (?, ?, ?, ?, ?, 1)
    `).run(payment.id, eventKey, payment.provider_reference, statusId, mappedStatus);
  } else {
    db.prepare('UPDATE payment_events SET duplicate_count = duplicate_count + 1 WHERE id = ?').run(
      existingEvent.id,
    );
  }

  const nextStatus = preserveFinalPaymentStatus(payment.status, mappedStatus);
  const statusChanged =
    nextStatus !== payment.status ||
    (nextStatus === mappedStatus && payment.last_status_id !== statusId);

  db.prepare(`
    UPDATE payments
    SET status = ?,
        last_status_id = ?,
        visa_id = COALESCE(?, visa_id),
        verified_at = datetime('now'),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(nextStatus, statusId, visaIdRaw ? String(visaIdRaw) : null, payment.id);

  const updatedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
  const events = db
    .prepare('SELECT * FROM payment_events WHERE payment_id = ? ORDER BY id DESC')
    .all(payment.id);

  logPayment('info', 'payment_verified', {
    statusId,
    status: updatedPayment.status,
    statusChanged,
    gatewayResponseReceived: true,
    environment: updatedPayment.environment || updatedPayment.mode,
  });

  return {
    verified: true,
    source: 'skipcash_api',
    statusChanged,
    statusId,
    statusLabel,
    message: statusChanged
      ? `Payment verified with SkipCash. Status updated to "${nextStatus}" (${statusLabel}).`
      : `Payment verified with SkipCash. Status remains "${nextStatus}" (${statusLabel}).`,
    payment: serializePaymentForClient(updatedPayment),
    events,
  };
}

/**
 * Handles an incoming SkipCash webhook notification safely and idempotently.
 * - Verifies HMAC-SHA256 Base64 signature in Authorization header using SKIPCASH_WEBHOOK_KEY.
 * - Uses payment_events.event_key UNIQUE constraint so repeated notifications NEVER duplicate effects.
 * - Never downgrades a previously 'paid' order due to late/out-of-order webhooks.
 */
export function processPaymentNotification(db, payload, authorizationHeader, skipcashConfig) {
  const paymentId = getFieldValue(payload, 'PaymentId');
  const amount = getFieldValue(payload, 'Amount');
  const statusIdRaw = getFieldValue(payload, 'StatusId');
  const transactionId = getFieldValue(payload, 'TransactionId');
  const custom1 = getFieldValue(payload, 'Custom1');
  const visaId = getFieldValue(payload, 'VisaId');

  logPayment('info', 'webhook_received', {
    hasPaymentId: Boolean(paymentId),
    hasTransactionId: Boolean(transactionId),
    statusId: Number.isInteger(Number(statusIdRaw)) ? Number(statusIdRaw) : null,
  });

  if (
    statusIdRaw === undefined ||
    statusIdRaw === null ||
    statusIdRaw === '' ||
    (!paymentId && !transactionId) ||
    amount === undefined ||
    amount === null ||
    String(amount).trim() === ''
  ) {
    const err = new Error('Webhook payload must include StatusId, Amount, and either PaymentId or TransactionId.');
    err.code = 'INVALID_NOTIFICATION';
    err.statusCode = 400;
    throw err;
  }

  const statusId = Number(statusIdRaw);
  if (!Number.isInteger(statusId) || !KNOWN_STATUS_IDS.has(statusId)) {
    const err = new Error(`Invalid SkipCash StatusId: ${String(statusIdRaw)}.`);
    err.code = 'INVALID_STATUS_ID';
    err.statusCode = 400;
    throw err;
  }

  // Require and verify HMAC-SHA256 webhook signature strictly
  if (!skipcashConfig.webhookKey) {
    logPayment('error', 'webhook_key_missing');
    const err = new Error('Webhook verification key (SKIPCASH_WEBHOOK_KEY) is not configured on the server.');
    err.code = 'WEBHOOK_KEY_MISSING';
    err.statusCode = 500;
    throw err;
  }

  const signatureVerified = verifyWebhookSignature(payload, authorizationHeader, skipcashConfig.webhookKey);
  if (!signatureVerified) {
    logPayment('warn', 'webhook_signature_rejected', {
      hasPaymentId: Boolean(paymentId),
      hasTransactionId: Boolean(transactionId),
    });
    const err = new Error('Invalid webhook Authorization signature. Notification rejected.');
    err.code = 'INVALID_SIGNATURE';
    err.statusCode = 401;
    throw err;
  }
  logPayment('info', 'webhook_signature_verified', {
    hasPaymentId: Boolean(paymentId),
    hasTransactionId: Boolean(transactionId),
  });

  // When both provider identifiers are present, they must resolve to the same order.
  const paymentById = paymentId
    ? db.prepare('SELECT * FROM payments WHERE provider_reference = ?').get(String(paymentId))
    : null;
  const paymentByTransaction = transactionId
    ? db.prepare('SELECT * FROM payments WHERE transaction_id = ?').get(String(transactionId))
    : null;
  if (
    paymentId &&
    transactionId &&
    paymentById &&
    paymentById.transaction_id !== String(transactionId)
  ) {
    const err = new Error('PaymentId and TransactionId do not identify the same payment order.');
    err.code = 'PAYMENT_REFERENCE_MISMATCH';
    err.statusCode = 400;
    throw err;
  }
  if (paymentById && paymentByTransaction && paymentById.id !== paymentByTransaction.id) {
    const err = new Error('PaymentId and TransactionId do not identify the same payment order.');
    err.code = 'PAYMENT_REFERENCE_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  const payment = paymentById || paymentByTransaction;
  if (!payment) {
    logPayment('warn', 'webhook_payment_not_found', {
      hasPaymentId: Boolean(paymentId),
      hasTransactionId: Boolean(transactionId),
      statusId,
    });
    const err = new Error('Referenced payment order was not found.');
    err.code = 'PAYMENT_NOT_FOUND';
    err.statusCode = 404;
    throw err;
  }

  // Verify amount matches stored order amount when provided
  if (!AMOUNT_PATTERN.test(String(amount).trim())) {
    const err = new Error('Notification amount is invalid.');
    err.code = 'INVALID_AMOUNT';
    err.statusCode = 400;
    throw err;
  }
  const expectedNum = Number.parseFloat(payment.amount);
  const receivedNum = Number.parseFloat(String(amount));
  if (!Number.isFinite(receivedNum) || Math.abs(expectedNum - receivedNum) > 0.001) {
    logPayment('warn', 'webhook_amount_mismatch');
    const err = new Error('Notification amount does not match the recorded payment order amount.');
    err.code = 'AMOUNT_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  const mappedStatus = mapSkipCashStatusId(statusId);
  const eventKey = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        paymentId: payment.provider_reference || paymentId || '',
        transactionId: payment.transaction_id || transactionId || '',
        statusId,
        amount: amount !== undefined ? String(amount) : payment.amount,
        custom1: custom1 ? String(custom1) : '',
        visaId: visaId ? String(visaId) : '',
      }),
    )
    .digest('hex');

  const insertEvent = db.prepare(`
    INSERT INTO payment_events (
      payment_id, event_key, provider_reference, status_id, mapped_status, signature_verified
    ) VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT(event_key) DO NOTHING
  `).run(
    payment.id,
    eventKey,
    paymentId ? String(paymentId) : payment.provider_reference,
    statusId,
    mappedStatus,
  );

  if (insertEvent.changes === 0) {
    const existingEvent = db.prepare('SELECT * FROM payment_events WHERE event_key = ?').get(eventKey);
    db.prepare('UPDATE payment_events SET duplicate_count = duplicate_count + 1 WHERE id = ?').run(existingEvent.id);
    const refreshedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
    const refreshedEvent = db.prepare('SELECT * FROM payment_events WHERE id = ?').get(existingEvent.id);
    logPayment('info', 'webhook_duplicate_acknowledged', {
      statusId,
      duplicateCount: refreshedEvent.duplicate_count,
    });
    return {
      duplicate: true,
      applied: false,
      statusId,
      statusLabel: SKIPCASH_STATUS_LABELS[statusId] || 'Unknown',
      message: 'Duplicate payment notification acknowledged safely without repeating state changes.',
      payment: serializePaymentStatusForClient(refreshedPayment),
      event: refreshedEvent,
    };
  }

  // Never downgrade a previously paid order due to delayed/out-of-order webhooks
  let applied = false;
  const nextStatus = preserveFinalPaymentStatus(payment.status, mappedStatus);
  if (
    nextStatus !== payment.status ||
    (nextStatus === mappedStatus && payment.last_status_id !== statusId)
  ) {
    db.prepare(`
      UPDATE payments
      SET status = ?,
          last_status_id = ?,
          visa_id = COALESCE(?, visa_id),
          verified_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(nextStatus, statusId, visaId ? String(visaId) : null, payment.id);
    applied = true;
  }

  const updatedPayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
  const eventRecord = db.prepare('SELECT * FROM payment_events WHERE event_key = ?').get(eventKey);

  logPayment('info', 'webhook_processed', {
    statusId,
    mappedStatus,
    finalStatus: updatedPayment.status,
    applied,
  });

  return {
    duplicate: false,
    applied,
    statusId,
    statusLabel: SKIPCASH_STATUS_LABELS[statusId] || 'Unknown',
    message: applied
      ? `Payment status updated to "${nextStatus}" (${SKIPCASH_STATUS_LABELS[statusId]}).`
      : `Notification logged; payment remained "${nextStatus}".`,
    payment: serializePaymentStatusForClient(updatedPayment),
    event: eventRecord,
  };
}
