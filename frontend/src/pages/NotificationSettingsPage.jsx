import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Loader2,
  Mail,
  RefreshCw,
  Save,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

const DEFAULT_TRIGGERS = {
  auditStarted: true,
  auditCompleted: true,
  auditFailed: true,
  criticalIssues: true,
  poorPerformance: true,
  reportAvailable: true,
};

const TRIGGER_ITEMS = [
  ['auditStarted', 'Audit Started', 'Notify when a new website audit begins.'],
  ['auditCompleted', 'Audit Completed', 'Send overall score, metadata summary, and report link.'],
  ['auditFailed', 'Audit Failed', 'Alert when an audit cannot reach or parse the website.'],
  ['criticalIssues', 'Critical Issues Detected', 'Immediate alert for HTTP errors, non-HTTPS, or low security headers.'],
  ['poorPerformance', 'Poor Performance Score', 'Alert when a performance score falls below 50/100.'],
  ['reportAvailable', 'Report Available', 'Notify when the complete audit report link is ready.'],
];

export default function NotificationSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  const [prefs, setPrefs] = useState(null);
  const [logs, setLogs] = useState([]);
  const [emailAddress, setEmailAddress] = useState('');
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [triggers, setTriggers] = useState(DEFAULT_TRIGGERS);
  const [feedback, setFeedback] = useState(null);

  const applyPreferences = useCallback((nextPrefs) => {
    setPrefs(nextPrefs);
    setEmailAddress(nextPrefs.emailAddress || '');
    setEmailEnabled(Boolean(nextPrefs.emailEnabled));
    setTriggers({
      ...DEFAULT_TRIGGERS,
      ...(nextPrefs.triggers || {}),
    });
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getNotificationPreferences();
      applyPreferences(res.preferences);
      setLogs(res.logs || []);
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Could not load notification settings.' });
    } finally {
      setLoading(false);
    }
  }, [applyPreferences]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleSavePreferences(event) {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.updateNotificationPreferences({
        emailAddress: emailAddress.trim(),
        emailEnabled,
        triggers,
      });
      applyPreferences(res.preferences);
      setFeedback({ variant: 'success', text: res.message || 'Notification preferences saved.' });
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Could not save notification preferences.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestEmail() {
    setTestingEmail(true);
    setFeedback(null);
    try {
      const res = await api.sendTestEmail(emailAddress.trim() || undefined);
      setFeedback({ variant: 'success', text: res.message || 'Test email sent.' });
      await loadAll();
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Failed to send test email.' });
    } finally {
      setTestingEmail(false);
    }
  }

  function toggleTrigger(key) {
    setTriggers((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  if (loading && !prefs) {
    return (
      <div className="loading-state">
        <Loader2 size={20} className="spinner" />
        <span>Loading notification settings...</span>
      </div>
    );
  }

  const emailConfigured = Boolean(prefs?.providerStatus?.emailConfigured);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notification Settings</h1>
          <p className="page-subtitle">
            Configure SMTP email notifications to receive website audit results, completion alerts, and critical issue warnings.
          </p>
        </div>
        <div className="btn-row">
          <Link to="/emails" className="btn btn-secondary btn-sm">
            <Mail size={14} /> Email History
          </Link>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}

      <form onSubmit={handleSavePreferences}>
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Mail size={18} color="#4f46e5" />
                Email Notifications (SMTP)
              </h2>
              <p className="card-description">
                Nodemailer integration using Gmail App Password or any custom SMTP server.
              </p>
            </div>
            <StatusBadge
              status={emailConfigured ? 'live' : 'disconnected'}
              label={emailConfigured ? 'SMTP Ready' : 'Not Configured'}
            />
          </div>

          {!emailConfigured && (
            <FeedbackBanner variant="warning">
              <strong>Not Configured:</strong> Add <span className="mono">EMAIL_HOST</span>,{' '}
              <span className="mono">EMAIL_PORT</span>, <span className="mono">EMAIL_USER</span>,{' '}
              <span className="mono">EMAIL_PASSWORD</span>, and <span className="mono">EMAIL_FROM</span> to{' '}
              <span className="mono">backend/.env</span>.
            </FeedbackBanner>
          )}

          <div className="form-stack">
            <div className="form-group">
              <label htmlFor="notify-email" className="form-label">
                Notification Email Address
              </label>
              <input
                id="notify-email"
                type="email"
                className="input"
                placeholder="you@example.com"
                value={emailAddress}
                onChange={(e) => setEmailAddress(e.target.value)}
              />
              <span className="form-help">
                Responsive HTML reports and alerts will be sent to this address.
              </span>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
              />
              <span className="checkbox-text">
                <strong>Enable email notifications</strong>
                <div className="form-help">
                  {prefs?.providerStatus?.emailFrom
                    ? `Sender: ${prefs.providerStatus.emailFrom}`
                    : 'Configure SMTP sender in backend/.env.'}
                </div>
              </span>
            </label>

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!emailConfigured || !emailAddress.trim() || testingEmail}
                onClick={handleTestEmail}
              >
                {testingEmail ? (
                  <>
                    <Loader2 size={14} className="spinner" /> Sending...
                  </>
                ) : (
                  <>
                    <Mail size={14} /> Send Test Email
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <div className="card" style={{ marginTop: 20 }}>
          <div className="card-header">
            <div>
              <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Bell size={18} />
                Notification Triggers
              </h2>
              <p className="card-description">
                Choose which audit lifecycle events trigger email notifications.
              </p>
            </div>
          </div>

          <div className="meta-grid" style={{ marginBottom: 18 }}>
            {TRIGGER_ITEMS.map(([key, label, desc]) => (
              <label key={key} className="checkbox-row" style={{ margin: 0 }}>
                <input
                  type="checkbox"
                  checked={Boolean(triggers[key])}
                  onChange={() => toggleTrigger(key)}
                />
                <span className="checkbox-text">
                  <strong>{label}</strong>
                  <div className="form-help">{desc}</div>
                </span>
              </label>
            ))}
          </div>

          <div className="btn-row">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 size={16} className="spinner" /> Saving...
                </>
              ) : (
                <>
                  <Save size={16} /> Save Notification Preferences
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      <div className="card" style={{ marginTop: 20 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Recent Notification Logs</h2>
            <p className="card-description">
              Audit trail of email delivery attempts (duplicate events are automatically prevented).
            </p>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="empty-state" style={{ padding: '24px 16px' }}>
            <Bell size={28} />
            <div className="empty-state-title">No notifications sent yet</div>
            <p style={{ marginBottom: 0 }}>
              Send a test email above or run a website audit to see delivery logs here.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Recipient</th>
                  <th>Status</th>
                  <th>Audit</th>
                  <th>Sent At</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="mono">{log.event_type}</td>
                    <td className="mono">{log.recipient || '—'}</td>
                    <td>
                      <StatusBadge status={log.status} />
                      {log.error_message && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--danger)', marginTop: 3 }}>
                          {log.error_message}
                        </div>
                      )}
                    </td>
                    <td className="mono">{log.audit_id ? `#${log.audit_id}` : '—'}</td>
                    <td>{formatDateTime(log.created_at)}</td>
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
