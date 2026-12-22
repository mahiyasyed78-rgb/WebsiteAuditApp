import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import { sendWhatsAppFollowup, buildProviderRequestPayload } from '../services/whatsappService.js';

const sendWhatsAppSchema = z
  .object({
    leadId: z.number().int().positive().optional(),
    auditId: z.number().int().positive().nullable().optional(),
    name: z.string().trim().min(2).max(120).optional(),
    testPhone: z.string().trim().min(8).max(25).optional(),
    whatsappConsent: z.boolean().optional(),
    messageBody: z.string().trim().max(4096).optional(),
  })
  .refine(
    (data) => Boolean(data.leadId || (data.name && data.testPhone)),
    'Provide either leadId or both name and testPhone.',
  );

export function createWhatsAppRouter({ db, config, whatsappDependencies = {} }) {
  const router = express.Router();

  // GET /api/whatsapp/status - Show current mode & provider without leaking credentials
  router.get('/status', (_req, res) => {
    const samplePayload = buildProviderRequestPayload(
      '<TEST_RECIPIENT_DIGITS>',
      'Hello! Here is a summary of your basic website metadata inspection.',
      config.whatsapp,
    );
    res.json({
      mode: config.whatsapp.mode,
      provider: config.whatsapp.provider,
      hasCredentials: config.whatsapp.hasCredentials,
      apiVersion: config.whatsapp.apiVersion,
      hasApprovedTestRecipient: Boolean(config.whatsapp.approvedTestRecipient),
      apiRequestStructure: samplePayload,
    });
  });

  // POST /api/whatsapp/send - Send ONE follow-up message (consent required)
  router.post(
    '/send',
    asyncHandler(async (req, res) => {
      const parsed = sendWhatsAppSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid WhatsApp request.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      const { leadId, auditId, name, testPhone, whatsappConsent, messageBody } = parsed.data;
      let lead;

      if (leadId) {
        lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!lead) {
          return res.status(404).json({ error: 'Lead not found.', code: 'LEAD_NOT_FOUND' });
        }
        // Require explicit consent checkbox either previously stored or explicitly confirmed now
        if (whatsappConsent === false) {
          return res.status(400).json({
            error: 'Explicit WhatsApp consent is required before sending a message.',
            code: 'CONSENT_REQUIRED',
          });
        }
      } else {
        // Explicit consent check BEFORE even creating the lead for sending
        if (whatsappConsent !== true) {
          return res.status(400).json({
            error: 'Explicit WhatsApp consent checkbox must be checked before sending a message.',
            code: 'CONSENT_REQUIRED',
          });
        }
        const digits = String(testPhone || '').replace(/[^\d]/g, '');
        if (digits.length < 8 || digits.length > 15) {
          return res.status(400).json({
            error: 'Phone number must contain 8 to 15 digits in international format.',
            code: 'INVALID_PHONE',
          });
        }
        if (auditId) {
          const auditExists = db.prepare('SELECT id FROM audits WHERE id = ?').get(auditId);
          if (!auditExists) {
            return res.status(404).json({ error: 'Referenced audit not found.', code: 'AUDIT_NOT_FOUND' });
          }
        }
        const insertLead = db
          .prepare(`
            INSERT INTO leads (audit_id, name, test_phone, whatsapp_consent, consent_recorded_at)
            VALUES (?, ?, ?, 1, ?)
          `)
          .run(auditId || null, name, testPhone, new Date().toISOString());
        lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(insertLead.lastInsertRowid));
      }

      const linkedAuditId = auditId || lead.audit_id || null;
      const audit = linkedAuditId
        ? db.prepare('SELECT * FROM audits WHERE id = ?').get(linkedAuditId)
        : null;

      try {
        const result = await sendWhatsAppFollowup(
          db,
          { lead, audit, messageBody },
          config.whatsapp,
          whatsappDependencies,
        );
        const statusCode = result.attempt.status === 'failed' ? 502 : 201;
        return res.status(statusCode).json({
          ...result,
          ...(result.attempt.status === 'failed' ? { error: result.note } : {}),
          lead,
        });
      } catch (err) {
        return res.status(err.statusCode || 400).json({
          error: err.message,
          code: err.code || 'WHATSAPP_SEND_ERROR',
        });
      }
    }),
  );

  // GET /api/whatsapp/history - List all message attempts
  router.get(
    '/history',
    asyncHandler(async (_req, res) => {
      const attempts = db
        .prepare(`
          SELECT
            m.*,
            l.name AS lead_name,
            l.test_phone AS lead_phone,
            l.whatsapp_consent AS lead_consent,
            a.original_url AS audit_url
          FROM message_attempts m
          JOIN leads l ON l.id = m.lead_id
          LEFT JOIN audits a ON a.id = m.audit_id
          ORDER BY datetime(m.created_at) DESC, m.id DESC
          LIMIT 200
        `)
        .all();
      return res.json({ attempts, mode: config.whatsapp.mode });
    }),
  );

  return router;
}
