import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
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

const STATUS_ID_LABELS = {
  0: 'New',
  1: 'Pending',
  2: 'Paid',
  3: 'Canceled',
  4: 'Failed',
  5: 'Rejected',
  6: 'Refunded',
  7: 'Pending refund',
  8: 'Refund failed',
  12: 'Customer started payment process',
};

const STATUS_META = {
  paid: {
    icon: CheckCircle2,
    className: 'status-hero-paid',
    title: 'Payment Verified & Paid',
    description:
      'Your Extended Website Audit payment has been confirmed by the backend via SkipCash server-side verification or a signed webhook notification.',
  },
  pending: {
    icon: Clock,
    className: 'status-hero-pending',
    title: 'Payment Pending Confirmation',
    description:
      'Final confirmation has not been received yet. Browser redirect parameters alone never mark a payment as Paid.',
  },
  cancelled: {
    icon: Ban,
    className: 'status-hero-cancelled',
    title: 'Payment Cancelled',
    description:
      'This payment was cancelled before completion. You can safely start a new payment when ready.',
  },
  expired: {
    icon: Clock,
    className: 'status-hero-cancelled',
    title: 'Payment Expired',
    description: 'SkipCash confirmed that this payment link has expired. You can safely start a new payment.',
  },
  failed: {
    icon: XCircle,
    className: 'status-hero-failed',
    title: 'Payment Failed',
    description:
      'This payment could not be completed or was rejected by the gateway. Please review the details below or try again.',
  },
  refunded: {
    icon: RotateCcw,
    className: 'status-hero-cancelled',
    title: 'Payment Refunded',
    description: 'SkipCash has confirmed that this payment was refunded.',
  },
};

export default function PaymentStatusPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const autoVerifiedRef = useRef('');

  // Support route param (/payments/status/:id) and SkipCash return URL query params
  const lookupRef =
    id ||
    searchParams.get('id') ||
    searchParams.get('paymentId') ||
    searchParams.get('transactionId') ||
    searchParams.get('transId') ||
    '';

  const [payment, setPayment] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(Boolean(lookupRef));
  const [verifying, setVerifying] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [error, setError] = useState('');

  const loadPayment = useCallback(async () => {
    if (!lookupRef) {
      setLoading(false);
      return null;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.getPaymentByReference(lookupRef);
      setPayment(res.payment);
      setEvents(res.events || []);
      return res.payment;
    } catch (err) {
      setError(err.message || 'Could not load payment status.');
      setPayment(null);
      setEvents([]);
      return null;
    } finally {
      setLoading(false);
    }
  }, [lookupRef]);

  const verifyWithBackend = useCallback(async (targetId, silentOnMissingClientId = false) => {
    setVerifying(true);
    setFeedback(null);
    try {
      const res = await api.verifyPaymentByReference(targetId);
      setPayment(res.payment);
      setEvents(res.events || []);
      setFeedback({
        variant:
          res.payment.status === 'paid'
            ? 'success'
            : res.payment.status === 'failed'
              ? 'danger'
              : res.payment.status === 'cancelled'
                ? 'warning'
                : res.payment.status === 'expired'
                  ? 'warning'
                : res.payment.status === 'refunded'
                  ? 'warning'
                  : 'info',
        text: res.message || 'Payment status verified with SkipCash.',
      });
    } catch (err) {
      if (silentOnMissingClientId && err.code === 'SKIPCASH_CLIENT_ID_MISSING') {
        setFeedback({
          variant: 'warning',
          text: 'Payment is awaiting webhook confirmation. Add SKIPCASH_CLIENT_ID to backend/.env to enable direct backend verification.',
        });
      } else {
        setFeedback({
          variant: 'danger',
          text: err.message || 'Backend payment verification failed.',
        });
      }
    } finally {
      setVerifying(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    loadPayment().then((loaded) => {
      if (!active || !loaded) return;
      // When returning from SkipCash checkout while order is still pending,
      // automatically run trusted server-side verification once.
      const shouldAutoVerify =
        searchParams.size > 0 &&
        loaded.status === 'pending' &&
        (loaded.mode === 'sandbox' || loaded.mode === 'production') &&
        autoVerifiedRef.current !== loaded.transaction_id;

      if (shouldAutoVerify) {
        autoVerifiedRef.current = loaded.transaction_id;
        verifyWithBackend(loaded.transaction_id, true);
      }
    });
    return () => {
      active = false;
    };
  }, [loadPayment, searchParams.size, verifyWithBackend]);

  const meta = STATUS_META[payment?.status] || STATUS_META.pending;
  const StatusIcon = meta.icon;
  const statusIdLabel =
    payment?.status === 'expired'
      ? 'Expired'
      : payment?.last_status_id !== null && payment?.last_status_id !== undefined
        ? STATUS_ID_LABELS[payment.last_status_id] || `Status ${payment.last_status_id}`
        : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to="/payments" className="btn btn-secondary btn-sm" style={{ marginBottom: 10 }}>
            <ArrowLeft size={14} /> Back to Payments
          </Link>
          <h1 className="page-title">Payment Status</h1>
          <p className="page-subtitle">
            Authoritative transaction state verified exclusively by the backend database, signed webhooks, and SkipCash API.
          </p>
        </div>
        {payment && (
          <div className="btn-row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadPayment} disabled={loading || verifying}>
              <RefreshCw size={14} /> Refresh
            </button>
            {(payment.mode === 'sandbox' || payment.mode === 'production') && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => verifyWithBackend(payment.transaction_id)}
                disabled={verifying}
              >
                {verifying ? (
                  <>
                    <Loader2 size={14} className="spinner" /> Verifying...
                  </>
                ) : (
                  <>
                    <ShieldCheck size={14} /> Verify with SkipCash
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {!lookupRef && (
        <FeedbackBanner variant="warning">
          No payment reference was provided in the URL. Open a transaction from the{' '}
          <Link to="/payments">Payments page</Link> to inspect its verified status.
        </FeedbackBanner>
      )}

      {searchParams.size > 0 && (
        <FeedbackBanner variant="info">
          <strong>Security Notice:</strong> Return URL query parameters are never trusted as proof of payment. Status
          shown below comes strictly from trusted server-side verification.
        </FeedbackBanner>
      )}

      {error && <FeedbackBanner variant="danger">{error}</FeedbackBanner>}
      {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}

      {loading ? (
        <div className="loading-state">
          <Loader2 size={20} className="spinner" />
          <span>Checking backend payment status...</span>
        </div>
      ) : payment ? (
        <>
          <div className={`card status-hero ${meta.className}`}>
            <div className="status-hero-icon" aria-hidden="true">
              <StatusIcon size={34} />
            </div>
            <div className="status-hero-body">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{meta.title}</h2>
                <StatusBadge status={payment.status} />
                <StatusBadge status={payment.environment || payment.mode} />
              </div>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.93rem' }}>
                {meta.description}
              </p>
              <div className="btn-row" style={{ marginTop: 14 }}>
                {payment.status === 'pending' && isSafeExternalUrl(payment.checkout_url) && (
                  <a href={payment.checkout_url} className="btn btn-primary btn-sm">
                    Continue to SkipCash Checkout <ExternalLink size={13} />
                  </a>
                )}
                {(payment.status === 'failed' || payment.status === 'cancelled' || payment.status === 'expired') && (
                  <Link
                    to={payment.audit_id ? `/payments?auditId=${payment.audit_id}` : '/payments'}
                    className="btn btn-primary btn-sm"
                  >
                    Try Payment Again
                  </Link>
                )}
              </div>
            </div>
          </div>

          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 14 }}>
              Transaction Details
            </h2>
            <div className="meta-grid">
              <div className="meta-item">
                <div className="meta-label">Service</div>
                <div className="meta-value">{payment.service_name}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Amount</div>
                <div className="meta-value" style={{ fontWeight: 700 }}>
                  {payment.currency} {payment.amount}
                </div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Merchant Transaction ID</div>
                <div className="meta-value mono">{payment.transaction_id}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">SkipCash Payment ID</div>
                <div className="meta-value mono">{payment.provider_reference || '—'}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">SkipCash Status</div>
                <div className="meta-value">
                  {statusIdLabel ? `${statusIdLabel} (StatusId ${payment.last_status_id})` : '—'}
                </div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Environment</div>
                <div className="meta-value" style={{ textTransform: 'capitalize' }}>
                  {payment.environment || payment.mode}
                </div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Verified At</div>
                <div className="meta-value">{formatDateTime(payment.verified_at)}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Created At</div>
                <div className="meta-value">{formatDateTime(payment.created_at)}</div>
              </div>
              <div className="meta-item">
                <div className="meta-label">Updated At</div>
                <div className="meta-value">{formatDateTime(payment.updated_at)}</div>
              </div>
              {payment.audit_id && (
                <div className="meta-item">
                  <div className="meta-label">Linked Audit</div>
                  <div className="meta-value">
                    <Link to={`/audits/${payment.audit_id}`}>Audit #{payment.audit_id}</Link>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>
              Webhook &amp; Verification Event Log
            </h2>
            <p className="card-description" style={{ marginBottom: 14 }}>
              Cryptographically verified notifications and server-side verification checks recorded idempotently.
            </p>
            {events.length === 0 ? (
              <div className="empty-state" style={{ padding: '24px 16px' }}>
                <Clock size={26} />
                <div className="empty-state-title">No verification events yet</div>
                <p style={{ marginBottom: 0 }}>
                  Events appear here once SkipCash delivers a signed webhook or server-side verification runs.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Event ID</th>
                      <th>StatusId</th>
                      <th>Status Label</th>
                      <th>Mapped Status</th>
                      <th>Signature Verified</th>
                      <th>Duplicates Suppressed</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => (
                      <tr key={ev.id}>
                        <td className="mono">#{ev.id}</td>
                        <td className="mono">{ev.status_id ?? '—'}</td>
                        <td>{STATUS_ID_LABELS[ev.status_id] || '—'}</td>
                        <td>
                          <StatusBadge status={ev.mapped_status} />
                        </td>
                        <td>
                          {ev.signature_verified ? (
                            <span className="badge badge-success">Verified</span>
                          ) : (
                            <span className="badge badge-danger">Unverified</span>
                          )}
                        </td>
                        <td className="mono">{ev.duplicate_count || 0}</td>
                        <td>{formatDateTime(ev.received_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
