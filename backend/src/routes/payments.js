import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  SKIPCASH_STATUS_LABELS,
  createExtendedAuditPayment,
  findPaymentByIdentifier,
  getSkipCashConfigurationIssues,
  isConfiguredSkipCash,
  processPaymentNotification,
  serializePaymentEventForStatus,
  serializePaymentStatusForClient,
  serializePaymentForClient,
  verifyPaymentWithSkipCash,
} from '../services/skipcashService.js';

const optionalStr = (max = 200) => z.string().trim().max(max).optional();

function firstNonEmpty(...values) {
  for (const val of values) {
    if (val === undefined || val === null) continue;
    const trimmed = String(val).trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

function createPaymentsAdminGuard(config) {
  return (req, res, next) => {
    const expectedToken = String(config.paymentAdminToken || '');
    if (Buffer.byteLength(expectedToken, 'utf8') < 32) {
      return res.status(503).json({
        error: 'Payment administration is unavailable until a strong PAYMENTS_ADMIN_TOKEN is set in backend/.env.',
        code: 'PAYMENTS_ADMIN_NOT_CONFIGURED',
      });
    }

    const authorization = req.get('Authorization') || '';
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) {
      return res.status(401).json({
        error: 'A valid payment administrator Bearer token is required.',
        code: 'PAYMENTS_ADMIN_UNAUTHORIZED',
      });
    }

    const expected = Buffer.from(expectedToken, 'utf8');
    const provided = Buffer.from(match[1], 'utf8');
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      return res.status(401).json({
        error: 'A valid payment administrator Bearer token is required.',
        code: 'PAYMENTS_ADMIN_UNAUTHORIZED',
      });
    }

    return next();
  };
}

function createPublicVerifyRateLimiter() {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + 60_000 });
      if (buckets.size > 1000) {
        for (const [bucketKey, bucket] of buckets) {
          if (bucket.resetAt <= now) buckets.delete(bucketKey);
        }
      }
      return next();
    }
    if (current.count >= 10) {
      return res.status(429).json({
        error: 'Too many payment verification requests. Please wait a minute and try again.',
        code: 'RATE_LIMITED',
      });
    }
    current.count += 1;
    return next();
  };
}

/**
 * Normalizes supported customer billing naming conventions (camelCase, snake_case, PascalCase)
 * into canonical fields BEFORE validation so Zod never strips valid alternative keys.
 */
function normalizePaymentInput(rawBody = {}) {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};

  let firstName = firstNonEmpty(body.firstName, body.first_name, body.FirstName);
  let lastName = firstNonEmpty(body.lastName, body.last_name, body.LastName);
  let customerName = firstNonEmpty(body.customerName, body.customer_name, body.CustomerName);

  if (!firstName && customerName) {
    const parts = customerName.split(/\s+/).filter(Boolean);
    firstName = parts[0];
    if (!lastName && parts.length > 1) {
      lastName = parts.slice(1).join(' ');
    }
  }
  if (!customerName && firstName) {
    customerName = [firstName, lastName].filter(Boolean).join(' ').trim();
  }

  const email = firstNonEmpty(body.email, body.Email, body.customerEmail, body.customer_email);
  const phone = firstNonEmpty(body.phone, body.Phone, body.customerPhone, body.customer_phone);
  const amount = body.amount ?? body.Amount;
  const auditId = body.auditId ?? body.audit_id;
  const idempotencyKey = firstNonEmpty(body.idempotencyKey, body.idempotency_key);
  const subject = firstNonEmpty(body.subject, body.Subject);
  const description = firstNonEmpty(body.description, body.Description);
  const expiryDate = firstNonEmpty(body.expiryDate, body.expiry_date, body.ExpiryDate);

  const normalized = {
    auditId: auditId === '' || auditId === undefined ? undefined : auditId,
    amount,
    idempotencyKey,
    firstName,
    lastName,
    customerName,
    email,
    customerEmail: email,
    phone,
    customerPhone: phone,
    subject,
    description,
    expiryDate,
  };

  for (let i = 1; i <= 10; i += 1) {
    const lower = `custom${i}`;
    const upper = `Custom${i}`;
    const val = firstNonEmpty(body[lower], body[upper]);
    if (val !== undefined) normalized[lower] = val;
  }

  return normalized;
}

const createPaymentSchema = z
  .object({
    auditId: z.number().int().positive().nullable().optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    idempotencyKey: z.string().trim().min(4).max(120).optional(),
    customerName: optionalStr(120),
    firstName: optionalStr(60),
    lastName: optionalStr(60),
    customerEmail: z.string().trim().email('Please provide a valid email address.').max(255).optional(),
    email: z.string().trim().email('Please provide a valid email address.').max(255).optional(),
    customerPhone: z.string().trim().min(1, 'Please provide a valid phone number.').max(15).optional(),
    phone: z.string().trim().min(1, 'Please provide a valid phone number.').max(15).optional(),
    subject: optionalStr(120),
    description: optionalStr(500),
    expiryDate: optionalStr(60),
    custom1: optionalStr(200),
    custom2: optionalStr(200),
    custom3: optionalStr(200),
    custom4: optionalStr(200),
    custom5: optionalStr(200),
    custom6: optionalStr(200),
    custom7: optionalStr(200),
    custom8: optionalStr(200),
    custom9: optionalStr(200),
    custom10: optionalStr(200),
  })
  .superRefine((data, ctx) => {
    if (!data.firstName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'First name is required.',
        path: ['firstName'],
      });
    }
    if (!data.lastName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Last name is required.',
        path: ['lastName'],
      });
    }
    if (!data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Email address is required.',
        path: ['email'],
      });
    }
    if (!data.phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Phone number is required.',
        path: ['phone'],
      });
    }
  });

export function createPaymentsRouter({ db, config, paymentDependencies = {} }) {
  const router = express.Router();
  const requirePaymentsAdmin = createPaymentsAdminGuard(config);
  const publicVerifyLimiter = createPublicVerifyRateLimiter();

  // GET /api/payments/config - Public pricing and integration readiness (NO secrets exposed)
  router.get('/config', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const isConfigured = isConfiguredSkipCash(config.skipcash);
    res.json({
      serviceName: config.skipcash.serviceName,
      amount: config.skipcash.extendedAuditPrice,
      currency: config.skipcash.currency,
      mode: config.skipcash.mode,
      environment: config.skipcash.environment,
      isConfigured,
      hasCredentials: isConfigured,
      hasClientId: Boolean(config.skipcash.clientId),
      hasWebhookKey: Boolean(config.skipcash.webhookKey),
      adminAccessConfigured: Buffer.byteLength(String(config.paymentAdminToken || ''), 'utf8') >= 32,
      configurationErrors: getSkipCashConfigurationIssues(config.skipcash).map((issue) => issue.message),
      statuses: SKIPCASH_STATUS_LABELS,
    });
  });

  // GET /api/payments - List all payment orders
  router.get(
    '/',
    requirePaymentsAdmin,
    asyncHandler(async (_req, res) => {
      const rows = db
        .prepare(`
          SELECT
            p.*,
            a.original_url AS audit_url,
            (SELECT COUNT(*) FROM payment_events pe WHERE pe.payment_id = p.id) AS event_count,
            (SELECT COALESCE(SUM(pe.duplicate_count), 0) FROM payment_events pe WHERE pe.payment_id = p.id) AS duplicate_event_count
          FROM payments p
          LEFT JOIN audits a ON a.id = p.audit_id
          ORDER BY datetime(p.created_at) DESC, p.id DESC
          LIMIT 200
        `)
        .all();
      return res.json({
        payments: rows.map(serializePaymentForClient),
        mode: config.skipcash.mode,
        environment: config.skipcash.environment,
        isConfigured: isConfiguredSkipCash(config.skipcash),
      });
    }),
  );

  // POST /api/payments/create - Create a real SkipCash payment and return payUrl
  router.post(
    '/create',
    asyncHandler(async (req, res) => {
      const normalizedBody = normalizePaymentInput(req.body);

      // Safe diagnostic log: field-presence booleans ONLY (never log PII or secrets)
      console.log(
        JSON.stringify({
          scope: 'payments',
          event: 'create_request_received',
          timestamp: new Date().toISOString(),
          receivedKeys: req.body && typeof req.body === 'object' ? Object.keys(req.body) : [],
          hasFirstName: Boolean(normalizedBody.firstName),
          hasLastName: Boolean(normalizedBody.lastName),
          hasCustomerName: Boolean(normalizedBody.customerName),
          hasEmail: Boolean(normalizedBody.email),
          hasPhone: Boolean(normalizedBody.phone),
          hasAmount: normalizedBody.amount !== undefined && normalizedBody.amount !== null && normalizedBody.amount !== '',
        }),
      );

      const parsed = createPaymentSchema.safeParse(normalizedBody);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid payment request.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      if (parsed.data.auditId) {
        const auditExists = db.prepare('SELECT id FROM audits WHERE id = ?').get(parsed.data.auditId);
        if (!auditExists) {
          return res.status(404).json({ error: 'Referenced audit not found.', code: 'AUDIT_NOT_FOUND' });
        }
      }

      const headerIdempotencyKey = (req.get('Idempotency-Key') || req.get('idempotency-key') || '').trim();
      const idempotencyKey = parsed.data.idempotencyKey || headerIdempotencyKey || undefined;

      try {
        const result = await createExtendedAuditPayment(
          db,
          { ...parsed.data, idempotencyKey },
          config.skipcash,
          paymentDependencies,
        );
        return res.status(result.duplicate ? 200 : 201).json(result);
      } catch (err) {
        return res.status(err.statusCode || 502).json({
          error: err.message,
          code: err.code || 'PAYMENT_CREATE_ERROR',
          payment: err.payment || null,
        });
      }
    }),
  );

  // Shared verified & idempotent SkipCash webhook handler
  const handleWebhook = asyncHandler(async (req, res) => {
    const authHeader = req.get('Authorization') || req.get('authorization') || '';
    try {
      const result = processPaymentNotification(db, req.body, authHeader, config.skipcash);
      return res.status(200).json({
        ...result,
        payment: serializePaymentStatusForClient(result.payment),
        event: serializePaymentEventForStatus(result.event),
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({
        error: err.message,
        code: err.code || 'NOTIFICATION_ERROR',
      });
    }
  });

  // POST /api/payments/webhook & /api/payments/notification
  router.post('/webhook', handleWebhook);
  router.post('/notification', handleWebhook);

  // Public customer status verification returns only non-PII payment status fields.
  router.post(
    '/status/:reference/verify',
    publicVerifyLimiter,
    asyncHandler(async (req, res) => {
      try {
        const result = await verifyPaymentWithSkipCash(
          db,
          req.params.reference,
          config.skipcash,
          paymentDependencies,
        );
        return res.status(200).json({
          ...result,
          payment: serializePaymentStatusForClient(result.payment),
          events: (result.events || []).map(serializePaymentEventForStatus),
        });
      } catch (err) {
        return res.status(err.statusCode || 502).json({
          error: err.message,
          code: err.code || 'VERIFY_ERROR',
        });
      }
    }),
  );

  // POST /api/payments/:id/verify - Admin verification via SkipCash GET /api/v1/payments/{id}
  router.post(
    '/:id/verify',
    requirePaymentsAdmin,
    asyncHandler(async (req, res) => {
      try {
        const result = await verifyPaymentWithSkipCash(
          db,
          req.params.id,
          config.skipcash,
          paymentDependencies,
        );
        return res.status(200).json(result);
      } catch (err) {
        return res.status(err.statusCode || 502).json({
          error: err.message,
          code: err.code || 'VERIFY_ERROR',
        });
      }
    }),
  );

  // Public payment-status lookup; intentionally excludes customer and internal error details.
  router.get(
    '/ref/:reference',
    asyncHandler(async (req, res) => {
      const payment = findPaymentByIdentifier(db, req.params.reference);
      if (!payment) {
        return res.status(404).json({ error: 'Payment order not found.', code: 'NOT_FOUND' });
      }

      const events = db
        .prepare('SELECT * FROM payment_events WHERE payment_id = ? ORDER BY id DESC')
        .all(payment.id);

      return res.json({
        payment: serializePaymentStatusForClient(payment),
        events: events.map(serializePaymentEventForStatus),
      });
    }),
  );

  // GET /api/payments/:id - Fetch a payment order and its webhook/verification event log
  router.get(
    '/:id',
    requirePaymentsAdmin,
    asyncHandler(async (req, res) => {
      const payment = findPaymentByIdentifier(db, req.params.id);
      if (!payment) {
        return res.status(404).json({ error: 'Payment order not found.', code: 'NOT_FOUND' });
      }

      const events = db
        .prepare('SELECT * FROM payment_events WHERE payment_id = ? ORDER BY id DESC')
        .all(payment.id);

      return res.json({ payment: serializePaymentForClient(payment), events });
    }),
  );

  return router;
}
