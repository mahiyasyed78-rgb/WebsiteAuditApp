import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Loader2, SearchCheck, RefreshCw } from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function AuditHistoryPage() {
  const [audits, setAudits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadHistory() {
    setLoading(true);
    setError('');
    try {
      const res = await api.getAudits();
      setAudits(res.audits || []);
    } catch (err) {
      setError(err.message || 'Could not load audit history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadHistory();
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit History</h1>
          <p className="page-subtitle">
            All persisted website audits stored in SQLite. Open any record to inspect its complete metadata results.
          </p>
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={loadHistory}>
            <RefreshCw size={16} /> Refresh
          </button>
          <Link to="/audit/new" className="btn btn-primary">
            <SearchCheck size={16} /> New Audit
          </Link>
        </div>
      </div>

      {error && <FeedbackBanner variant="danger">{error}</FeedbackBanner>}

      <div className="card">
        {loading ? (
          <div className="loading-state">
            <Loader2 size={20} className="spinner" />
            <span>Loading audit history...</span>
          </div>
        ) : audits.length === 0 ? (
          <div className="empty-state">
            <History size={34} />
            <div className="empty-state-title">No audits saved yet</div>
            <p>Once you run a website audit, it will remain persisted here even after restarting the server.</p>
            <Link to="/audit/new" className="btn btn-primary">
              Run Website Audit
            </Link>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Website URL</th>
                  <th>Date &amp; Time</th>
                  <th>HTTP Status</th>
                  <th>Audit Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {audits.map((audit) => (
                  <tr key={audit.id}>
                    <td className="mono">#{audit.id}</td>
                    <td className="url-cell" title={audit.final_url || audit.original_url}>
                      {audit.final_url || audit.original_url}
                    </td>
                    <td>{formatDateTime(audit.created_at)}</td>
                    <td className="mono">{audit.http_status ?? '—'}</td>
                    <td>
                      <StatusBadge status={audit.audit_status} />
                    </td>
                    <td>
                      <Link to={`/audits/${audit.id}`} className="btn btn-secondary btn-sm">
                        View Results
                      </Link>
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
