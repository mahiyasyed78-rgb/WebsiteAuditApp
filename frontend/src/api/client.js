const configuredApiBase = import.meta.env.VITE_API_BASE_URL || '/api';
const API_BASE = configuredApiBase.replace(/\/+$/, '') || '/api';

async function request(path, options = {}) {
  const { headers, ...restOptions } = options;
  const response = await fetch(`${API_BASE}${path}`, {
    ...restOptions,
    headers: {
      'Content-Type': 'application/json',
      ...(headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(data?.error || `Request failed with status ${response.status}.`);
    error.status = response.status;
    error.code = data?.code;
    error.payload = data;
    throw error;
  }

  return data;
}

export const api = {
  getDashboard: () => request('/dashboard'),
  getHealth: () => request('/health', { cache: 'no-store' }),

  // Audits
  runAudit: (url) =>
    request('/audits', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  getAudits: () => request('/audits'),
  getAuditById: (id) => request(`/audits/${id}`),

  // Leads (Email-based)
  getLeads: () => request('/leads'),
  createLead: (payload) =>
    request('/leads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Email Preview, Send & History
  previewEmail: (payload) =>
    request('/email/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  sendEmail: (payload, idempotencyKey) =>
    request('/email/send', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(idempotencyKey ? { ...payload, idempotencyKey } : payload),
    }),
  getEmailHistory: (status = '') =>
    request(`/email/history${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  getEmailById: (id) => request(`/email/${encodeURIComponent(id)}`),

  // Payments (SkipCash)
  getPaymentConfig: () => request('/payments/config', { cache: 'no-store' }),
  getPayments: (adminToken) =>
    request('/payments', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
  getPaymentById: (id, adminToken) =>
    request(`/payments/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
  getPaymentByReference: (ref) => request(`/payments/ref/${encodeURIComponent(ref)}`),
  createPayment: (payload, idempotencyKey) =>
    request('/payments/create', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(idempotencyKey ? { ...payload, idempotencyKey } : payload),
    }),
  verifyPayment: (id, adminToken) =>
    request(`/payments/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
  verifyPaymentByReference: (ref) =>
    request(`/payments/status/${encodeURIComponent(ref)}/verify`, {
      method: 'POST',
    }),

  // Notifications (Email SMTP)
  getNotificationPreferences: () => request('/notifications/preferences'),
  updateNotificationPreferences: (payload) =>
    request('/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  sendTestEmail: (emailAddress) =>
    request('/notifications/email/test', {
      method: 'POST',
      body: JSON.stringify(emailAddress ? { emailAddress } : {}),
    }),
  createAuditEmailDraft: (auditId) =>
    request('/notifications/email/audit-draft', {
      method: 'POST',
      body: JSON.stringify({ auditId }),
    }),
  sendAuditEmail: (payload) =>
    request('/notifications/email/audit-send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
