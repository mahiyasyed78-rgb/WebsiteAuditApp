import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import { runWebsiteAudit } from '../services/auditService.js';
import {
  analyzeAuditFindings,
  dispatchAuditEvent,
  resolveUserId,
} from '../services/notificationService.js';

const createAuditSchema = z.object({
  url: z.string({ required_error: 'URL is required.' }).trim().min(1, 'URL is required.').max(2048),
});

export function createAuditsRouter({ db, config, auditDependencies = {}, notificationDependencies = {} }) {
  const router = express.Router();

  // POST /api/audits - Run a basic website metadata audit & dispatch notifications safely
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

      const userId = resolveUserId(req);
      let capturedHeaders = null;
      const startDedupe = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      // Trigger audit_started only for valid-format URLs (best effort — never blocks or fails audit)
      let startedNotified = false;
      const triggerStarted = async (targetUrl) => {
        if (startedNotified) return;
        startedNotified = true;
        await dispatchAuditEvent(
          db,
          config,
          {
            userId,
            eventType: 'audit_started',
            websiteUrl: targetUrl,
            dedupeSuffix: startDedupe,
          },
          notificationDependencies,
        ).catch(() => {});
      };

      try {
        if (/^https?:\/\//i.test(parsed.data.url)) {
          await triggerStarted(parsed.data.url);
        }

        const audit = await runWebsiteAudit(db, parsed.data.url, config.audit, {
          ...auditDependencies,
          onResponseHeaders: (hdrs) => {
            capturedHeaders = hdrs;
            if (typeof auditDependencies.onResponseHeaders === 'function') {
              auditDependencies.onResponseHeaders(hdrs);
            }
          },
        });

        // Wait until audit record is saved in SQLite before computing findings and notifying
        const findings = analyzeAuditFindings(audit, capturedHeaders);
        db.prepare('UPDATE audits SET findings_json = ? WHERE id = ?').run(
          JSON.stringify(findings),
          audit.id,
        );
        const websiteUrl = audit.final_url || audit.original_url;

        await dispatchAuditEvent(
          db,
          config,
          {
            userId,
            eventType: 'audit_completed',
            audit,
            websiteUrl,
            findings,
          },
          notificationDependencies,
        ).catch(() => {});

        if (findings.criticalIssues.length > 0) {
          await dispatchAuditEvent(
            db,
            config,
            {
              userId,
              eventType: 'critical_issue',
              audit,
              websiteUrl,
              findings,
            },
            notificationDependencies,
          ).catch(() => {});
        }

        if (findings.poorPerformance) {
          await dispatchAuditEvent(
            db,
            config,
            {
              userId,
              eventType: 'poor_performance',
              audit,
              websiteUrl,
              findings,
            },
            notificationDependencies,
          ).catch(() => {});
        }

        await dispatchAuditEvent(
          db,
          config,
          {
            userId,
            eventType: 'report_available',
            audit,
            websiteUrl,
            findings,
          },
          notificationDependencies,
        ).catch(() => {});

        return res.status(201).json({ audit, findings });
      } catch (err) {
        if (err.auditRecord) {
          await dispatchAuditEvent(
            db,
            config,
            {
              userId,
              eventType: 'audit_failed',
              audit: err.auditRecord,
              websiteUrl: err.auditRecord.original_url || parsed.data.url,
              errorMessage: err.message,
            },
            notificationDependencies,
          ).catch(() => {});
        }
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
        .prepare(`
          SELECT id, original_url, final_url, http_status, audit_status, error_message,
                 page_title, meta_description, canonical_url, first_h1, og_title, og_description, created_at
          FROM audits
          ORDER BY datetime(created_at) DESC, id DESC
          LIMIT 200
        `)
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

      const findings = audit.findings_json
        ? JSON.parse(audit.findings_json)
        : analyzeAuditFindings(audit);
      const publicAudit = { ...audit };
      delete publicAudit.findings_json;
      const leads = db
        .prepare('SELECT * FROM leads WHERE audit_id = ? ORDER BY id DESC')
        .all(id);
      const emails = db
        .prepare(`
          SELECT id, audit_id, lead_id, recipient, subject, status, provider_message_id, error_details, created_at, sent_at
          FROM email_history
          WHERE audit_id = ?
          ORDER BY id DESC
        `)
        .all(id);
      const payments = db
        .prepare('SELECT * FROM payments WHERE audit_id = ? ORDER BY id DESC')
        .all(id);

      return res.json({ audit: publicAudit, findings, leads, emails, payments });
    }),
  );

  return router;
}
