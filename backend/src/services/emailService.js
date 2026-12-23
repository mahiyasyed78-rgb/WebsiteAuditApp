import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const templatesDir = path.resolve(__dirname, '../templates');

const templateCache = new Map();

function logEmail(level, event, details = {}) {
  const entry = {
    scope: 'email',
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

export function isEmailConfigured(emailConfig) {
  return Boolean(
    emailConfig &&
      emailConfig.host &&
      emailConfig.port &&
      emailConfig.user &&
      emailConfig.password &&
      emailConfig.from,
  );
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadTemplate(filename) {
  if (templateCache.has(filename)) return templateCache.get(filename);
  const fullPath = path.join(templatesDir, filename);
  const content = fs.readFileSync(fullPath, 'utf8');
  templateCache.set(filename, content);
  return content;
}

export function renderEmailTemplate(filename, variables = {}) {
  let html = loadTemplate(filename);
  for (const [key, value] of Object.entries(variables)) {
    const token = `{{${key}}}`;
    html = html.split(token).join(String(value ?? ''));
  }
  return html;
}

function renderListHtml(items, emptyText) {
  if (!Array.isArray(items) || items.length === 0) {
    return `<p style="margin:0;color:#64748b;">${escapeHtml(emptyText)}</p>`;
  }
  const lis = items
    .map((item) => `<li style="margin-bottom:6px;">${escapeHtml(item)}</li>`)
    .join('');
  return `<ul style="margin:0;padding-left:20px;color:#334155;">${lis}</ul>`;
}

function renderMetadataRowsHtml(rows) {
  return rows
    .map(([label, value], index) => {
      const border = index < rows.length - 1 ? 'border-bottom:1px solid #e2e8f0;' : '';
      const displayValue =
        value === null || value === undefined || String(value).trim() === ''
          ? '<span style="color:#b45309;font-style:italic;">Not Found</span>'
          : escapeHtml(value);
      return `<tr><td style="padding:10px 14px;font-size:13px;color:#64748b;width:38%;vertical-align:top;${border}">${escapeHtml(label)}</td><td style="padding:10px 14px;font-size:13px;color:#0f172a;font-weight:500;word-break:break-word;${border}">${displayValue}</td></tr>`;
    })
    .join('');
}

function formatScore(score) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) return 'N/A';
  return `${Math.round(Number(score))}/100`;
}

export function parseSenderName(fromHeader) {
  const raw = String(fromHeader || '').trim();
  if (!raw) return 'WebsiteAuditApp';
  const match = raw.match(/^"?([^"<]+)"?\s*<[^>]+>$/);
  if (match && match[1].trim()) return match[1].trim();
  return raw.includes('@') ? 'WebsiteAuditApp' : raw;
}

export function buildAuditDescription(findings = {}, websiteName = '') {
  const issues = Array.isArray(findings?.issues) ? findings.issues : [];
  const recommendations = Array.isArray(findings?.recommendations) ? findings.recommendations : [];
  const targetRef = websiteName ? ` for ${websiteName}` : '';
  const issueSummary = issues.length
    ? `The inspection identified ${issues.length} issue${issues.length === 1 ? '' : 's'}, including: ${issues.slice(0, 3).join('; ')}.`
    : 'All core HTML metadata checks passed without missing tags.';
  const recommendationSummary = recommendations.length
    ? ` Key recommended next steps: ${recommendations.slice(0, 3).join('; ')}.`
    : '';

  return `We completed a basic website audit${targetRef} with an overall score of ${formatScore(findings?.overallScore)}. ${issueSummary}${recommendationSummary}`;
}

/**
 * Builds a Nodemailer SMTP transporter using backend/.env settings.
 * Never logs or persists EMAIL_PASSWORD.
 */
export function createEmailTransporter(emailConfig, dependencies = {}) {
  if (dependencies.transporter) return dependencies.transporter;
  if (!isEmailConfigured(emailConfig)) {
    const err = new Error(
      'SMTP email credentials (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASSWORD, EMAIL_FROM) are not configured in backend/.env.',
    );
    err.code = 'EMAIL_NOT_CONFIGURED';
    err.statusCode = 503;
    throw err;
  }

  return nodemailer.createTransport({
    host: emailConfig.host,
    port: emailConfig.port,
    secure: Boolean(emailConfig.secure),
    auth: {
      user: emailConfig.user,
      pass: emailConfig.password,
    },
  });
}

/**
 * Sends a single email via Nodemailer.
 */
export async function sendEmail(emailConfig, { to, subject, html, text }, dependencies = {}) {
  const recipient = String(to || '').trim();
  if (!recipient) {
    const err = new Error('Recipient email address is required.');
    err.code = 'MISSING_RECIPIENT';
    err.statusCode = 400;
    throw err;
  }

  const transporter = createEmailTransporter(emailConfig, dependencies);
  try {
    const info = await transporter.sendMail({
      from: emailConfig.from,
      to: recipient,
      subject: String(subject || 'WebsiteAuditApp Notification'),
      html,
      text: text || undefined,
    });

    logEmail('info', 'email_sent', {
      recipient,
      messageId: info?.messageId || null,
    });

    return {
      messageId: info?.messageId ? String(info.messageId) : null,
      recipient,
    };
  } catch (err) {
    const safeMsg = String(err?.message || 'SMTP delivery failed.').replace(
      emailConfig.password || '\0',
      '[REDACTED]',
    );
    logEmail('error', 'email_send_failed', {
      recipient,
      code: err?.code || null,
    });
    const wrapped = new Error(`Email delivery failed: ${safeMsg}`);
    wrapped.code = 'EMAIL_SEND_FAILED';
    wrapped.statusCode = 502;
    throw wrapped;
  }
}

export function buildAuditCompletedEmail({
  audit = null,
  websiteName,
  websiteUrl,
  completedAt,
  scores,
  securityFindings,
  issues,
  recommendations,
  reportUrl,
  description,
  body,
  subject,
  leadName,
  senderName = 'WebsiteAuditApp',
  contactEmail = '',
  heading = 'Website Audit Completed',
  ctaLabel = 'View Full Report',
}) {
  const effectiveName = websiteName || audit?.page_title?.trim() || websiteUrl;
  const effectiveDesc =
    description !== undefined && String(description).trim() !== ''
      ? String(description).trim()
      : buildAuditDescription(scores, effectiveName);
  const greeting = leadName ? `Hello ${leadName},` : 'Hello,';
  const customBody = String(body || '').trim();
  const customBodyHtml = customBody
    ? `<div style="margin:0 0 18px;padding:14px 16px;background-color:#f8fafc;border-left:3px solid #4f46e5;border-radius:6px;font-size:14px;line-height:1.65;color:#1e293b;white-space:pre-line;">${escapeHtml(customBody)}</div>`
    : '';

  const metadataRows = [
    ['Website URL', audit?.original_url || websiteUrl],
    ['Final Redirected URL', audit?.final_url || websiteUrl],
    ['HTTP Status', audit?.http_status ?? scores?.httpStatus ?? 'N/A'],
    ['Page Title', audit?.page_title ?? null],
    ['Meta Description', audit?.meta_description ?? null],
    ['Canonical URL', audit?.canonical_url ?? null],
    ['First H1 Heading', audit?.first_h1 ?? null],
    ['Open Graph Title', audit?.og_title ?? null],
    ['Open Graph Description', audit?.og_description ?? null],
    ['Completed At', completedAt],
  ];

  const securitySummaryHtml = Array.isArray(securityFindings)
    ? renderListHtml(securityFindings, 'No security header issues were detected in the available response.')
    : '<p style="margin:0;color:#64748b;">Security header observations were not available for this audit.</p>';

  const reportLinkHtml = reportUrl
    ? `<div style="text-align:center;margin:24px 0 8px;"><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background-color:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 24px;border-radius:8px;">${escapeHtml(ctaLabel)}</a></div>`
    : '';

  const contactHtml = contactEmail
    ? `<br /><a href="mailto:${escapeHtml(contactEmail)}" style="color:#4f46e5;text-decoration:none;">${escapeHtml(contactEmail)}</a>`
    : '';

  const html = renderEmailTemplate('auditCompleted.html', {
    senderName: escapeHtml(senderName),
    heading: escapeHtml(heading),
    greeting: escapeHtml(greeting),
    websiteName: escapeHtml(effectiveName),
    websiteUrl: escapeHtml(websiteUrl),
    completedAt: escapeHtml(completedAt),
    description: escapeHtml(effectiveDesc),
    customBodyHtml,
    overallScore: escapeHtml(formatScore(scores?.overallScore)),
    performanceScore: escapeHtml(formatScore(scores?.performanceScore)),
    seoScore: escapeHtml(formatScore(scores?.seoScore)),
    accessibilityScore: escapeHtml(formatScore(scores?.accessibilityScore)),
    securityScore: escapeHtml(formatScore(scores?.securityScore)),
    metadataRowsHtml: renderMetadataRowsHtml(metadataRows),
    securitySummaryHtml,
    issuesHtml: renderListHtml(issues, 'No issues were detected by the available checks.'),
    recommendationsHtml: renderListHtml(recommendations, 'No recommendations were generated from the available audit data.'),
    reportLinkHtml,
    contactHtml,
  });

  const text = [
    greeting,
    heading,
    effectiveDesc,
    customBody || '',
    `Overall Score: ${formatScore(scores?.overallScore)} | SEO: ${formatScore(scores?.seoScore)} | Security: ${formatScore(scores?.securityScore)} | Performance: ${formatScore(scores?.performanceScore)} | Accessibility: ${formatScore(scores?.accessibilityScore)}`,
    'Website Audit Information:',
    ...metadataRows.map(([k, v]) => `- ${k}: ${v === null || v === undefined || String(v).trim() === '' ? 'Not Found' : v}`),
    issues?.length ? `Important Issues:\n- ${issues.join('\n- ')}` : 'Important Issues: None detected.',
    securityFindings?.length ? `Security Observations:\n- ${securityFindings.join('\n- ')}` : '',
    recommendations?.length ? `Recommendations:\n- ${recommendations.join('\n- ')}` : '',
    reportUrl ? `${ctaLabel}: ${reportUrl}` : '',
    `Kind regards,\n${senderName}${contactEmail ? `\n${contactEmail}` : ''}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    subject: subject || `Website Audit Report: ${effectiveName}`,
    description: effectiveDesc,
    body: customBody,
    html,
    text,
  };
}

export function buildAuditFailedEmail({ websiteUrl, completedAt, errorMessage, reportUrl }) {
  const html = renderEmailTemplate('auditFailed.html', {
    websiteUrl: escapeHtml(websiteUrl),
    completedAt: escapeHtml(completedAt),
    errorMessage: escapeHtml(errorMessage || 'Unable to complete the website audit.'),
    reportUrl: escapeHtml(reportUrl),
  });
  const text = [
    `Website Audit Failed: ${websiteUrl}`,
    `Attempted At: ${completedAt}`,
    `Error: ${errorMessage || 'Unable to complete the website audit.'}`,
    `View Details: ${reportUrl}`,
  ].join('\n\n');

  return {
    subject: `Audit Failed: ${websiteUrl}`,
    html,
    text,
  };
}

export function buildCriticalIssueEmail({ websiteUrl, completedAt, scores, issues, recommendations, reportUrl }) {
  const html = renderEmailTemplate('criticalIssue.html', {
    websiteUrl: escapeHtml(websiteUrl),
    completedAt: escapeHtml(completedAt),
    overallScore: escapeHtml(formatScore(scores?.overallScore)),
    securityScore: escapeHtml(formatScore(scores?.securityScore)),
    issuesHtml: renderListHtml(issues, 'Critical findings detected.'),
    recommendationsHtml: renderListHtml(recommendations, 'Review the full audit report for remediation steps.'),
    reportUrl: escapeHtml(reportUrl),
  });
  const text = [
    `Critical Issues Detected: ${websiteUrl}`,
    `Detected At: ${completedAt}`,
    `Security Score: ${formatScore(scores?.securityScore)} | Overall Score: ${formatScore(scores?.overallScore)}`,
    issues?.length ? `Findings:\n- ${issues.join('\n- ')}` : '',
    `View Full Report: ${reportUrl}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    subject: `Critical Issue Alert: ${websiteUrl}`,
    html,
    text,
  };
}

export function buildSimpleStatusEmail({ heading, message, details = [], ctaLabel, ctaUrl }) {
  const rows = details
    .map(
      ([label, val]) =>
        `<tr><td style="padding:10px 14px;font-size:13px;color:#64748b;border-bottom:1px solid #e2e8f0;">${escapeHtml(label)}</td><td style="padding:10px 14px;font-size:13px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;word-break:break-all;">${escapeHtml(val)}</td></tr>`,
    )
    .join('');

  const ctaHtml =
    ctaLabel && ctaUrl
      ? `<div style="text-align:center;margin:22px 0 6px;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background-color:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 22px;border-radius:8px;">${escapeHtml(ctaLabel)}</a></div>`
      : '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head><body style="margin:0;padding:0;background-color:#f6f8fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;"><tr><td style="background:linear-gradient(135deg,#0f172a,#3730a3);padding:20px 26px;color:#ffffff;"><div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#c7d2fe;font-weight:600;">WebsiteAuditApp</div><h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">${escapeHtml(heading)}</h1></td></tr><tr><td style="padding:22px 26px;"><p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(message)}</p>${rows ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:16px;">${rows}</table>` : ''}${ctaHtml}</td></tr><tr><td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;font-size:12px;color:#64748b;">Sent by WebsiteAuditApp Notification Service.</td></tr></table></td></tr></table></body></html>`;
}
