import crypto from 'node:crypto';
import {
  buildAuditCompletedEmail,
  buildAuditFailedEmail,
  buildCriticalIssueEmail,
  buildSimpleStatusEmail,
  isEmailConfigured,
  sendEmail,
} from './emailService.js';

const DEFAULT_USER_ID = 'default';

function logNotification(level, event, details = {}) {
  const entry = {
    scope: 'notifications',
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

export function resolveUserId(req) {
  if (req?.user?.id) return String(req.user.id).trim();
  const headerUser = req?.get?.('X-User-Id') || req?.get?.('x-user-id');
  if (headerUser && /^[A-Za-z0-9_-]{1,64}$/.test(headerUser.trim())) {
    return headerUser.trim();
  }
  return DEFAULT_USER_ID;
}

/**
 * Retrieves (or initializes) a single preference record per user without creating duplicates.
 */
export function getOrCreatePreferences(db, userId = DEFAULT_USER_ID) {
  const existing = db
    .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
    .get(userId);
  if (existing) return existing;

  db.prepare(`
    INSERT OR IGNORE INTO notification_preferences (user_id)
    VALUES (?)
  `).run(userId);

  return db
    .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
    .get(userId);
}

/**
 * Serializes preference row for safe API output (never exposes SMTP credentials).
 */
export function serializePreferences(row, config) {
  return {
    userId: row.user_id,
    emailAddress: row.email_address || '',
    emailEnabled: Boolean(row.email_enabled),
    triggers: {
      auditStarted: Boolean(row.notify_audit_started),
      auditCompleted: Boolean(row.notify_audit_completed),
      auditFailed: Boolean(row.notify_audit_failed),
      criticalIssues: Boolean(row.notify_critical_issues),
      poorPerformance: Boolean(row.notify_poor_performance),
      reportAvailable: Boolean(row.notify_report_available),
    },
    lastEmailSentAt: row.last_email_sent_at || null,
    providerStatus: {
      emailConfigured: isEmailConfigured(config?.email),
      emailHost: config?.email?.host || null,
      emailFrom: config?.email?.from || null,
    },
    updatedAt: row.updated_at,
  };
}

/**
 * Updates user email notification preferences without storing secrets.
 */
export function updatePreferences(db, userId, input) {
  const current = getOrCreatePreferences(db, userId);

  const emailAddress =
    input.emailAddress !== undefined
      ? (String(input.emailAddress || '').trim() || null)
      : current.email_address;
  const emailEnabled =
    input.emailEnabled !== undefined ? (input.emailEnabled ? 1 : 0) : current.email_enabled;

  const notifyAuditStarted =
    input.triggers?.auditStarted !== undefined
      ? input.triggers.auditStarted
        ? 1
        : 0
      : current.notify_audit_started;
  const notifyAuditCompleted =
    input.triggers?.auditCompleted !== undefined
      ? input.triggers.auditCompleted
        ? 1
        : 0
      : current.notify_audit_completed;
  const notifyAuditFailed =
    input.triggers?.auditFailed !== undefined
      ? input.triggers.auditFailed
        ? 1
        : 0
      : current.notify_audit_failed;
  const notifyCriticalIssues =
    input.triggers?.criticalIssues !== undefined
      ? input.triggers.criticalIssues
        ? 1
        : 0
      : current.notify_critical_issues;
  const notifyPoorPerformance =
    input.triggers?.poorPerformance !== undefined
      ? input.triggers.poorPerformance
        ? 1
        : 0
      : current.notify_poor_performance;
  const notifyReportAvailable =
    input.triggers?.reportAvailable !== undefined
      ? input.triggers.reportAvailable
        ? 1
        : 0
      : current.notify_report_available;

  db.prepare(`
    UPDATE notification_preferences
    SET email_address = ?,
        email_enabled = ?,
        notify_audit_started = ?,
        notify_audit_completed = ?,
        notify_audit_failed = ?,
        notify_critical_issues = ?,
        notify_poor_performance = ?,
        notify_report_available = ?,
        updated_at = datetime('now')
    WHERE user_id = ?
  `).run(
    emailAddress,
    emailEnabled,
    notifyAuditStarted,
    notifyAuditCompleted,
    notifyAuditFailed,
    notifyCriticalIssues,
    notifyPoorPerformance,
    notifyReportAvailable,
    userId,
  );

  return db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(userId);
}

/**
 * Evaluates real audit metadata and optional HTTP response headers to produce
 * transparent scores, detected issues, security findings, and recommendations.
 * Never fabricates Lighthouse performance or accessibility scores.
 */
export function analyzeAuditFindings(audit, responseHeaders = null, extras = {}) {
  const issues = [];
  const criticalIssues = [];
  const securityFindings = [];
  const recommendations = [];

  const finalUrl = audit?.final_url || audit?.original_url || '';
  const httpStatus = audit?.http_status ?? null;

  const metaChecks = [
    ['page_title', 'Missing <title> tag', 'Add a concise, descriptive <title> tag (50–60 characters).'],
    ['meta_description', 'Missing meta description', 'Add a unique <meta name="description"> summarizing the page.'],
    ['canonical_url', 'Missing canonical URL', 'Add a <link rel="canonical"> tag to avoid duplicate URL indexing.'],
    ['first_h1', 'Missing primary <h1> heading', 'Include one clear <h1> heading matching the main page topic.'],
    ['og_title', 'Missing Open Graph title (og:title)', 'Add og:title for better previews when shared on social platforms.'],
    ['og_description', 'Missing Open Graph description (og:description)', 'Add og:description to improve link previews.'],
  ];

  let foundMeta = 0;
  for (const [field, issueText, recText] of metaChecks) {
    if (audit?.[field]) {
      foundMeta += 1;
    } else {
      issues.push(issueText);
      recommendations.push(recText);
    }
  }
  const seoScore = Math.round((foundMeta / metaChecks.length) * 100);

  if (httpStatus !== null && httpStatus >= 500) {
    const msg = `Server returned HTTP ${httpStatus} error status.`;
    criticalIssues.push(msg);
    issues.push(msg);
    recommendations.push('Investigate server logs and ensure the page returns HTTP 200.');
  } else if (httpStatus !== null && httpStatus >= 400) {
    issues.push(`Page returned HTTP ${httpStatus} client error.`);
    recommendations.push('Verify the URL path and fix broken or unauthorized routes.');
  }

  let securityScore = null;
  if (finalUrl) {
    const isHttps = /^https:\/\//i.test(finalUrl);
    if (!isHttps) {
      const msg = 'Website does not use HTTPS (insecure HTTP connection).';
      criticalIssues.push(msg);
      securityFindings.push(msg);
      issues.push(msg);
      recommendations.push('Enable TLS/HTTPS and redirect all HTTP traffic to HTTPS.');
    }

    if (responseHeaders && typeof responseHeaders === 'object') {
      const headerNames = Object.keys(responseHeaders).reduce((acc, k) => {
        acc[k.toLowerCase()] = responseHeaders[k];
        return acc;
      }, {});

      let checksPassed = isHttps ? 1 : 0;
      const totalChecks = 5;

      const secChecks = [
        ['strict-transport-security', 'Missing Strict-Transport-Security (HSTS) header', 'Add Strict-Transport-Security header for HTTPS enforcement.'],
        ['x-content-type-options', 'Missing X-Content-Type-Options header', 'Set X-Content-Type-Options: nosniff.'],
        ['content-security-policy', 'Missing Content-Security-Policy (CSP) header', 'Define a Content-Security-Policy header to reduce XSS risk.'],
        ['x-frame-options', 'Missing X-Frame-Options header', 'Set X-Frame-Options (or CSP frame-ancestors) to prevent clickjacking.'],
      ];

      for (const [hdr, finding, rec] of secChecks) {
        if (headerNames[hdr]) {
          checksPassed += 1;
        } else {
          securityFindings.push(finding);
          recommendations.push(rec);
        }
      }
      securityScore = Math.round((checksPassed / totalChecks) * 100);
      if (securityScore < 40) {
        criticalIssues.push(`Low security header score (${securityScore}/100).`);
      }
    } else if (!isHttps) {
      securityScore = 0;
    }
  }

  const performanceScore =
    extras.performanceScore !== undefined && extras.performanceScore !== null
      ? Number(extras.performanceScore)
      : null;
  const accessibilityScore =
    extras.accessibilityScore !== undefined && extras.accessibilityScore !== null
      ? Number(extras.accessibilityScore)
      : null;

  if (Array.isArray(extras.criticalIssues)) {
    for (const ci of extras.criticalIssues) {
      criticalIssues.push(String(ci));
      if (!issues.includes(String(ci))) issues.push(String(ci));
    }
  }

  if (performanceScore !== null && performanceScore < 50) {
    issues.push(`Poor performance score detected (${Math.round(performanceScore)}/100).`);
    recommendations.push('Optimize asset sizes, caching headers, and render-blocking scripts.');
  }

  const scoreParts = [seoScore];
  if (securityScore !== null) scoreParts.push(securityScore);
  if (performanceScore !== null) scoreParts.push(performanceScore);
  if (accessibilityScore !== null) scoreParts.push(accessibilityScore);
  const overallScore = Math.round(scoreParts.reduce((a, b) => a + b, 0) / scoreParts.length);

  return {
    httpStatus,
    overallScore,
    seoScore,
    securityScore,
    performanceScore,
    accessibilityScore,
    issues,
    criticalIssues,
    securityFindings,
    recommendations,
    poorPerformance: performanceScore !== null && performanceScore < 50,
  };
}

function buildEventKey({ userId, auditId, channel, eventType, url = '' }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ userId, auditId: auditId ?? null, channel, eventType, url }))
    .digest('hex');
}

function recordNotificationLog(db, entry) {
  db.prepare(`
    INSERT OR IGNORE INTO notification_logs (
      user_id, audit_id, channel, event_type, event_key, recipient, status, provider_message_id, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.userId,
    entry.auditId ?? null,
    entry.channel,
    entry.eventType,
    entry.eventKey,
    entry.recipient || null,
    entry.status,
    entry.providerMessageId || null,
    entry.errorMessage || null,
  );
}

function isTriggerEnabled(prefs, eventType) {
  switch (eventType) {
    case 'audit_started':
      return Boolean(prefs.notify_audit_started);
    case 'audit_completed':
      return Boolean(prefs.notify_audit_completed);
    case 'audit_failed':
      return Boolean(prefs.notify_audit_failed);
    case 'critical_issue':
      return Boolean(prefs.notify_critical_issues);
    case 'poor_performance':
      return Boolean(prefs.notify_poor_performance);
    case 'report_available':
      return Boolean(prefs.notify_report_available);
    default:
      return true;
  }
}

/**
 * Dispatches an audit notification via Email (SMTP).
 * - Deduplicates via notification_logs.event_key (UNIQUE).
 * - NEVER throws or breaks the website audit workflow if delivery fails.
 */
export async function dispatchAuditEvent(
  db,
  config,
  {
    userId = DEFAULT_USER_ID,
    eventType,
    audit = null,
    websiteUrl,
    findings = null,
    errorMessage = null,
    dedupeSuffix = '',
  },
  dependencies = {},
) {
  const results = { email: null };
  try {
    const prefs = getOrCreatePreferences(db, userId);
    if (!isTriggerEnabled(prefs, eventType)) {
      return { skipped: true, reason: 'trigger_disabled', results };
    }

    const frontendBase = (config?.frontendOrigin || 'http://localhost:5173').replace(/\/+$/, '');
    const reportUrl = audit?.id ? `${frontendBase}/audits/${audit.id}` : `${frontendBase}/history`;
    const completedAt = audit?.created_at || new Date().toISOString();
    const targetUrl = websiteUrl || audit?.final_url || audit?.original_url || 'Unknown URL';

    if (prefs.email_enabled && prefs.email_address) {
      const emailEventKey = buildEventKey({
        userId,
        auditId: audit?.id ?? dedupeSuffix,
        channel: 'email',
        eventType,
        url: targetUrl,
      });
      const alreadySent = db
        .prepare('SELECT id FROM notification_logs WHERE event_key = ?')
        .get(emailEventKey);

      if (alreadySent) {
        results.email = { skipped: true, duplicate: true };
      } else if (!isEmailConfigured(config?.email)) {
        recordNotificationLog(db, {
          userId,
          auditId: audit?.id,
          channel: 'email',
          eventType,
          eventKey: emailEventKey,
          recipient: prefs.email_address,
          status: 'skipped',
          errorMessage: 'SMTP email credentials not configured.',
        });
        results.email = { skipped: true, reason: 'not_configured' };
      } else {
        try {
          let emailPayload;
          if (eventType === 'audit_completed') {
            emailPayload = buildAuditCompletedEmail({
              websiteUrl: targetUrl,
              completedAt,
              scores: findings,
              securityFindings: findings?.securityFindings,
              issues: findings?.issues,
              recommendations: findings?.recommendations,
              reportUrl,
              subject: `Audit Completed: ${targetUrl}`,
            });
          } else if (eventType === 'audit_failed') {
            emailPayload = buildAuditFailedEmail({
              websiteUrl: targetUrl,
              completedAt,
              errorMessage,
              reportUrl,
            });
          } else if (eventType === 'critical_issue') {
            emailPayload = buildCriticalIssueEmail({
              websiteUrl: targetUrl,
              completedAt,
              scores: findings,
              issues: findings?.criticalIssues,
              recommendations: findings?.recommendations,
              reportUrl,
            });
          } else if (eventType === 'audit_started') {
            emailPayload = {
              subject: `Audit Started: ${targetUrl}`,
              html: buildSimpleStatusEmail({
                heading: 'Website Audit Started',
                message: `Your website audit for ${targetUrl} has started. You will receive another update when results are ready.`,
                details: [['Website URL', targetUrl], ['Started At', completedAt]],
                ctaLabel: 'Open Dashboard',
                ctaUrl: `${frontendBase}/history`,
              }),
              text: `Website audit started for ${targetUrl} at ${completedAt}.`,
            };
          } else if (eventType === 'report_available') {
            emailPayload = {
              subject: `Audit Report Available: ${targetUrl}`,
              html: buildSimpleStatusEmail({
                heading: 'Audit Report Available',
                message: `The complete website audit report for ${targetUrl} is now available to inspect.`,
                details: [
                  ['Website URL', targetUrl],
                  ['Overall Score', findings?.overallScore != null ? `${findings.overallScore}/100` : 'N/A'],
                  ['Completed At', completedAt],
                ],
                ctaLabel: 'View Full Report',
                ctaUrl: reportUrl,
              }),
              text: `Audit report available for ${targetUrl}: ${reportUrl}`,
            };
          } else {
            emailPayload = {
              subject: `Website Audit Alert: ${targetUrl}`,
              html: buildSimpleStatusEmail({
                heading: 'Poor Performance Alert',
                message: `Performance alert detected for ${targetUrl}.`,
                details: [
                  ['Website URL', targetUrl],
                  ['Performance Score', findings?.performanceScore != null ? `${findings.performanceScore}/100` : 'N/A'],
                ],
                ctaLabel: 'View Full Report',
                ctaUrl: reportUrl,
              }),
              text: `Performance alert for ${targetUrl}: ${reportUrl}`,
            };
          }

          const sent = await sendEmail(
            config.email,
            { to: prefs.email_address, ...emailPayload },
            dependencies.email || {},
          );
          recordNotificationLog(db, {
            userId,
            auditId: audit?.id,
            channel: 'email',
            eventType,
            eventKey: emailEventKey,
            recipient: prefs.email_address,
            status: 'sent',
            providerMessageId: sent.messageId,
          });
          db.prepare("UPDATE notification_preferences SET last_email_sent_at = datetime('now'), updated_at = datetime('now') WHERE user_id = ?").run(userId);
          results.email = { sent: true, messageId: sent.messageId };
        } catch (err) {
          recordNotificationLog(db, {
            userId,
            auditId: audit?.id,
            channel: 'email',
            eventType,
            eventKey: emailEventKey,
            recipient: prefs.email_address,
            status: 'failed',
            errorMessage: err.message,
          });
          logNotification('warn', 'email_dispatch_failed', { eventType, auditId: audit?.id, code: err.code });
          results.email = { sent: false, error: err.message };
        }
      }
    }
  } catch (unexpectedErr) {
    logNotification('error', 'dispatch_unexpected_error', {
      eventType,
      error: unexpectedErr.message,
    });
  }

  return { skipped: false, results };
}
