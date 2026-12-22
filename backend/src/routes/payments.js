import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  createExtendedAuditPayment,
  processPaymentNotification,
} from '../services/skipcashService.js';

const createPaymentSchema = z.object({
  auditId: z.number().int().positive().nullable().optional(),
  customerName: z.string().trim().min(2, 'Customer name is required.').max(120),
  customerEmail: z.string().trim().email('Please provide a valid email address.').max(160),
  customerPhone: z
    .string()
    .trim()
    .min(8, 'Please provide a test phone number.')
    .max(25)
    .optional(),
});

const simulateStatusSchema = z.object({
  statusId: z.union([z.literal(1), z.literal(2), z.literal(4)]),
});

export function createPaymentsRouter({ db, config, paymentDependencies = {} }) {
  const router = express.Router();

  // GET /api/payments/config - Service pricing and integration mode (no secrets)
  router.get('/config', (_req, res) => {
    res.json({
      serviceName: config.skipcash.serviceName,
      amount: config.skipcash.extendedAuditPrice,
      currency: config.skipcash.currency,
      mode: config.skipcash.mode,
      hasCredentials: config.skipcash.hasCredentials,
      hasWebhookKey: Boolean(config.skipcash.webhookKey),
      sandboxEndpoint: `${config.skipcash.baseUrl}/api/v1/payments`,
    });
  });

  // GET /api/payments - List all payment orders
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const payments = db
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
      return res.json({ payments, mode: config.skipcash.mode });
    }),
  );

  // POST /api/payments/create - Initiate an Extended Audit payment order
  router.post(
    '/create',
    asyncHandler(async (req, res) => {
      const parsed = createPaymentSchema.safeParse(req.body);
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

      try {
        const result = await createExtendedAuditPayment(
          db,
          parsed.data,
          config.skipcash,
          paymentDependencies,
        );
        return res.status(201).json(result);
      } catch (err) {
        return res.status(err.statusCode || 502).json({
          error: err.message,
          code: err.code || 'PAYMENT_CREATE_ERROR',
          payment: err.payment || null,
        });
      }
    }),
  );

  // POST /api/payments/notification - Official SkipCash webhook receiver (verified & idempotent)
  router.post(
    '/notification',
    asyncHandler(async (req, res) => {
      const authHeader = req.get('Authorization') || req.get('authorization') || '';
      try {
        const result = processPaymentNotification(db, req.body, authHeader, config.skipcash);
        return res.status(200).json(result);
      } catch (err) {
        return res.status(err.statusCode || 400).json({
          error: err.message,
          code: err.code || 'NOTIFICATION_ERROR',
        });
      }
    }),
  );

  // POST /api/payments/:id/simulate - Clearly scoped helper for Simulated Payment Mode ONLY
  // Runs through the exact same idempotent processPaymentNotification handler
  router.post(
    '/:id/simulate',
    asyncHandler(async (req, res) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid payment ID.', code: 'INVALID_ID' });
      }

      const parsed = simulateStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'statusId must be 1 (Pending), 2 (Paid), or 4 (Failed).',
          code: 'VALIDATION_ERROR',
        });
      }

      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
      if (!payment) {
        return res.status(404).json({ error: 'Payment order not found.', code: 'NOT_FOUND' });
      }
      if (payment.mode !== 'simulated') {
        return res.status(403).json({
          error: 'Manual status simulation is strictly disabled for SkipCash sandbox payments. Use verified webhooks only.',
          code: 'SIMULATION_NOT_ALLOWED',
        });
      }

      const simulatedWebhookPayload = {
        PaymentId: payment.provider_reference,
        Amount: payment.amount,
        StatusId: parsed.data.statusId,
        TransactionId: payment.transaction_id,
        Custom1: payment.audit_id ? `audit_id:${payment.audit_id}` : 'extended_audit',
        VisaId: `SIM-VISA-${payment.id}`,
      };

      const result = processPaymentNotification(
        db,
        simulatedWebhookPayload,
        '',
        config.skipcash,
        { isSimulatedTrigger: true },
      );

      return res.status(200).json({
        ...result,
        simulatedWebhookPayload,
      });
    }),
  );

  // GET /api/payments/:id - Fetch a payment order and its webhook event log
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid payment ID.', code: 'INVALID_ID' });
      }

      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
      if (!payment) {
        return res.status(404).json({ error: 'Payment order not found.', code: 'NOT_FOUND' });
      }

      const events = db
        .prepare('SELECT * FROM payment_events WHERE payment_id = ? ORDER BY id DESC')
        .all(id);

      return res.json({ payment, events });
    }),
  );

  return router;
}
