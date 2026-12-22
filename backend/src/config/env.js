import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '../..');

// Load backend/.env if present (never commits secrets; falls back to root .env if present)
dotenv.config({ path: path.join(backendRoot, '.env') });
dotenv.config({ path: path.join(backendRoot, '..', '.env') });

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getConfig() {
  const waPhoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const waAccessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const waHasMetaCredentials = Boolean(waPhoneNumberId && waAccessToken);

  const twilioAccountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioAuthToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioWhatsAppFrom = (process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886').trim();
  const twilioContentSid = (process.env.TWILIO_CONTENT_SID || '').trim();
  const twilioContentVariables = (process.env.TWILIO_CONTENT_VARIABLES || '').trim();
  const waHasTwilioCredentials = Boolean(twilioAccountSid && twilioAuthToken);

  const waProviderEnv = (process.env.WHATSAPP_PROVIDER || 'auto').trim().toLowerCase();
  const waModeEnv = (process.env.WHATSAPP_MODE || 'auto').trim().toLowerCase();

  let waProvider = 'meta';
  if (waProviderEnv === 'twilio') {
    waProvider = 'twilio';
  } else if (waProviderEnv === 'meta') {
    waProvider = 'meta';
  } else if (waHasMetaCredentials) {
    waProvider = 'meta';
  } else if (waHasTwilioCredentials) {
    waProvider = 'twilio';
  }

  const waHasCredentials = waProvider === 'twilio' ? waHasTwilioCredentials : waHasMetaCredentials;
  const waMode =
    waModeEnv === 'mock' ? 'mock' : waModeEnv === 'live' && waHasCredentials ? 'live' : waHasCredentials ? 'live' : 'mock';

  const scKeyId = (process.env.SKIPCASH_KEY_ID || '').trim();
  const scKeySecret = (process.env.SKIPCASH_KEY_SECRET || '').trim();
  const scWebhookKey = (process.env.SKIPCASH_WEBHOOK_KEY || '').trim();
  const scModeEnv = (process.env.SKIPCASH_MODE || 'auto').trim().toLowerCase();
  const scHasCredentials = Boolean(scKeyId && scKeySecret);
  const scMode =
    scModeEnv === 'simulated'
      ? 'simulated'
      : scModeEnv === 'sandbox' && scHasCredentials
        ? 'sandbox'
        : scHasCredentials
          ? 'sandbox'
          : 'simulated';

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
    audit: {
      timeoutMs: parsePositiveInt(process.env.AUDIT_TIMEOUT_MS, 10_000),
      maxBytes: parsePositiveInt(process.env.AUDIT_MAX_BYTES, 2 * 1024 * 1024),
      maxRedirects: parsePositiveInt(process.env.AUDIT_MAX_REDIRECTS, 5),
      userAgent: 'WebsiteAuditApp/1.0 (+basic-metadata-inspector)',
    },
    whatsapp: {
      mode: waMode,
      provider: waProvider,
      apiVersion: (process.env.WHATSAPP_API_VERSION || 'v22.0').trim(),
      phoneNumberId: waPhoneNumberId,
      accessToken: waAccessToken,
      twilioAccountSid,
      twilioAuthToken,
      twilioWhatsAppFrom,
      twilioContentSid,
      twilioContentVariables,
      approvedTestRecipient: (process.env.WHATSAPP_APPROVED_TEST_RECIPIENT || '').trim(),
      hasCredentials: waHasCredentials,
      hasMetaCredentials: waHasMetaCredentials,
      hasTwilioCredentials: waHasTwilioCredentials,
    },
    skipcash: {
      mode: scMode,
      baseUrl: (process.env.SKIPCASH_BASE_URL || 'https://skipcashtest.azurewebsites.net').trim().replace(/\/+$/, ''),
      keyId: scKeyId,
      keySecret: scKeySecret,
      webhookKey: scWebhookKey,
      returnUrl: (process.env.SKIPCASH_RETURN_URL || 'http://localhost:5173/payments').trim(),
      currency: (process.env.SKIPCASH_CURRENCY || 'QAR').trim().toUpperCase(),
      extendedAuditPrice,
      serviceName: 'Extended Website Audit',
      hasCredentials: scHasCredentials,
    },
  };
}
