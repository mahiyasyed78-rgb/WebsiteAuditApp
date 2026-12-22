import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Send, MessageSquare, Code2, RefreshCw } from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function LeadFollowupPage() {
  const [searchParams] = useSearchParams();
  const initialAuditId = searchParams.get('auditId') || '';

  const [audits, setAudits] = useState([]);
  const [history, setHistory] = useState([]);
  const [statusInfo, setStatusInfo] = useState({ mode: 'mock', provider: 'meta', apiRequestStructure: null });
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [testPhone, setTestPhone] = useState('');
  const [auditId, setAuditId] = useState(initialAuditId);
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [messageBody, setMessageBody] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [lastApiSpec, setLastApiSpec] = useState(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [auditsRes, waStatusRes, historyRes] = await Promise.all([
        api.getAudits(),
        api.getWhatsAppStatus(),
        api.getWhatsAppHistory(),
      ]);
      setAudits(auditsRes.audits || []);
      setStatusInfo(waStatusRes);
      setHistory(historyRes.attempts || []);
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Could not load WhatsApp follow-up data.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSend(event) {
    event.preventDefault();
    setFeedback(null);

    if (!name.trim() || !testPhone.trim()) {
      setFeedback({ variant: 'danger', text: 'Please enter both the lead name and test phone number.' });
      return;
    }

    if (!whatsappConsent) {
      setFeedback({
        variant: 'danger',
        text: 'Explicit WhatsApp consent is required. Please check the consent checkbox before sending.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.sendWhatsApp({
        auditId: auditId ? Number(auditId) : null,
        name: name.trim(),
        testPhone: testPhone.trim(),
        whatsappConsent: true,
        messageBody: messageBody.trim() || undefined,
      });
      setLastApiSpec(res.apiRequestStructure || null);
      setFeedback({
        variant: res.mode === 'mock' ? 'warning' : 'success',
        text: res.note || 'Follow-up processed.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({ variant: 'danger', text: err.message || 'Failed to send WhatsApp follow-up.' });
      await loadAll().catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Lead Follow-up</h1>
          <p className="page-subtitle">
            Record a test lead with explicit consent and send a single WhatsApp follow-up via the official Cloud API or
            Twilio Sandbox.
          </p>
        </div>
        <div className="btn-row">
          <StatusBadge
            status={statusInfo.mode}
            label={
              statusInfo.mode === 'live'
                ? statusInfo.provider === 'twilio'
                  ? 'Twilio WhatsApp Sandbox (Live)'
                  : 'WhatsApp Cloud API (Live)'
                : 'WhatsApp Mock Mode'
            }
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAll}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {statusInfo.mode === 'mock' ? (
        <FeedbackBanner variant="warning">
          <strong>WhatsApp Mock Mode Active:</strong> No Meta Cloud API or Twilio credentials are configured in{' '}
          <span className="mono">backend/.env</span>. Submitting this form records the lead and message attempt in SQLite
          and displays the exact API request payload (with secrets redacted). No real WhatsApp message is sent.
        </FeedbackBanner>
      ) : statusInfo.provider === 'twilio' ? (
        <FeedbackBanner variant="info">
          <strong>Twilio WhatsApp Sandbox Mode:</strong> Messages are sent via Twilio&apos;s Programmable Messaging API.
          API acceptance (<span className="mono">queued</span>) is <strong>not</strong> treated as confirmed handset
          delivery. Make sure your test recipient has joined your Twilio Sandbox first.
        </FeedbackBanner>
      ) : (
        <FeedbackBanner variant="info">
          <strong>Official WhatsApp Cloud API Mode:</strong> API HTTP 200 acceptance only indicates Meta queued the
          message — it is <strong>not</strong> treated as confirmed handset delivery. Only organizer-approved test
          recipients are permitted.
        </FeedbackBanner>
      )}

      {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}

      <div className="two-col-grid">
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 14 }}>
            Send Single Follow-up Message
          </h2>
          <form onSubmit={handleSend} className="form-stack" noValidate>
            <div className="form-group">
              <label htmlFor="lead-name" className="form-label">
                Lead Name
              </label>
              <input
                id="lead-name"
                type="text"
                className="input"
                placeholder="e.g., Alex Morgan (Test)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="lead-phone" className="form-label">
                Test Phone Number
              </label>
              <input
                id="lead-phone"
                type="tel"
                className="input"
                placeholder="e.g., 97455501234"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                required
              />
              <span className="form-help">
                International format (digits with country code). Use only an approved test number — no real customers.
              </span>
            </div>

            <div className="form-group">
              <label htmlFor="lead-audit" className="form-label">
                Related Website Audit (optional)
              </label>
              <select
                id="lead-audit"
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

            <div className="form-group">
              <label htmlFor="lead-message" className="form-label">
                Message Preview / Override (optional)
              </label>
              <textarea
                id="lead-message"
                className="textarea"
                placeholder="Leave blank to use the default polite metadata audit follow-up message."
                value={messageBody}
                onChange={(e) => setMessageBody(e.target.value)}
              />
            </div>

            <label htmlFor="whatsapp-consent" className="checkbox-row">
              <input
                id="whatsapp-consent"
                type="checkbox"
                checked={whatsappConsent}
                onChange={(e) => setWhatsappConsent(e.target.checked)}
              />
              <span className="checkbox-text">
                <strong>I confirm explicit consent:</strong> This test recipient has opted in to receive this single
                WhatsApp follow-up message.
              </span>
            </label>

            <div className="btn-row">
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 size={16} className="spinner" />
                    Sending...
                  </>
                ) : (
                  <>
                    <Send size={16} />
                    Send WhatsApp Follow-up
                  </>
                )}
              </button>
            </div>
          </form>
        </div>

        <div className="card">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Code2 size={18} />
            {statusInfo.provider === 'twilio'
              ? 'Twilio WhatsApp API Structure'
              : 'Official WhatsApp Cloud API Structure'}
          </h2>
          <p className="card-description" style={{ marginBottom: 12 }}>
            {statusInfo.provider === 'twilio'
              ? 'Exact Twilio Programmable Messaging REST API request structure (secrets redacted).'
              : 'Exact Meta Graph API request structure implemented on the backend (secrets redacted).'}
          </p>
          <pre className="code-block">
            {JSON.stringify(lastApiSpec || statusInfo.apiRequestStructure || {}, null, 2)}
          </pre>
        </div>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Message Attempt History</h2>
            <p className="card-description">Stored in SQLite with provider message IDs when available.</p>
          </div>
        </div>

        {loading ? (
          <div className="loading-state">
            <Loader2 size={18} className="spinner" />
            <span>Loading message history...</span>
          </div>
        ) : history.length === 0 ? (
          <div className="empty-state">
            <MessageSquare size={32} />
            <div className="empty-state-title">No follow-up messages yet</div>
            <p>Submit the form above with consent checked to record a message attempt.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Test Phone</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th>Delivery Note</th>
                  <th>Provider Message ID</th>
                  <th>Date &amp; Time</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id}>
                    <td>{item.lead_name}</td>
                    <td className="mono">{item.lead_phone}</td>
                    <td><StatusBadge status={item.mode} /></td>
                    <td><StatusBadge status={item.status} /></td>
                    <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {item.delivery_status}
                      {item.error_message && (
                        <div style={{ color: 'var(--danger)', marginTop: 2 }}>{item.error_message}</div>
                      )}
                    </td>
                    <td className="mono">{item.provider_message_id || '—'}</td>
                    <td>{formatDateTime(item.created_at)}</td>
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
