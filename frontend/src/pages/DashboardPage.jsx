import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  SearchCheck,
  CreditCard,
  Loader2,
  RefreshCw,
  ArrowRight,
  Clock,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Bell,
} from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function DashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadDashboard() {
    setLoading(true);
    setError('');
    try {
      const result = await api.getDashboard();
      setData(result);
    } catch (err) {
      setError(err.message || 'Could not load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  if (loading) {
    return (
      <div className="loading-state">
        <Loader2 size={20} className="spinner" />
        <span>Loading dashboard...</span>
      </div>
    );
  }

  const stats = data?.stats || {
    totalAudits: 0,
    successfulAudits: 0,
    totalLeads: 0,
    totalEmails: 0,
    sentEmails: 0,
    failedEmails: 0,
    pendingEmails: 0,
    totalPayments: 0,
    pendingPayments: 0,
    paidPayments: 0,
    cancelledPayments: 0,
    failedPayments: 0,
    refundedPayments: 0,
  };
  const integrations = data?.integrations || {
    skipcashMode: 'sandbox',
    skipcashConfigured: false,
    extendedAuditPrice: '49.00',
    currency: 'QAR',
  };
  const activity = data?.activity || [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">
            Overview of website audits, email notifications, and Extended Audit payment orders.
          </p>
        </div>
        <div className="btn-row">
          <Link to="/notifications" className="btn btn-secondary">
            <Bell size={16} />
            Notification Settings
          </Link>
          <button type="button" className="btn btn-secondary" onClick={loadDashboard}>
            <RefreshCw size={16} />
            Refresh
          </button>
          <Link to="/audit/new" className="btn btn-primary">
            <SearchCheck size={16} />
            New Website Audit
          </Link>
        </div>
      </div>

      {error && <FeedbackBanner variant="danger">{error}</FeedbackBanner>}

      {!integrations.skipcashConfigured && (
        <FeedbackBanner variant="warning">
          <strong>Configuration Notice:</strong>{' '}
          {!integrations.skipcashConfigured &&
            'SkipCash credentials are not configured in backend/.env yet (live payments are disabled until configured).'}
        </FeedbackBanner>
      )}

      <section aria-label="Key metrics" className="stats-grid">
        <div className="stat-card">
          <div className="stat-top">
            <span>Total Website Audits</span>
            <SearchCheck size={17} />
          </div>
          <div className="stat-value">{stats.totalAudits}</div>
          <div className="stat-meta">{stats.successfulAudits} succeeded</div>
        </div>

        <div className="stat-card">
          <div className="stat-top">
            <span>Total Emails Sent</span>
            <Bell size={17} />
          </div>
          <div className="stat-value">{stats.totalEmails || 0}</div>
          <div className="stat-meta">
            {stats.sentEmails || 0} sent · {stats.failedEmails || 0} failed · {stats.pendingEmails || 0} pending
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-top">
            <span>Total Payment Orders</span>
            <CreditCard size={17} />
          </div>
          <div className="stat-value">{stats.totalPayments}</div>
          <div className="stat-meta">
            {integrations.currency} {integrations.extendedAuditPrice} fixed price
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-top">
            <span>Pending Payments</span>
            <Clock size={17} />
          </div>
          <div className="stat-value">{stats.pendingPayments}</div>
          <div className="stat-meta">Awaiting verified webhook</div>
        </div>

        <div className="stat-card">
          <div className="stat-top">
            <span>Paid Payments</span>
            <CheckCircle2 size={17} />
          </div>
          <div className="stat-value">{stats.paidPayments}</div>
          <div className="stat-meta">Confirmed via notification</div>
        </div>

        <div className="stat-card">
          <div className="stat-top">
            <span>Refunded Payments</span>
            <RotateCcw size={17} />
          </div>
          <div className="stat-value">{stats.refundedPayments || 0}</div>
          <div className="stat-meta">Confirmed refund status</div>
        </div>

        <div className="stat-card">
          <div className="stat-top">
            <span>Failed / Cancelled</span>
            <XCircle size={17} />
          </div>
          <div className="stat-value">{stats.failedPayments + (stats.cancelledPayments || 0)}</div>
          <div className="stat-meta">
            {stats.failedPayments} failed · {stats.cancelledPayments || 0} cancelled
          </div>
        </div>
      </section>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Recent Activity</h2>
            <p className="card-description">Latest audit runs and payment updates stored in SQLite.</p>
          </div>
          <Link to="/history" className="btn btn-secondary btn-sm">
            View Audit History <ArrowRight size={14} />
          </Link>
        </div>

        {activity.length === 0 ? (
          <div className="empty-state">
            <SearchCheck size={32} />
            <div className="empty-state-title">No activity yet</div>
            <p>Run your first website audit to start tracking metadata inspections and payment orders.</p>
            <Link to="/audit/new" className="btn btn-primary">
              Run First Audit
            </Link>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Item</th>
                  <th>Status</th>
                  <th>Detail</th>
                  <th>Date &amp; Time</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((item) => (
                  <tr key={`${item.type}-${item.id}`}>
                    <td>
                      <span className="badge badge-neutral" style={{ textTransform: 'capitalize' }}>
                        {item.type}
                      </span>
                    </td>
                    <td className="url-cell" title={item.title}>
                      {item.title}
                    </td>
                    <td>
                      <StatusBadge status={item.status} />
                    </td>
                    <td className="mono">{item.detail ?? '—'}</td>
                    <td>{formatDateTime(item.created_at)}</td>
                    <td>
                      {item.type === 'audit' && (
                        <Link to={`/audits/${item.id}`} className="btn btn-secondary btn-sm">
                          Open
                        </Link>
                      )}
                      {item.type === 'email' && (
                        <Link to="/emails" className="btn btn-secondary btn-sm">
                          View
                        </Link>
                      )}
                      {item.type === 'payment' && (
                        <Link to="/payments" className="btn btn-secondary btn-sm">
                          View
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
