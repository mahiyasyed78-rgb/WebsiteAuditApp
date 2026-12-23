import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '../..');
const GUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const SKIPCASH_ENV_VARIABLES = [
  'SKIPCASH_KEY_ID',
  'SKIPCASH_SECRET_KEY',
  'SKIPCASH_CLIENT_ID',
  'SKIPCASH_WEBHOOK_KEY',
];
const inheritedValues = new Map(SKIPCASH_ENV_VARIABLES.map((name) => [name, process.env[name]]));
const backendEnvPath = path.resolve(backendRoot, '.env');
const rootEnvPath = path.resolve(backendRoot, '..', '.env');
const backendEnvResult = dotenv.config({ path: backendEnvPath, override: true });
const rootEnvResult = dotenv.config({ path: rootEnvPath });
const backendEnvValues = backendEnvResult.parsed || {};
const rootEnvValues = rootEnvResult.parsed || {};

export const envLoadDiagnostics = Object.freeze({
  backendEnvPath,
  backendEnvLoaded: Boolean(backendEnvResult.parsed),
  rootEnvLoaded: Boolean(rootEnvResult.parsed),
  overriddenProcessVariables: SKIPCASH_ENV_VARIABLES.filter(
    (name) => inheritedValues.get(name) && backendEnvValues[name] !== undefined &&
      inheritedValues.get(name) !== backendEnvValues[name],
  ),
  variableSources: Object.freeze(
    Object.fromEntries(
      SKIPCASH_ENV_VARIABLES.map((name) => [
        name,
        backendEnvValues[name] !== undefined
          ? 'backend/.env'
          : inheritedValues.get(name) !== undefined
            ? 'process environment'
            : rootEnvValues[name] !== undefined
              ? 'root .env'
              : 'unset',
      ]),
    ),
  ),
});

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isConfiguredValue(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return false;
  if (
    /^(?:YOUR(?:[_ -]|$)|CHANGE[_ -]?ME(?:$|[_ -])|REPLACE[_ -]?(?:ME|WITH)(?:$|[_ -])|PLACEHOLDER(?:$|[_ -])|TODO(?:$|[_ -])|DUMMY(?:$|[_ -]))/i.test(
      trimmed,
    )
  ) {
    return false;
  }
  if (/^<.*>$/.test(trimmed)) return false;
  return true;
}

export function getConfig() {
  const scKeyIdRaw = (process.env.SKIPCASH_KEY_ID || '').trim();
  const scSecretKeyRaw = (process.env.SKIPCASH_SECRET_KEY || '').trim();
  const scClientIdRaw = (process.env.SKIPCASH_CLIENT_ID || '').trim();
  const scWebhookKeyRaw = (process.env.SKIPCASH_WEBHOOK_KEY || '').trim();
  const scWebhookUrlRaw = (process.env.SKIPCASH_WEBHOOK_URL || '').trim();
  const scReturnUrlRaw = (process.env.SKIPCASH_RETURN_URL || 'http://localhost:5173/payments/status').trim();
  const paymentsAdminTokenRaw = (process.env.PAYMENTS_ADMIN_TOKEN || '').trim();

  const scKeyId = isConfiguredValue(scKeyIdRaw) ? scKeyIdRaw : '';
  const scKeySecret = isConfiguredValue(scSecretKeyRaw) ? scSecretKeyRaw : '';
  const scClientId = isConfiguredValue(scClientIdRaw) ? scClientIdRaw : '';
  const scWebhookKey = isConfiguredValue(scWebhookKeyRaw) ? scWebhookKeyRaw : '';
  const scWebhookUrl = isConfiguredValue(scWebhookUrlRaw) ? scWebhookUrlRaw : '';
  const paymentsAdminToken =
    isConfiguredValue(paymentsAdminTokenRaw) && Buffer.byteLength(paymentsAdminTokenRaw, 'utf8') >= 32
      ? paymentsAdminTokenRaw
      : '';

  const scSandboxUrl = (
    process.env.SKIPCASH_SANDBOX_URL ||
    process.env.SKIPCASH_BASE_URL ||
    'https://skipcashtest.azurewebsites.net'
  )
    .trim()
    .replace(/\/+$/, '');
  const scProductionUrl = (process.env.SKIPCASH_PRODUCTION_URL || 'https://api.skipcash.app')
    .trim()
    .replace(/\/+$/, '');

  const scEnvRaw = (process.env.SKIPCASH_ENVIRONMENT || 'sandbox').trim().toLowerCase();
  const scEnvironmentValid = ['sandbox', 'production'].includes(scEnvRaw);
  const scEnvironment = scEnvRaw === 'production' ? 'production' : 'sandbox';
  const scBaseUrl = scEnvironment === 'production' ? scProductionUrl : scSandboxUrl;

  const scHasCredentials = Boolean(
    GUID_PATTERN.test(scKeyId) && scKeySecret && scClientId && scWebhookKey,
  );
  // Real SkipCash environment only — never silently substitute mock payments
  const scMode = scEnvironment;

  // Email / SMTP (Nodemailer)
  const emailHost = (process.env.EMAIL_HOST || 'smtp.gmail.com').trim();
  const emailPort = parsePositiveInt(process.env.EMAIL_PORT, 587);
  const emailSecureRaw = (process.env.EMAIL_SECURE || 'false').trim().toLowerCase();
  const emailSecure = emailSecureRaw === 'true' || emailSecureRaw === '1' || emailPort === 465;
  const emailUserRaw = (process.env.EMAIL_USER || '').trim();
  const emailPasswordRaw = (process.env.EMAIL_PASSWORD || '').trim();
  const emailFromRaw = (process.env.EMAIL_FROM || '').trim();
  const emailUser = isConfiguredValue(emailUserRaw) ? emailUserRaw : '';
  const emailPassword = isConfiguredValue(emailPasswordRaw) ? emailPasswordRaw : '';
  const emailFrom = isConfiguredValue(emailFromRaw) ? emailFromRaw : emailUser;
  const emailConfigured = Boolean(emailHost && emailPort && emailUser && emailPassword && emailFrom);

  const dbPathRaw = (process.env.DATABASE_PATH || './data/website_audit.db').trim();
  const databasePath = path.isAbsolute(dbPathRaw) ? dbPathRaw : path.resolve(backendRoot, dbPathRaw);

  const extendedAuditPriceRaw = (process.env.EXTENDED_AUDIT_PRICE || '49.00').trim();
  const extendedAuditPriceNum = Number.parseFloat(extendedAuditPriceRaw);
  const extendedAuditPrice = Number.isFinite(extendedAuditPriceNum) && extendedAuditPriceNum > 0
    ? extendedAuditPriceNum.toFixed(2)
    : '49.00';

  return {
    port: parsePositiveInt(process.env.PORT, 4000),
    nodeEnv: process.env.NODE_ENV || 'development',
    frontendOrigin: (process.env.FRONTEND_ORIGIN || 'http://localhost:5173').trim(),
    databasePath,
    paymentsAdminToken,
    audit: {
      timeoutMs: parsePositiveInt(process.env.AUDIT_TIMEOUT_MS, 10_000),
      maxBytes: parsePositiveInt(process.env.AUDIT_MAX_BYTES, 2 * 1024 * 1024),
      maxRedirects: parsePositiveInt(process.env.AUDIT_MAX_REDIRECTS, 5),
      userAgent: 'WebsiteAuditApp/1.0 (+basic-metadata-inspector)',
    },
    skipcash: {
      mode: scMode,
      environment: scEnvironment,
      environmentValid: scEnvironmentValid,
      baseUrl: scBaseUrl,
      sandboxUrl: scSandboxUrl,
      productionUrl: scProductionUrl,
      keyId: scKeyId,
      keySecret: scKeySecret,
      secretKey: scKeySecret,
      clientId: scClientId,
      webhookKey: scWebhookKey,
      webhookUrl: scWebhookUrl,
      returnUrl: isConfiguredValue(scReturnUrlRaw) ? scReturnUrlRaw : '',
      currency: (process.env.SKIPCASH_CURRENCY || 'QAR').trim().toUpperCase(),
      extendedAuditPrice,
      serviceName: 'Extended Website Audit',
      hasCredentials: scHasCredentials,
      isConfigured: scHasCredentials,
      hasClientId: Boolean(scClientId),
      hasWebhookKey: Boolean(scWebhookKey),
    },
    email: {
      host: emailHost,
      port: emailPort,
      secure: emailSecure,
      user: emailUser,
      password: emailPassword,
      from: emailFrom,
      isConfigured: emailConfigured,
    },
  };
}
