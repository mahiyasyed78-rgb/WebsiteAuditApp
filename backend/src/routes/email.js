import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  buildAuditCompletedEmail,
  buildAuditDescription,
  isEmailConfigured,
  parseSenderName,
  sendEmail,
} from '../services/emailService.js';
import {
  analyzeAuditFindings,
  getOrCreatePreferences,
  resolveUserId,
} from '../services/notificationService.js';

const noHeaderBreaks = (val) => !/[\r\n]/.test(val);

const previewEmailSchema = z.object({
  auditId: z.number().int().positive(),
  leadId: z.number().int().positive().nullable().optional(),
  leadName: z.string().trim().max(120).optional(),
  to: z.union([z.string().trim().email('Please provide a valid recipient email address.').max(160), z.literal('')]).optional(),
  subject: z.string().trim().max(200).refine(noHeaderBreaks, 'Email subject cannot contain line breaks.').optional(),
  description: z.string().trim().max(5000).optional(),
  body: z.string().trim().max(10000).optional(),
  heading: z.string().trim().max(160).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
});

const sendEmailSchema = z.object({
  auditId: z.number().int().positive(),
  leadId: z.number().int().positive().nullable().optional(),
  leadName: z.string().trim().max(120).optional(),
  to: z.string().trim().email('Please provide a valid recipient email address.').max(160),
  subject: z
    .string()
    .trim()
    .min(1, 'Email subject is required.')
    .max(200)
    .refine(noHeaderBreaks, 'Email subject cannot contain line breaks.'),
  description: z.string().trim().min(1, 'Email description is required.').max(5000),
  body: z.string().trim().max(10000).optional(),
  heading: z.string().trim().max(160).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
});

function loadAuditEmailContext(db, config, auditId) {
  const audit = db.prepare('SELECT * FROM audits WHERE id = ?').get(auditId);
  if (!audit) {
    return { error: { status: 404, code: 'AUDIT_NOT_FOUND', message: 'Audit record not found.' } };
  }
  if (audit.audit_status !== 'success') {
    return {
      error: {
        status: 400,
        code: 'AUDIT_NOT_COMPLETE',
        message: 'Only completed audits can generate email reports.',
      },
    };
  }

  let findings;
  try {
    findings = audit.findings_json ? JSON.parse(audit.findings_json) : analyzeAuditFindings(audit);
  } catch {
    findings = analyzeAuditFindings(audit);
  }

  const websiteUrl = audit.final_url || audit.original_url;
  let hostname = websiteUrl;
  try {
    hostname = new URL(websiteUrl).hostname;
  } catch {
    // keep raw URL
  }
  const websiteName = audit.page_title?.trim() || hostname;
  const frontendBase = (config.frontendOrigin || 'http://localhost:5173').replace(/\/+$/, '');
  const senderName = parseSenderName(config.email?.from);
  const contactEmail = config.email?.user || '';

  return {
    audit,
    findings,
    websiteUrl,
    websiteName,
    reportUrl: `${frontendBase}/audits/${audit.id}`,
    completedAt: audit.created_at,
    senderName,
    contactEmail,
  };
}

export function createEmailRouter({ db, config, notificationDependencies = {} }) {
  const router = express.Router();

  // POST /api/email/preview - Generate exact responsive HTML & plain-text email preview WITHOUT sending
  router.post(
    '/preview',
    asyncHandler(async (req, res) => {
      const parsed = previewEmailSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid email preview request.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      const ctx = loadAuditEmailContext(db, config, parsed.data.auditId);
      if (ctx.error) {
        return res.status(ctx.error.status).json({
          error: ctx.error.message,
          code: ctx.error.code,
        });
      }

      let lead = null;
      if (parsed.data.leadId) {
        lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(parsed.data.leadId) || null;
      }

      const prefs = getOrCreatePreferences(db, resolveUserId(req));
      const effectiveLeadName = parsed.data.leadName || lead?.name || '';
      const effectiveTo =
        parsed.data.to !== undefined ? parsed.data.to : (lead?.email || prefs.email_address || '');

      const defaultDescription = buildAuditDescription(ctx.findings, ctx.websiteName);
      const email = buildAuditCompletedEmail({
        audit: ctx.audit,
        websiteName: ctx.websiteName,
        websiteUrl: ctx.websiteUrl,
        completedAt: ctx.completedAt,
        scores: ctx.findings,
        securityFindings: ctx.findings.securityFindings,
        issues: ctx.findings.issues,
        recommendations: ctx.findings.recommendations,
        reportUrl: ctx.reportUrl,
        description: parsed.data.description ?? defaultDescription,
        body: parsed.data.body ?? '',
        subject: parsed.data.subject || undefined,
        leadName: effectiveLeadName,
        senderName: ctx.senderName,
        contactEmail: ctx.contactEmail,
        heading: parsed.data.heading || 'Website Audit Completed',
        ctaLabel: parsed.data.ctaLabel || 'View Full Report',
      });

      return res.json({
        preview: {
          auditId: ctx.audit.id,
          leadId: lead?.id || null,
          leadName: effectiveLeadName,
          to: effectiveTo,
          from: config.email?.from || '',
          senderName: ctx.senderName,
          contactEmail: ctx.contactEmail,
          emailConfigured: isEmailConfigured(config.email),
          heading: parsed.data.heading || 'Website Audit Completed',
          subject: email.subject,
          defaultSubject: `Website Audit Report: ${ctx.websiteName}`,
          description: email.description,
          defaultDescription,
          body: email.body,
          html: email.html,
          text: email.text,
          websiteName: ctx.websiteName,
          originalUrl: ctx.audit.original_url,
          websiteUrl: ctx.websiteUrl,
          httpStatus: ctx.audit.http_status,
          pageTitle: ctx.audit.page_title,
          metaDescription: ctx.audit.meta_description,
          canonicalUrl: ctx.audit.canonical_url,
          firstH1: ctx.audit.first_h1,
          ogTitle: ctx.audit.og_title,
          ogDescription: ctx.audit.og_description,
          overallScore: ctx.findings.overallScore,
          seoScore: ctx.findings.seoScore,
          securityScore: ctx.findings.securityScore,
          performanceScore: ctx.findings.performanceScore,
          accessibilityScore: ctx.findings.accessibilityScore,
          issues: ctx.findings.issues,
          securityFindings: ctx.findings.securityFindings,
          recommendations: ctx.findings.recommendations,
          reportUrl: ctx.reportUrl,
          completedAt: ctx.completedAt,
        },
      });
    }),
  );

  // POST /api/email/send - Persist email_history record and send exact reviewed email via SMTP
  router.post(
    '/send',
    asyncHandler(async (req, res) => {
      const parsed = sendEmailSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid email send request.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      if (!isEmailConfigured(config.email)) {
        return res.status(503).json({
          error:
            'SMTP credentials (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASSWORD, EMAIL_FROM) are not configured in backend/.env.',
          code: 'EMAIL_NOT_CONFIGURED',
        });
      }

      const headerIdem = (req.get('Idempotency-Key') || req.get('idempotency-key') || '').trim();
      const idempotencyKey = parsed.data.idempotencyKey || headerIdem || null;

      // Prevent duplicate email sends
      if (idempotencyKey) {
        const existing = db
          .prepare('SELECT * FROM email_history WHERE idempotency_key = ?')
          .get(idempotencyKey);
        if (existing) {
          return res.status(200).json({
            duplicate: true,
            sent: existing.status === 'sent',
            email: existing,
            message: 'Duplicate email submission prevented. Returned existing email record.',
          });
        }
      }

      const ctx = loadAuditEmailContext(db, config, parsed.data.auditId);
      if (ctx.error) {
        return res.status(ctx.error.status).json({
          error: ctx.error.message,
          code: ctx.error.code,
        });
      }

      // Resolve or create lead when lead name is provided
      let leadId = parsed.data.leadId || null;
      let leadName = parsed.data.leadName || '';
      if (leadId) {
        const existingLead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!existingLead) {
          return res.status(404).json({ error: 'Referenced lead not found.', code: 'LEAD_NOT_FOUND' });
        }
        leadName = leadName || existingLead.name;
      } else if (leadName) {
        const insertedLead = db
          .prepare('INSERT INTO leads (audit_id, name, email) VALUES (?, ?, ?)')
          .run(ctx.audit.id, leadName, parsed.data.to);
        leadId = Number(insertedLead.lastInsertRowid);
      }

      // Build the EXACT same HTML & plain text shown in the preview
      const emailPayload = buildAuditCompletedEmail({
        audit: ctx.audit,
        websiteName: ctx.websiteName,
        websiteUrl: ctx.websiteUrl,
        completedAt: ctx.completedAt,
        scores: ctx.findings,
        securityFindings: ctx.findings.securityFindings,
        issues: ctx.findings.issues,
        recommendations: ctx.findings.recommendations,
        reportUrl: ctx.reportUrl,
        description: parsed.data.description,
        body: parsed.data.body || '',
        subject: parsed.data.subject,
        leadName,
        senderName: ctx.senderName,
        contactEmail: ctx.contactEmail,
        heading: parsed.data.heading || 'Website Audit Completed',
        ctaLabel: parsed.data.ctaLabel || 'View Full Report',
      });

      // Insert as pending first so SMTP failures are always audited in SQLite
      const insertResult = db
        .prepare(`
          INSERT INTO email_history (
            audit_id, lead_id, recipient, subject, description, body_html, body_text,
            status, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
        `)
        .run(
          ctx.audit.id,
          leadId,
          parsed.data.to,
          emailPayload.subject,
          emailPayload.description,
          emailPayload.html,
          emailPayload.text,
          idempotencyKey,
        );
      const emailHistoryId = Number(insertResult.lastInsertRowid);
      const userId = resolveUserId(req);

      try {
        const sent = await sendEmail(
          config.email,
          {
            to: parsed.data.to,
            subject: emailPayload.subject,
            html: emailPayload.html,
            text: emailPayload.text,
          },
          notificationDependencies.email || {},
        );

        db.prepare(`
          UPDATE email_history
          SET status = 'sent',
              provider_message_id = ?,
              sent_at = datetime('now')
          WHERE id = ?
        `).run(sent.messageId, emailHistoryId);

        db.prepare(`
          INSERT INTO notification_logs (
            user_id, audit_id, channel, event_type, event_key, recipient, status, provider_message_id
          ) VALUES (?, ?, 'email', 'audit_report_manual', ?, ?, 'sent', ?)
        `).run(userId, ctx.audit.id, `email-history-${emailHistoryId}-${crypto.randomUUID()}`, sent.recipient, sent.messageId);
        db.prepare("UPDATE notification_preferences SET last_email_sent_at = datetime('now'), updated_at = datetime('now') WHERE user_id = ?").run(userId);

        const saved = db.prepare('SELECT * FROM email_history WHERE id = ?').get(emailHistoryId);
        return res.status(201).json({
          sent: true,
          duplicate: false,
          recipient: sent.recipient,
          messageId: sent.messageId,
          email: saved,
          message: `Email sent successfully to ${sent.recipient}.`,
        });
      } catch (err) {
        db.prepare(`
          UPDATE email_history
          SET status = 'failed',
              error_details = ?
          WHERE id = ?
        `).run(err.message, emailHistoryId);

        db.prepare(`
          INSERT INTO notification_logs (
            user_id, audit_id, channel, event_type, event_key, recipient, status, error_message
          ) VALUES (?, ?, 'email', 'audit_report_manual', ?, ?, 'failed', ?)
        `).run(userId, ctx.audit.id, `email-history-fail-${emailHistoryId}-${crypto.randomUUID()}`, parsed.data.to, err.message);

        const failedRecord = db.prepare('SELECT * FROM email_history WHERE id = ?').get(emailHistoryId);
        return res.status(err.statusCode || 502).json({
          error: err.message,
          code: err.code || 'EMAIL_SEND_FAILED',
          sent: false,
          email: failedRecord,
        });
      }
    }),
  );

  // GET /api/email/history - Retrieve persisted email history from SQLite
  router.get(
    '/history',
    asyncHandler(async (req, res) => {
      const statusFilter = String(req.query.status || '').trim().toLowerCase();
      const validStatuses = new Set(['pending', 'sent', 'failed']);

      let sql = `
        SELECT
          e.id, e.audit_id, e.lead_id, e.recipient, e.subject, e.description,
          e.status, e.provider_message_id, e.error_details, e.created_at, e.sent_at,
          a.original_url AS audit_original_url,
          a.final_url AS audit_final_url,
          l.name AS lead_name
        FROM email_history e
        LEFT JOIN audits a ON a.id = e.audit_id
        LEFT JOIN leads l ON l.id = e.lead_id
      `;
      const params = [];
      if (validStatuses.has(statusFilter)) {
        sql += ' WHERE e.status = ?';
        params.push(statusFilter);
      }
      sql += ' ORDER BY datetime(e.created_at) DESC, e.id DESC LIMIT 200';

      const emails = db.prepare(sql).all(...params);
      return res.json({ emails });
    }),
  );

  // GET /api/email/:id - Retrieve a single email record with complete HTML and text body
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid email ID.', code: 'INVALID_ID' });
      }

      const email = db
        .prepare(`
          SELECT
            e.*,
            a.original_url AS audit_original_url,
            a.final_url AS audit_final_url,
            a.page_title AS audit_page_title,
            l.name AS lead_name
          FROM email_history e
          LEFT JOIN audits a ON a.id = e.audit_id
          LEFT JOIN leads l ON l.id = e.lead_id
          WHERE e.id = ?
        `)
        .get(id);

      if (!email) {
        return res.status(404).json({ error: 'Email record not found.', code: 'NOT_FOUND' });
      }

      return res.json({ email });
    }),
  );

  return router;
}
