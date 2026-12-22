import crypto from 'node:crypto';

/**
 * Normalizes a phone number into digits only.
 * Example: "+974 5550-1234" -> "97455501234"
 */
export function normalizeWhatsAppPhone(rawPhone) {
  return String(rawPhone || '').replace(/[^\d]/g, '');
}

/**
 * Normalizes a Twilio WhatsApp address into "whatsapp:+<E.164 digits>".
 */
export function formatTwilioWhatsAppAddress(rawPhone) {
  const digits = normalizeWhatsAppPhone(rawPhone);
  return `whatsapp:+${digits}`;
}

/**
 * Builds the official Meta WhatsApp Cloud API request specification.
 * NEVER includes secrets in the returned preview object.
 */
export function buildWhatsAppRequestPayload(recipientDigits, messageBody, config) {
  const version = config.apiVersion || 'v22.0';
  const phoneIdPlaceholder = config.phoneNumberId || '<WHATSAPP_PHONE_NUMBER_ID>';
  const endpoint = `https://graph.facebook.com/${version}/${phoneIdPlaceholder}/messages`;

  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipientDigits,
    type: 'text',
    text: {
      preview_url: false,
      body: messageBody,
    },
  };

  return {
    provider: 'meta',
    method: 'POST',
    endpoint,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer <WHATSAPP_ACCESS_TOKEN>',
    },
    body,
  };
}

/**
 * Builds the official Twilio Programmable Messaging (WhatsApp Sandbox) request specification.
 * NEVER includes secrets in the returned preview object.
 */
export function buildTwilioWhatsAppRequestPayload(recipientDigits, messageBody, config) {
  const sidPlaceholder = config.twilioAccountSid || '<TWILIO_ACCOUNT_SID>';
  const fromAddress = config.twilioWhatsAppFrom
    ? formatTwilioWhatsAppAddress(config.twilioWhatsAppFrom)
    : 'whatsapp:+14155238886';
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${sidPlaceholder}/Messages.json`;

  const body = config.twilioContentSid
    ? {
        From: fromAddress,
        To: `whatsapp:+${recipientDigits}`,
        ContentSid: config.twilioContentSid,
        ContentVariables:
          config.twilioContentVariables ||
          JSON.stringify({
            1: messageBody,
            2: 'WebsiteAuditApp',
          }),
      }
    : {
        From: fromAddress,
        To: `whatsapp:+${recipientDigits}`,
        Body: messageBody,
      };

  return {
    provider: 'twilio',
    method: 'POST',
    endpoint,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic <BASE64(TWILIO_ACCOUNT_SID:TWILIO_AUTH_TOKEN)>',
    },
    body,
  };
}

export function buildProviderRequestPayload(recipientDigits, messageBody, config) {
  if (config.provider === 'twilio') {
    return buildTwilioWhatsAppRequestPayload(recipientDigits, messageBody, config);
  }
  return buildWhatsAppRequestPayload(recipientDigits, messageBody, config);
}

/**
 * Builds a concise, professional default follow-up message referencing the audit URL.
 */
export function buildDefaultFollowupMessage({ leadName, websiteUrl, pageTitle }) {
  const greeting = leadName ? `Hello ${leadName},` : 'Hello,';
  const siteRef = websiteUrl ? ` for ${websiteUrl}` : '';
  const titleNote = pageTitle ? ` (detected title: "${pageTitle}")` : '';
  return `${greeting} thank you for requesting a basic website metadata inspection${siteRef}${titleNote}. We have prepared a summary of your key tags (title, meta description, canonical URL, H1, and Open Graph tags). Would you like to review the findings or explore our Extended Audit service?`;
}

/**
 * Sends a single WhatsApp follow-up message (no bulk sending).
 * - Requires explicit opt-in consent recorded on the lead.
 * - Supports official Meta WhatsApp Cloud API (default) and Twilio WhatsApp Sandbox (`WHATSAPP_PROVIDER=twilio`).
 * - Falls back to clearly labelled WhatsApp Mock Mode when credentials are missing.
 * - Never treats API acceptance (HTTP 200/201) as confirmed handset delivery.
 */
export async function sendWhatsAppFollowup(db, { lead, audit, messageBody }, whatsappConfig, dependencies = {}) {
  const fetchImpl = dependencies.fetch || globalThis.fetch;

  if (!lead || lead.whatsapp_consent !== 1) {
    const err = new Error('Explicit WhatsApp consent is required before sending a message.');
    err.code = 'CONSENT_REQUIRED';
    err.statusCode = 400;
    throw err;
  }

  const recipientDigits = normalizeWhatsAppPhone(lead.test_phone);
  if (recipientDigits.length < 8 || recipientDigits.length > 15) {
    const err = new Error('Phone number must contain 8 to 15 digits in international format (e.g. 97455501234).');
    err.code = 'INVALID_PHONE';
    err.statusCode = 400;
    throw err;
  }

  // Enforce approved test recipient guard if configured in backend .env
  if (whatsappConfig.mode === 'live' && whatsappConfig.approvedTestRecipient) {
    const approvedDigits = normalizeWhatsAppPhone(whatsappConfig.approvedTestRecipient);
    if (approvedDigits && recipientDigits !== approvedDigits) {
      const err = new Error(
        'Recipient does not match WHATSAPP_APPROVED_TEST_RECIPIENT. Live mode is restricted to the organizer-approved test number.',
      );
      err.code = 'RECIPIENT_NOT_APPROVED';
      err.statusCode = 403;
      throw err;
    }
  }

  const textBody = (messageBody || '').trim() || buildDefaultFollowupMessage({
    leadName: lead.name,
    websiteUrl: audit?.final_url || audit?.original_url,
    pageTitle: audit?.page_title,
  });

  const activeProvider = whatsappConfig.provider === 'twilio' ? 'twilio' : 'meta';
  const payloadSpec = buildProviderRequestPayload(recipientDigits, textBody, whatsappConfig);

  // --- MOCK MODE ---
  if (whatsappConfig.mode !== 'live') {
    const mockPrefix = activeProvider === 'twilio' ? 'SM_MOCK_' : 'wamid.MOCK_';
    const mockMessageId = `${mockPrefix}${crypto.randomBytes(8).toString('hex')}`;
    const stmt = db.prepare(`
      INSERT INTO message_attempts (
        lead_id, audit_id, provider_message_id, message_body,
        status, delivery_status, mode, request_payload_preview, error_message
      ) VALUES (?, ?, ?, ?, 'mock_sent', 'simulated_only', 'mock', ?, NULL)
    `);
    const result = stmt.run(
      lead.id,
      audit?.id || lead.audit_id || null,
      mockMessageId,
      textBody,
      JSON.stringify(payloadSpec, null, 2),
    );
    const attempt = db.prepare('SELECT * FROM message_attempts WHERE id = ?').get(Number(result.lastInsertRowid));
    return {
      attempt,
      mode: 'mock',
      provider: activeProvider,
      apiRequestStructure: payloadSpec,
      note: 'WhatsApp Mock Mode is active because no provider credentials are configured. No real message was sent.',
    };
  }

  // --- LIVE MODE (Twilio WhatsApp Sandbox OR Official Meta WhatsApp Cloud API) ---
  let providerMessageId = null;
  let status = 'failed';
  let deliveryStatus = 'not_delivered';
  let errorMessage = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let response;

    try {
      if (activeProvider === 'twilio') {
        const twilioEndpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(whatsappConfig.twilioAccountSid)}/Messages.json`;
        const basicAuth = Buffer.from(
          `${whatsappConfig.twilioAccountSid}:${whatsappConfig.twilioAuthToken}`,
          'utf8',
        ).toString('base64');
        const formBody = new URLSearchParams(payloadSpec.body);

        response = await fetchImpl(twilioEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Basic ${basicAuth}`,
          },
          body: formBody.toString(),
          signal: controller.signal,
        });
      } else {
        const liveEndpoint = `https://graph.facebook.com/${whatsappConfig.apiVersion}/${whatsappConfig.phoneNumberId}/messages`;
        response = await fetchImpl(liveEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${whatsappConfig.accessToken}`,
          },
          body: JSON.stringify(payloadSpec.body),
          signal: controller.signal,
        });
      }
    } finally {
      clearTimeout(timer);
    }

    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      if (activeProvider === 'twilio') {
        providerMessageId = data?.sid || null;
        // IMPORTANT: Twilio returning "queued" / HTTP 201 only confirms API acceptance, NOT handset delivery.
        status = 'accepted';
        deliveryStatus = 'accepted_by_twilio_pending_delivery';
      } else {
        providerMessageId = data?.messages?.[0]?.id || null;
        // IMPORTANT: HTTP 200 only confirms Meta accepted the request — NOT confirmed delivery.
        status = 'accepted';
        deliveryStatus = 'accepted_by_api_pending_delivery';
      }
    } else {
      status = 'failed';
      deliveryStatus = 'failed';
      errorMessage =
        activeProvider === 'twilio'
          ? data?.message || `Twilio API returned HTTP ${response.status}.`
          : data?.error?.message || `WhatsApp Cloud API returned HTTP ${response.status}.`;
    }
  } catch (err) {
    status = 'failed';
    deliveryStatus = 'failed';
    const label = activeProvider === 'twilio' ? 'Twilio API' : 'WhatsApp Cloud API';
    errorMessage = err.name === 'AbortError'
      ? `${label} request timed out.`
      : `Failed to reach ${label}: ${err.message}`;
  }

  const stmt = db.prepare(`
    INSERT INTO message_attempts (
      lead_id, audit_id, provider_message_id, message_body,
      status, delivery_status, mode, request_payload_preview, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, 'live', ?, ?)
  `);
  const result = stmt.run(
    lead.id,
    audit?.id || lead.audit_id || null,
    providerMessageId,
    textBody,
    status,
    deliveryStatus,
    JSON.stringify(payloadSpec, null, 2),
    errorMessage,
  );

  const attempt = db.prepare('SELECT * FROM message_attempts WHERE id = ?').get(Number(result.lastInsertRowid));
  const successNote =
    activeProvider === 'twilio'
      ? 'Accepted by Twilio WhatsApp Sandbox. API acceptance ("queued") does not guarantee handset delivery (requires status callbacks).'
      : 'Accepted by WhatsApp Cloud API. API acceptance does not guarantee handset delivery (delivery requires webhook status updates).';

  return {
    attempt,
    mode: 'live',
    provider: activeProvider,
    apiRequestStructure: payloadSpec,
    note: status === 'accepted' ? successNote : errorMessage,
  };
}
