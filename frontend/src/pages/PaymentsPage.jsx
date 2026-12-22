import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  Copy,
  Check,
} from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function PaymentsPage() {
  const [searchParams] = useSearchParams();
  const initialAuditId = searchParams.get('auditId') || '';

  const [config, setConfig] = useState({
    serviceName: 'Extended Website Audit',
    amount: '49.00',
    currency: 'QAR',
    mode: 'simulated',
    sandboxEndpoint: 'https://skipcashtest.azurewebsites.net/api/v1/payments',
  });
  const [audits, setAudits] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);

  const [auditId, setAuditId] = useState(initialAuditId);
  const [customerName, setCustomerName] = useState('Test Customer');
  const [customerEmail, setCustomerEmail] = useState('test.customer@example.com');
  const [customerPhone, setCustomerPhone] = useState('0097455500000');

  const [submitting, setSubmitting] = useState(false);
  const [busyPaymentId, setBusyPaymentId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [apiSpec, setApiSpec] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [cfgRes, auditsRes, paymentsRes] = await Promise.all([
        api.getPaymentConfig(),
        api.getAudits(),
        api.getPayments(),
      ]);
      setConfig(cfgRes);
      setAudits(auditsRes.audits || []);
      setPayments(paymentsRes.payments || []);
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Could not load payment data.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCreatePayment(event) {
    event.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await api.createPayment({
        auditId: auditId ? Number(auditId) : null,
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        customerPhone: customerPhone.trim() || undefined,
      });
      if (res.apiRequestStructure) setApiSpec(res.apiRequestStructure);
      setFeedback({
        variant: res.mode === 'simulated' ? 'warning' : 'success',
        text: res.note || 'Payment order created in Pending state.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Could not initiate payment.' });
      await loadAll().catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSimulate(paymentId, statusId) {
    setBusyPaymentId(paymentId);
    setFeedback(null);
    try {
      const res = await api.simulatePaymentStatus(paymentId, statusId);
      setFeedback({
        variant: res.duplicate ? 'info' : 'success',
        text: res.duplicate
          ? `Idempotency verified: ${res.message} (duplicate count: ${res.event?.duplicate_count})`
          : res.message,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Failed to process simulated notification.' });
    } finally {
      setBusyPaymentId(null);
    }
  }

  function handleCopyRef(ref) {
    navigator.clipboard?.writeText(ref).then(() => {
      setCopiedId(ref);
      setTimeout(() => setCopiedId(null), 1600);
    });
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Extended Audit Payments</h1>
          <p className="page-subtitle">
            Fixed-price SkipCash sandbox integration with HMAC-SHA256 verification and idempotent webhook handling.
          </p>
        </div>
        <div className="btn-row">
          <StatusBadge
            status={config.mode}
            label={config.mode === 'sandbox' ? 'SkipCash Sandbox' : 'Simulated Payment Mode'}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAll}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {config.mode === 'simulated' ? (
        <FeedbackBanner variant="warning">
          <strong>Simulated Payment Mode Active:</strong> SkipCash sandbox credentials are not configured in{' '}
          <span className="mono">backend/.env</span>. Orders are persisted in SQLite as <strong>Pending</strong>. Use the
          simulation buttons below to trigger the exact same idempotent notification handler that processes verified
          SkipCash webhooks. No real payment cards or funds are used.
        </FeedbackBanner>
      ) : (
        <FeedbackBanner variant="info">
          <strong>SkipCash Sandbox Mode:</strong> Payments stay <strong>Pending</strong> until a cryptographically
          verified <span className="mono">POST /api/payments/notification</span> webhook confirms Paid or Failed. Return
          URLs never mark an order Paid.
        </FeedbackBanner>
      )}

      {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}

      <div className="card">
        <div className="price-highlight">
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--primary)' }}>
              Fictional Fixed-Price Service
            </div>
            <h2 style={{ margin: '4px 0 4px', fontSize: '1.25rem' }}>{config.serviceName}</h2>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Simulated premium package including deeper review notes, tag recommendations, and priority follow-up.
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="price-amount">
              {config.currency} {config.amount}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>One-time sandbox test charge</div>
          </div>
        </div>

        <form onSubmit={handleCreatePayment} className="form-stack">
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="pay-name" className="form-label">
                Customer Name (fictional)
              </label>
              <input
                id="pay-name"
                type="text"
                className="input"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="pay-email" className="form-label">
                Test Email
              </label>
              <input
                id="pay-email"
                type="email"
                className="input"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="pay-phone" className="form-label">
                Test Phone
              </label>
              <input
                id="pay-phone"
                type="tel"
                className="input"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="pay-audit" className="form-label">
              Link to Audit Record (optional)
            </label>
            <select
              id="pay-audit"
              className="select"
              value={auditId}
              onChange={(e) => setAuditId(e.target.value)}
            >
              <option value="">None selected</option>
              {audits.map((a) => (
                <option key={a.id} value={String(a.id)}>
                  #{a.id} — {a.final_url || a.original_url}
                </option>
              ))}
            </select>
          </div>

          <div className="btn-row">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 size={16} className="spinner" />
                  Initiating Order...
                </>
              ) : (
                <>
                  <CreditCard size={16} />
                  Initiate Extended Audit Payment
                </>
              )}
            </button>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              <ShieldCheck size={15} color="#047857" />
              Card details are never collected by this app.
            </span>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Payment Orders</h2>
            <p className="card-description">
              Orders persist in SQLite. Duplicate webhook notifications are acknowledged without repeating state changes.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="loading-state">
            <Loader2 size={18} className="spinner" />
            <span>Loading payment orders...</span>
          </div>
        ) : payments.length === 0 ? (
          <div className="empty-state">
            <CreditCard size={32} />
            <div className="empty-state-title">No payment orders yet</div>
            <p>Initiate an Extended Audit payment above to create your first pending order.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Provider Reference</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Mode</th>
                  <th>Events / Dupes</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => {
                  const ref = payment.provider_reference || payment.transaction_id;
                  const isBusy = busyPaymentId === payment.id;
                  return (
                    <tr key={payment.id}>
                      <td className="mono">#{payment.id}</td>
                      <td className="mono">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>{ref}</span>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ padding: 3 }}
                            title="Copy reference"
                            onClick={() => handleCopyRef(ref)}
                          >
                            {copiedId === ref ? <Check size={12} color="#047857" /> : <Copy size={12} />}
                          </button>
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {payment.currency} {payment.amount}
                      </td>
                      <td>
                        <StatusBadge status={payment.status} />
                      </td>
                      <td>
                        <StatusBadge status={payment.mode} />
                      </td>
                      <td className="mono">
                        {payment.event_count || 0} / {payment.duplicate_event_count || 0}
                      </td>
                      <td>{formatDateTime(payment.updated_at)}</td>
                      <td>
                        <div className="btn-row">
                          {payment.checkout_url && (
                            <a
                              href={payment.checkout_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn btn-secondary btn-sm"
                            >
                              Open Pay URL <ExternalLink size={12} />
                            </a>
                          )}
                          {payment.mode === 'simulated' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-success btn-sm"
                                disabled={isBusy}
                                onClick={() => handleSimulate(payment.id, 2)}
                                title="Simulate SkipCash StatusId=2 (Paid) webhook — click twice to test idempotency"
                              >
                                Simulate Paid
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger-outline btn-sm"
                                disabled={isBusy}
                                onClick={() => handleSimulate(payment.id, 4)}
                                title="Simulate SkipCash StatusId=4 (Failed) webhook"
                              >
                                Simulate Failed
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {apiSpec && (
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 8 }}>
            Official SkipCash Request Structure
          </h2>
          <p className="card-description" style={{ marginBottom: 12 }}>
            Endpoint: <span className="mono">{config.sandboxEndpoint}</span>. Authorization uses Base64 HMAC-SHA256
            over the strictly ordered non-empty fields.
          </p>
          <pre className="code-block">{JSON.stringify(apiSpec, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
