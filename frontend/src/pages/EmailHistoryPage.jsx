import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Loader2, Mail, RefreshCw, SearchCheck, X } from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function EmailHistoryPage() {
  const [emails, setEmails] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedEmail, setSelectedEmail] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [contentMode, setContentMode] = useState('html'); // 'html' | 'text'

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getEmailHistory(statusFilter);
      setEmails(res.emails || []);
    } catch (err) {
      setError(err.message || 'Could not load email history.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  async function handleViewEmail(id) {
    setModalLoading(true);
    setContentMode('html');
    setSelectedEmail({ id });
    try {
      const res = await api.getEmailById(id);
      setSelectedEmail(res.email);
    } catch (err) {
      setError(err.message || 'Could not load email details.');
      setSelectedEmail(null);
    } finally {
      setModalLoading(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Email History</h1>
          <p className="page-subtitle">
            All persisted audit emails stored in SQLite. Open any record to view its complete HTML or plain-text content.
          </p>
        </div>
        <div className="btn-row">
          <select
            className="select"
            style={{ width: 'auto', minWidth: 140 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter email status"
          >
            <option value="">All Statuses</option>
            <option value="sent">Sent</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadHistory}>
            <RefreshCw size={15} /> Refresh
          </button>
          <Link to="/audits/latest" className="btn btn-primary btn-sm">
            <Mail size={15} /> Compose Audit Email
          </Link>
        </div>
      </div>

      {error && <FeedbackBanner variant="danger">{error}</FeedbackBanner>}

      <div className="card">
        {loading ? (
          <div className="loading-state">
            <Loader2 size={20} className="spinner" />
            <span>Loading email history...</span>
          </div>
        ) : emails.length === 0 ? (
          <div className="empty-state">
            <Mail size={34} />
            <div className="empty-state-title">No emails recorded yet</div>
            <p>Open any completed audit and send an email preview to see it persisted here.</p>
            <Link to="/audits/latest" className="btn btn-primary">
              Open Latest Audit
            </Link>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Recipient</th>
                  <th>Subject</th>
                  <th>Website URL</th>
                  <th>Date &amp; Time</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {emails.map((item) => {
                  const websiteUrl = item.audit_final_url || item.audit_original_url || '—';
                  return (
                    <tr key={item.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.recipient}</div>
                        {item.lead_name && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                            {item.lead_name}
                          </div>
                        )}
                      </td>
                      <td className="url-cell" title={item.subject}>
                        {item.subject}
                      </td>
                      <td className="url-cell" title={websiteUrl}>
                        {websiteUrl}
                      </td>
                      <td>{formatDateTime(item.sent_at || item.created_at)}</td>
                      <td>
                        <StatusBadge status={item.status} />
                        {item.error_details && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--danger)', marginTop: 3 }}>
                            {item.error_details}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="btn-row">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleViewEmail(item.id)}
                          >
                            <Eye size={13} /> View Email
                          </button>
                          {item.audit_id && (
                            <Link
                              to={`/audits/${item.audit_id}`}
                              className="btn btn-secondary btn-sm"
                            >
                              <SearchCheck size={13} /> View Audit
                            </Link>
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

      {/* Email Detail Modal */}
      {selectedEmail && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="email-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedEmail(null);
          }}
        >
          <div className="modal-card" style={{ maxWidth: 740 }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Mail size={19} color="#4f46e5" />
                <h3 id="email-detail-title" style={{ margin: 0, fontSize: '1.08rem' }}>
                  Email Record #{selectedEmail.id}
                </h3>
                {selectedEmail.status && <StatusBadge status={selectedEmail.status} />}
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close email detail"
                onClick={() => setSelectedEmail(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body">
              {modalLoading ? (
                <div className="loading-state">
                  <Loader2 size={18} className="spinner" />
                  <span>Loading full email content...</span>
                </div>
              ) : (
                <>
                  <div className="meta-grid" style={{ marginBottom: 14 }}>
                    <div className="meta-item" style={{ padding: '10px 12px' }}>
                      <div className="meta-label">Recipient</div>
                      <div className="meta-value">{selectedEmail.recipient}</div>
                    </div>
                    <div className="meta-item" style={{ padding: '10px 12px' }}>
                      <div className="meta-label">Sent / Created</div>
                      <div className="meta-value">
                        {formatDateTime(selectedEmail.sent_at || selectedEmail.created_at)}
                      </div>
                    </div>
                    <div className="meta-item" style={{ padding: '10px 12px', gridColumn: '1 / -1' }}>
                      <div className="meta-label">Subject</div>
                      <div className="meta-value" style={{ fontWeight: 600 }}>{selectedEmail.subject}</div>
                    </div>
                    {selectedEmail.provider_message_id && (
                      <div className="meta-item" style={{ padding: '10px 12px', gridColumn: '1 / -1' }}>
                        <div className="meta-label">Provider Message ID</div>
                        <div className="meta-value mono">{selectedEmail.provider_message_id}</div>
                      </div>
                    )}
                    {selectedEmail.error_details && (
                      <div className="meta-item" style={{ padding: '10px 12px', gridColumn: '1 / -1', background: 'var(--danger-bg)', borderColor: 'var(--danger-border)' }}>
                        <div className="meta-label" style={{ color: 'var(--danger)' }}>Error Details</div>
                        <div className="meta-value" style={{ color: 'var(--danger)' }}>{selectedEmail.error_details}</div>
                      </div>
                    )}
                  </div>

                  <div className="btn-row" style={{ marginBottom: 10 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${contentMode === 'html' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setContentMode('html')}
                    >
                      HTML Preview
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${contentMode === 'text' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setContentMode('text')}
                    >
                      Plain Text
                    </button>
                  </div>

                  {contentMode === 'html' ? (
                    <iframe
                      title="Saved Email HTML Content"
                      className="email-preview-iframe"
                      style={{ height: 420, border: '1px solid var(--border)', borderRadius: 8 }}
                      sandbox=""
                      srcDoc={selectedEmail.body_html || ''}
                    />
                  ) : (
                    <pre className="code-block" style={{ whiteSpace: 'pre-wrap' }}>
                      {selectedEmail.body_text || selectedEmail.description || 'No plain text body stored.'}
                    </pre>
                  )}
                </>
              )}
            </div>

            <div className="modal-footer">
              {selectedEmail.audit_id && (
                <Link to={`/audits/${selectedEmail.audit_id}`} className="btn btn-secondary">
                  <SearchCheck size={14} /> View Audit #{selectedEmail.audit_id}
                </Link>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setSelectedEmail(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
