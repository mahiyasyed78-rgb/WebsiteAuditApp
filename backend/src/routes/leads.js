import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';

const createLeadSchema = z.object({
  auditId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2, 'Lead name must be at least 2 characters.').max(120),
  testPhone: z
    .string()
    .trim()
    .min(8, 'Please enter a valid test phone number (8–15 digits).')
    .max(25)
    .refine((val) => {
      const digits = val.replace(/[^\d]/g, '');
      return digits.length >= 8 && digits.length <= 15;
    }, 'Phone number must contain 8 to 15 digits.'),
  whatsappConsent: z.boolean().default(false),
});

export function createLeadsRouter({ db }) {
  const router = express.Router();

  // POST /api/leads - Save a lead with explicit consent flag
  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const parsed = createLeadSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid lead details.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      const { auditId, name, testPhone, whatsappConsent } = parsed.data;
      if (auditId) {
        const auditExists = db.prepare('SELECT id FROM audits WHERE id = ?').get(auditId);
        if (!auditExists) {
          return res.status(404).json({ error: 'Referenced audit was not found.', code: 'AUDIT_NOT_FOUND' });
        }
      }

      const consentRecordedAt = whatsappConsent ? new Date().toISOString() : null;
      const result = db
        .prepare(`
          INSERT INTO leads (audit_id, name, test_phone, whatsapp_consent, consent_recorded_at)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(auditId || null, name, testPhone, whatsappConsent ? 1 : 0, consentRecordedAt);

      const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(result.lastInsertRowid));
      return res.status(201).json({ lead });
    }),
  );

  // GET /api/leads - List saved leads
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const leads = db
        .prepare(`
          SELECT l.*, a.original_url AS audit_url
          FROM leads l
          LEFT JOIN audits a ON a.id = l.audit_id
          ORDER BY datetime(l.created_at) DESC, l.id DESC
          LIMIT 200
        `)
        .all();
      return res.json({ leads });
    }),
  );

  return router;
}
