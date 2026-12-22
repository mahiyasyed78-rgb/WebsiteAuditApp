const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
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
  getHealth: () => request('/health'),

  // Audits
  runAudit: (url) =>
    request('/audits', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  getAudits: () => request('/audits'),
  getAuditById: (id) => request(`/audits/${id}`),

  // Leads
  createLead: (payload) =>
    request('/leads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getLeads: () => request('/leads'),

  // WhatsApp
  getWhatsAppStatus: () => request('/whatsapp/status'),
  sendWhatsApp: (payload) =>
    request('/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getWhatsAppHistory: () => request('/whatsapp/history'),

  // Payments (SkipCash)
  getPaymentConfig: () => request('/payments/config'),
  getPayments: () => request('/payments'),
  getPaymentById: (id) => request(`/payments/${id}`),
  createPayment: (payload) =>
    request('/payments/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  simulatePaymentStatus: (id, statusId) =>
    request(`/payments/${id}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ statusId }),
    }),
};
