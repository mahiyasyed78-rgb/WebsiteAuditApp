import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  buildAuditCompletedEmail,
  buildAuditDescription,
  buildSimpleStatusEmail,
  isEmailConfigured,
  sendEmail,
} from '../services/emailService.js';
import {
  analyzeAuditFindings,
  getOrCreatePreferences,
  resolveUserId,
  serializePreferences,
  updatePreferences,
} from '../services/notificationService.js';

const updatePreferencesSchema = z.object({
  emailAddress: z
    .union([z.string().trim().email('Please provide a valid email address.').max(160), z.literal(''), z.null()])
    .optional(),
  emailEnabled: z.boolean().optional(),
  triggers: z
    .object({
      auditStarted: z.boolean().optional(),
      auditCompleted: z.boolean().optional(),
      auditFailed: z.boolean().optional(),
      criticalIssues: z.boolean().optional(),
      poorPerformance: z.boolean().optional(),
      reportAvailable: z.boolean().optional(),
    })
    .optional(),
});

const testEmailSchema = z.object({
  emailAddress: z.string().trim().email('Please provide a valid email address.').max(160).optional(),
});

const auditEmailDraftSchema = z.object({
  auditId: z.number().int().positive(),
});

const auditEmailSendSchema = z.object({
  auditId: z.number().int().positive(),
  to: z.string().trim().email('Please provide a valid recipient email address.').max(160),
  subject: z
    .string()
    .trim()
    .min(1, 'Email subject is required.')
    .max(200)
    .refine((subject) => !/[\r\n]/.test(subject), 'Email subject cannot contain line breaks.'),
  description: z.string().trim().min(1, 'Email description is required.').max(5000),
});

function getAuditEmailData(db, config, auditId) {
  const audit = db.prepare('SELECT * FROM audits WHERE id = ?').get(auditId);
  if (!audit) {
    return { error: { status: 404, code: 'AUDIT_NOT_FOUND', message: 'Audit record not found.' } };
  }
  if (audit.audit_status !== 'success') {
    return { error: { status: 400, code: 'AUDIT_NOT_COMPLETE', message: 'Only completed audits can be emailed.' } };
  }

  const findings = audit.findings_json
    ? JSON.parse(audit.findings_json)
    : analyzeAuditFindings(audit);
  const websiteUrl = audit.final_url || audit.original_url;
  const websiteName = audit.page_title?.trim() || new URL(websiteUrl).hostname;
  const frontendBase = (config.frontendOrigin || 'http://localhost:5173').replace(/\/+$/, '');

  return {
    audit,
    findings,
    websiteUrl,
    websiteName,
    reportUrl: `${frontendBase}/audits/${audit.id}`,
    completedAt: audit.created_at,
  };
}

function createRateLimiter({ maxRequests, windowMs }) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = `${req.ip || 'local'}:${resolveUserId(req)}:${req.path}`;
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({
        error: 'Too many notification requests. Please wait a moment and try again.',
        code: 'RATE_LIMITED',
      });
    }
    bucket.count += 1;
    return next();
  };
}

export function createNotificationsRouter({ db, config, notificationDependencies = {} }) {
  const router = express.Router();
  const actionLimiter = createRateLimiter({ maxRequests: 15, windowMs: 60_000 });
  const testLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });

  // GET /api/notifications/preferences - Load current user's email notification preferences and logs
  router.get(
    '/preferences',
    asyncHandler(async (req, res) => {
      const userId = resolveUserId(req);
      const prefs = getOrCreatePreferences(db, userId);
      const logs = db
        .prepare(`
          SELECT id, audit_id, channel, event_type, recipient, status, provider_message_id, error_message, created_at
          FROM notification_logs
          WHERE user_id = ?
          ORDER BY datetime(created_at) DESC, id DESC
          LIMIT 25
        `)
        .all(userId);

      return res.json({
        preferences: serializePreferences(prefs, config),
        logs,
      });
    }),
  );

  // PUT /api/notifications/preferences - Save email notification preferences
  router.put(
    '/preferences',
    actionLimiter,
    asyncHandler(async (req, res) => {
      const parsed = updatePreferencesSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid notification preferences.',
          code: 'VALIDATION_ERROR',
          details: parsed.error.issues,
        });
      }

      const userId = resolveUserId(req);
      const current = getOrCreatePreferences(db, userId);

      const effectiveEmail =
        parsed.data.emailAddress !== undefined
          ? String(parsed.data.emailAddress || '').trim()
          : current.email_address;
      if (parsed.data.emailEnabled === true && !effectiveEmail) {
        return res.status(400).json({
          error: 'Please enter a valid email address before enabling email notifications.',
          code: 'EMAIL_REQUIRED',
        });
      }

      const updated = updatePreferences(db, userId, parsed.data);
      return res.json({
        preferences: serializePreferences(updated, config),
        message: 'Notification preferences saved.',
      });
    }),
  );

  // POST /api/notifications/email/test - Send real SMTP test email
  router.post(
    '/email/test',
    testLimiter,
    asyncHandler(async (req, res) => {
      const parsed = testEmailSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid email address.',
          code: 'VALIDATION_ERROR',
        });
      }

      if (!isEmailConfigured(config.email)) {
        return res.status(503).json({
          error: 'SMTP credentials (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASSWORD, EMAIL_FROM) are not configured in backend/.env.',
          code: 'EMAIL_NOT_CONFIGURED',
        });
      }

      const userId = resolveUserId(req);
      const prefs = getOrCreatePreferences(db, userId);
      const recipient = parsed.data.emailAddress || prefs.email_address;

      if (!recipient) {
        return res.status(400).json({
          error: 'Please enter an email address before sending a test email.',
          code: 'EMAIL_REQUIRED',
        });
      }

      const frontendBase = (config.frontendOrigin || 'http://localhost:5173').replace(/\/+$/, '');
      const html = buildSimpleStatusEmail({
        heading: 'Test Email Notification',
        message: 'Your WebsiteAuditApp SMTP email configuration is working properly.',
        details: [
          ['Recipient', recipient],
          ['SMTP Host', config.email.host],
          ['Sent At', new Date().toISOString()],
        ],
        ctaLabel: 'Open Notification Settings',
        ctaUrl: `${frontendBase}/notifications`,
      });

      const sent = await sendEmail(
        config.email,
        {
          to: recipient,
          subject: 'WebsiteAuditApp — Test Email Notification',
          html,
          text: `Your WebsiteAuditApp SMTP email notification test succeeded at ${new Date().toISOString()}.`,
        },
        notificationDependencies.email || {},
      );

      db.prepare("UPDATE notification_preferences SET last_email_sent_at = datetime('now'), updated_at = datetime('now') WHERE user_id = ?").run(userId);
      db.prepare(`
        INSERT INTO notification_logs (
          user_id, audit_id, channel, event_type, event_key, recipient, status, provider_message_id
        ) VALUES (?, NULL, 'email', 'test', ?, ?, 'sent', ?)
      `).run(userId, `test-email-${crypto.randomUUID()}`, recipient, sent.messageId);

      return res.status(200).json({
        sent: true,
        messageId: sent.messageId,
        recipient,
        message: `Test email sent to ${recipient}.`,
      });
    }),
  );

  router.post(
    '/email/audit-draft',
    actionLimiter,
    asyncHandler(async (req, res) => {
      const parsed = auditEmailDraftSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid audit email draft request.',
          code: 'VALIDATION_ERROR',
        });
      }

      const emailData = getAuditEmailData(db, config, parsed.data.auditId);
      if (emailData.error) {
        return res.status(emailData.error.status).json({
          error: emailData.error.message,
          code: emailData.error.code,
        });
      }

      const { audit, findings, websiteName, websiteUrl, reportUrl, completedAt } = emailData;
      const draft = buildAuditCompletedEmail({
        websiteName,
        websiteUrl,
        completedAt,
        scores: findings,
        securityFindings: findings.securityFindings,
        issues: findings.issues,
        recommendations: findings.recommendations,
        reportUrl,
      });
      const prefs = getOrCreatePreferences(db, resolveUserId(req));

      return res.json({
        draft: {
          auditId: audit.id,
          to: prefs.email_address || '',
          from: config.email?.from || '',
          emailConfigured: isEmailConfigured(config.email),
          subject: draft.subject,
          greeting: 'Hello,',
          websiteName,
          websiteUrl,
          httpStatus: findings.httpStatus,
          overallScore: findings.overallScore,
          seoScore: findings.seoScore,
          performanceScore: findings.performanceScore,
          accessibilityScore: findings.accessibilityScore,
          securityScore: findings.securityScore,
          description: buildAuditDescription(findings),
          issues: findings.issues,
          securityFindings: findings.securityFindings,
          recommendations: findings.recommendations,
          reportUrl,
          completedAt,
        },
      });
    }),
  );

  router.post(
    '/email/audit-send',
    actionLimiter,
    asyncHandler(async (req, res) => {
      const parsed = auditEmailSendSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid audit email.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isEmailConfigured(config.email)) {
        return res.status(503).json({
          error: 'SMTP credentials (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASSWORD, EMAIL_FROM) are not configured in backend/.env.',
          code: 'EMAIL_NOT_CONFIGURED',
        });
      }

      const emailData = getAuditEmailData(db, config, parsed.data.auditId);
      if (emailData.error) {
        return res.status(emailData.error.status).json({
          error: emailData.error.message,
          code: emailData.error.code,
        });
      }

      const { audit, findings, websiteName, websiteUrl, reportUrl, completedAt } = emailData;
      const email = buildAuditCompletedEmail({
        websiteName,
        websiteUrl,
        completedAt,
        scores: findings,
        securityFindings: findings.securityFindings,
        issues: findings.issues,
        recommendations: findings.recommendations,
        reportUrl,
        subject: parsed.data.subject,
        description: parsed.data.description,
      });
      const sent = await sendEmail(
        config.email,
        { to: parsed.data.to, ...email },
        notificationDependencies.email || {},
      );

      const userId = resolveUserId(req);
      db.prepare(`
        INSERT INTO notification_logs (
          user_id, audit_id, channel, event_type, event_key, recipient, status, provider_message_id
        ) VALUES (?, ?, 'email', 'audit_report_manual', ?, ?, 'sent', ?)
      `).run(userId, audit.id, `audit-email-${crypto.randomUUID()}`, sent.recipient, sent.messageId);
      db.prepare("UPDATE notification_preferences SET last_email_sent_at = datetime('now'), updated_at = datetime('now') WHERE user_id = ?").run(userId);

      return res.json({
        sent: true,
        recipient: sent.recipient,
        messageId: sent.messageId,
        message: `Audit report email sent to ${sent.recipient}.`,
      });
    }),
  );

  return router;
}
