import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import { runWebsiteAudit } from '../services/auditService.js';

const createAuditSchema = z.object({
  url: z.string({ required_error: 'URL is required.' }).trim().min(1, 'URL is required.').max(2048),
});

export function createAuditsRouter({ db, config, auditDependencies = {} }) {
  const router = express.Router();

  // POST /api/audits - Run a basic website metadata audit
  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const parsed = createAuditSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid audit request.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      try {
        const audit = await runWebsiteAudit(db, parsed.data.url, config.audit, auditDependencies);
        return res.status(201).json({ audit });
      } catch (err) {
        const statusCode = err.statusCode || 502;
        return res.status(statusCode).json({
          error: err.message,
          code: err.code || 'AUDIT_FAILED',
          audit: err.auditRecord || null,
        });
      }
    }),
  );

  // GET /api/audits - List audit history (newest first)
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const audits = db
        .prepare('SELECT * FROM audits ORDER BY datetime(created_at) DESC, id DESC LIMIT 200')
        .all();
      return res.json({ audits });
    }),
  );

  // GET /api/audits/:id - Get full details for a specific audit
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid audit ID.', code: 'INVALID_ID' });
      }

      const audit = db.prepare('SELECT * FROM audits WHERE id = ?').get(id);
      if (!audit) {
        return res.status(404).json({ error: 'Audit record not found.', code: 'NOT_FOUND' });
      }

      const leads = db
        .prepare('SELECT * FROM leads WHERE audit_id = ? ORDER BY id DESC')
        .all(id);
      const messages = db
        .prepare('SELECT * FROM message_attempts WHERE audit_id = ? ORDER BY id DESC')
        .all(id);
      const payments = db
        .prepare('SELECT * FROM payments WHERE audit_id = ? ORDER BY id DESC')
        .all(id);

      return res.json({ audit, leads, messages, payments });
    }),
  );

  return router;
}
