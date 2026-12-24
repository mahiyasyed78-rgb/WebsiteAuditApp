import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  Copy,
  Check,
  Eye,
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

function isSafeExternalUrl(url) {
  if (!url) return false;
  return /^https?:\/\//i.test(String(url).trim());
}

function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `idem-${crypto.randomUUID()}`;
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function PaymentsPage() {
  const [searchParams] = useSearchParams();
  const initialAuditId = searchParams.get('auditId') || '';

  const [config, setConfig] = useState({
    serviceName: 'Extended Website Audit',
    amount: '49.00',
    currency: 'QAR',
    mode: 'sandbox',
    environment: 'sandbox',
    isConfigured: false,
    adminAccessConfigured: false,
    hasClientId: false,
    hasWebhookKey: false,
    configurationErrors: [],
  });
  const [audits, setAudits] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [adminToken, setAdminToken] = useState('');
  const [adminTokenInput, setAdminTokenInput] = useState('');
  const [adminAccessError, setAdminAccessError] = useState('');

  const [auditId, setAuditId] = useState(initialAuditId);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(createIdempotencyKey);

  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [redirecting, setRedirecting] = useState(false);
  const [busyPaymentId, setBusyPaymentId] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [latestOrder, setLatestOrder] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  async function loadPayments(token = adminToken) {
    if (!token) {
      setPayments([]);
      return;
    }

    setPaymentsLoading(true);
    setAdminAccessError('');
    try {
      const response = await api.getPayments(token);
      setPayments(response.payments || []);
    } catch (err) {
      setPayments([]);
      setAdminAccessError(err.message || 'Could not load payment records.');
      if (err.status === 401) setAdminToken('');
    } finally {
      setPaymentsLoading(false);
    }
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [cfgRes, auditsRes] = await Promise.all([
        api.getPaymentConfig(),
        api.getAudits(),
      ]);
      setConfig(cfgRes);
      setAudits(auditsRes.audits || []);
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Could not load payment data.' });
    } finally {
      setLoading(false);
    }
    if (adminToken) await loadPayments(adminToken);
  }

  useEffect(() => {
    loadAll();
  }, []);

  function resetIdempotencyKey() {
    setIdempotencyKey(createIdempotencyKey());
  }

  async function handleAdminUnlock(event) {
    event.preventDefault();
    const token = adminTokenInput.trim();
    if (!token) {
      setAdminAccessError('Enter the payment administrator token to view stored payment records.');
      return;
    }

    setPaymentsLoading(true);
    setAdminAccessError('');
    try {
      const response = await api.getPayments(token);
      setPayments(response.payments || []);
      setAdminToken(token);
      setAdminTokenInput('');
    } catch (err) {
      setPayments([]);
      setAdminAccessError(err.message || 'Payment administrator authorization failed.');
    } finally {
      setPaymentsLoading(false);
    }
  }

  function lockAdminPayments() {
    setAdminToken('');
    setAdminTokenInput('');
    setPayments([]);
    setAdminAccessError('');
  }

  async function handlePayNow(event) {
    event.preventDefault();
    if (submitLockRef.current || submitting || redirecting) return;
    submitLockRef.current = true;
    setFeedback(null);

    // Read DOM values as a fallback so browser autofill / extensions that skip onChange still submit properly
    const formData = new FormData(event.currentTarget);
    const resolvedFirstName = (firstName || String(formData.get('firstName') || '')).trim();
    const resolvedLastName = (lastName || String(formData.get('lastName') || '')).trim();
    const resolvedEmail = (email || String(formData.get('email') || '')).trim();
    const resolvedPhone = (phone || String(formData.get('phone') || '')).trim();
    const customerName = [resolvedFirstName, resolvedLastName].filter(Boolean).join(' ').trim();

    if (!resolvedFirstName) {
      setFeedback({
        variant: 'danger',
        text: 'Please enter your First Name before clicking Pay Now (placeholder text is not submitted).',
      });
      return;
    }
    if (!resolvedEmail) {
      setFeedback({
        variant: 'danger',
        text: 'Please enter your Email Address before clicking Pay Now.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        auditId: auditId ? Number(auditId) : null,
        amount: config.amount,
        firstName: resolvedFirstName,
        lastName: resolvedLastName || undefined,
        customerName: customerName || undefined,
        email: resolvedEmail,
        phone: resolvedPhone || undefined,
      };

      const res = await api.createPayment(payload, idempotencyKey);
      const payUrl = res.payUrl || res.payment?.checkout_url;
      setLatestOrder(res.payment);
      resetIdempotencyKey();

      if (payUrl && isSafeExternalUrl(payUrl)) {
        setRedirecting(true);
        setFeedback({
          variant: 'info',
          text: 'SkipCash payment session created. Redirecting you to the hosted SkipCash checkout page...',
        });
        window.location.assign(payUrl);
        return;
      }

      setFeedback({
        variant: 'warning',
        text: res.note || 'Payment order created, awaiting SkipCash checkout URL.',
      });
      await loadAll();
    } catch (err) {
      if (err.payload?.payment) setLatestOrder(err.payload.payment);
      setFeedback({
        variant:
          err.code === 'PAYMENT_PENDING' ||
          err.code === 'PAYMENT_STATUS_UNVERIFIED' ||
          err.payload?.payment?.status === 'pending'
            ? 'warning'
            : 'danger',
        text: err.message || 'Could not initiate payment.',
      });
      await loadAll().catch(() => {});
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleVerify(paymentId) {
    setBusyPaymentId(paymentId);
    setFeedback(null);
    try {
      const res = await api.verifyPayment(paymentId, adminToken);
      setFeedback({
        variant:
          res.payment.status === 'paid'
            ? 'success'
            : res.payment.status === 'failed'
              ? 'danger'
              : res.payment.status === 'refunded'
                ? 'warning'
              : res.payment.status === 'cancelled'
                ? 'warning'
                : 'info',
        text: res.message,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Failed to verify payment.' });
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

  const envLabel = config.environment === 'production' ? 'Production' : 'Sandbox';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Extended Audit Payments</h1>
          <p className="page-subtitle">
            Official SkipCash Payment Gateway checkout with HMAC-SHA256 authentication, hosted redirect, webhook verification, and backend status checks.
          </p>
        </div>
        <div className="btn-row">
          <StatusBadge
            status={config.isConfigured ? config.environment : 'pending'}
            label={config.isConfigured ? `SkipCash ${envLabel}` : 'Setup Required'}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAll} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {!config.isConfigured ? (
        <FeedbackBanner variant="warning">
          <strong>SkipCash NOT CONFIGURED:</strong>{' '}
          {config.configurationErrors?.length > 0 ? (
            <ul style={{ margin: '8px 0 0 20px' }}>
              {config.configurationErrors.map((issue) => <li key={issue}>{issue}</li>)}
            </ul>
          ) : (
            <>Check the SkipCash settings in <span className="mono">backend/.env</span> and restart the backend.</>
          )}{' '}
          Mock/simulated payments are disabled.
        </FeedbackBanner>
      ) : (
        <FeedbackBanner variant="info">
          <strong>SkipCash {envLabel} Mode Active:</strong> Clicking <strong>Pay Now</strong> creates a signed{' '}
          <span className="mono">POST /api/v1/payments</span> request on the backend and redirects you to SkipCash&apos;s
          hosted checkout page. Orders are marked <strong>Paid</strong> only after trusted webhook or server-side verification.
        </FeedbackBanner>
      )}

      {config.isConfigured && (!config.hasClientId || !config.hasWebhookKey) && (
        <FeedbackBanner variant="warning">
          <strong>Incomplete Verification Config:</strong>{' '}
          {!config.hasClientId && (
            <>
              <span className="mono">SKIPCASH_CLIENT_ID</span> is missing (required for{' '}
              <span className="mono">GET /api/v1/payments/&#123;id&#125;</span> verification).{' '}
            </>
          )}
          {!config.hasWebhookKey && (
            <>
              <span className="mono">SKIPCASH_WEBHOOK_KEY</span> is missing (required for verifying incoming webhooks).
            </>
          )}
        </FeedbackBanner>
      )}

      {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}

      {latestOrder && (
        <div className="card payment-summary-banner">
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 600, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
              Latest Transaction
            </div>
            <div style={{ marginTop: 4, fontWeight: 700, fontSize: '1.05rem' }}>
              {latestOrder.currency} {latestOrder.amount} — <span className="mono">{latestOrder.transaction_id}</span>
            </div>
            <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <StatusBadge status={latestOrder.status} />
              <StatusBadge status={latestOrder.environment || latestOrder.mode} />
              {latestOrder.provider_reference && (
                <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  SkipCash ID: {latestOrder.provider_reference}
                </span>
              )}
            </div>
          </div>
          <div className="btn-row">
            {isSafeExternalUrl(latestOrder.checkout_url) && (
              <a
                href={latestOrder.checkout_url}
                className="btn btn-primary btn-sm"
              >
                Continue to SkipCash Checkout <ExternalLink size={13} />
              </a>
            )}
            <Link to={`/payments/status/${encodeURIComponent(latestOrder.transaction_id)}`} className="btn btn-secondary btn-sm">
              <Eye size={14} /> View Payment Status
            </Link>
          </div>
        </div>
      )}

      <div className="card">
        <div className="price-highlight">
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--primary)' }}>
              Fixed-Price Service Package
            </div>
            <h2 style={{ margin: '4px 0 4px', fontSize: '1.25rem' }}>{config.serviceName}</h2>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Extended website review notes, metadata tag recommendations, and priority follow-up support.
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="price-amount">
              {config.currency} {config.amount}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              One-time SkipCash {envLabel.toLowerCase()} payment
            </div>
          </div>
        </div>

        <form onSubmit={handlePayNow} className="form-stack">
          <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: -6 }}>
            Customer Details
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="pay-first-name" className="form-label">
                First Name *
              </label>
              <input
                id="pay-first-name"
                name="firstName"
                type="text"
                autoComplete="given-name"
                className="input"
                placeholder="John"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                  resetIdempotencyKey();
                }}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="pay-last-name" className="form-label">
                Last Name *
              </label>
              <input
                id="pay-last-name"
                name="lastName"
                type="text"
                autoComplete="family-name"
                className="input"
                placeholder="Doe"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                  resetIdempotencyKey();
                }}
                required
              />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="pay-email" className="form-label">
                Email Address *
              </label>
              <input
                id="pay-email"
                name="email"
                type="email"
                autoComplete="email"
                className="input"
                placeholder="john.doe@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  resetIdempotencyKey();
                }}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="pay-phone" className="form-label">
                Phone Number *
              </label>
              <input
                id="pay-phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                className="input"
                placeholder="+97455501234"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  resetIdempotencyKey();
                }}
                required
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
              onChange={(e) => {
                setAuditId(e.target.value);
                resetIdempotencyKey();
              }}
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
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!config.isConfigured || submitting || redirecting}
            >
              {submitting || redirecting ? (
                <>
                  <Loader2 size={16} className="spinner" />
                  {redirecting ? 'Redirecting to SkipCash...' : 'Creating Payment Request...'}
                </>
              ) : (
                <>
                  <CreditCard size={16} />
                  Pay Now — {config.currency} {config.amount}
                </>
              )}
            </button>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              <ShieldCheck size={15} color="#047857" />
              Amount verified server-side. Hosted checkout keeps card details off this app.
            </span>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Payment Transactions</h2>
            <p className="card-description">
              Orders stored in SQLite. Duplicate requests and replayed webhooks are acknowledged safely without repeating state changes.
            </p>
          </div>
        </div>

        {!config.adminAccessConfigured ? (
          <FeedbackBanner variant="warning">
            Configure a strong <span className="mono">PAYMENTS_ADMIN_TOKEN</span> (at least 32 characters) in{' '}
            <span className="mono">backend/.env</span> and restart the backend to access stored payment records.
          </FeedbackBanner>
        ) : !adminToken ? (
          <form onSubmit={handleAdminUnlock} className="form-stack">
            {adminAccessError && <FeedbackBanner variant="danger">{adminAccessError}</FeedbackBanner>}
            <div className="form-group">
              <label htmlFor="payments-admin-token" className="form-label">
                Payment Administrator Token
              </label>
              <input
                id="payments-admin-token"
                type="password"
                autoComplete="off"
                className="input"
                value={adminTokenInput}
                onChange={(event) => setAdminTokenInput(event.target.value)}
              />
              <span className="form-help">
                The token is sent only to the backend and kept in memory for this page session; it is not saved in browser storage.
              </span>
            </div>
            <div>
              <button type="submit" className="btn btn-primary" disabled={paymentsLoading}>
                {paymentsLoading ? 'Checking access...' : 'Unlock Payment Records'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="btn-row" style={{ justifyContent: 'flex-end', marginBottom: 12 }}>
              <span className="form-help">Payment administrator access is active for this page session.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={lockAdminPayments}>
                Lock Payment Records
              </button>
            </div>
            {adminAccessError && <FeedbackBanner variant="danger">{adminAccessError}</FeedbackBanner>}
            {paymentsLoading ? (
          <div className="loading-state">
            <Loader2 size={18} className="spinner" />
            <span>Loading payment orders...</span>
          </div>
            ) : payments.length === 0 ? (
          <div className="empty-state">
            <CreditCard size={32} />
            <div className="empty-state-title">No payment orders yet</div>
            <p>Payment orders will appear here after they are created.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Transaction / Payment Ref</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Environment</th>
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
                        <StatusBadge status={payment.environment || payment.mode} />
                      </td>
                      <td className="mono">
                        {payment.event_count || 0} / {payment.duplicate_event_count || 0}
                      </td>
                      <td>{formatDateTime(payment.updated_at)}</td>
                      <td>
                        <div className="btn-row">
                          <Link
                            to={`/payments/status/${encodeURIComponent(payment.transaction_id)}`}
                            className="btn btn-secondary btn-sm"
                          >
                            <Eye size={13} /> Status
                          </Link>
                          {payment.status === 'pending' && isSafeExternalUrl(payment.checkout_url) && (
                            <a href={payment.checkout_url} className="btn btn-secondary btn-sm">
                              Pay URL <ExternalLink size={12} />
                            </a>
                          )}
                          {(payment.mode === 'sandbox' || payment.mode === 'production') && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={isBusy}
                              onClick={() => handleVerify(payment.id)}
                            >
                              {isBusy ? <Loader2 size={12} className="spinner" /> : <ShieldCheck size={12} />} Verify
                            </button>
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
          </>
        )}
      </div>
    </div>
  );
}
