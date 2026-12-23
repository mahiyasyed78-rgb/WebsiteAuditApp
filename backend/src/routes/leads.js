import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';

const createLeadSchema = z.object({
  auditId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2, 'Lead name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Please provide a valid email address.').max(160),
});

export function createLeadsRouter({ db }) {
  const router = express.Router();

  // POST /api/leads - Save a fictional/test lead associated with an audit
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

      const { auditId, name, email } = parsed.data;
      if (auditId) {
        const auditExists = db.prepare('SELECT id FROM audits WHERE id = ?').get(auditId);
        if (!auditExists) {
          return res.status(404).json({ error: 'Referenced audit was not found.', code: 'AUDIT_NOT_FOUND' });
        }
      }

      const result = db
        .prepare(`
          INSERT INTO leads (audit_id, name, email)
          VALUES (?, ?, ?)
        `)
        .run(auditId || null, name, email);

      const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(result.lastInsertRowid));
      return res.status(201).json({ lead });
    }),
  );

  // GET /api/leads - List saved leads with linked audit URL
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const leads = db
        .prepare(`
          SELECT l.*, a.original_url AS audit_url, a.final_url AS audit_final_url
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
