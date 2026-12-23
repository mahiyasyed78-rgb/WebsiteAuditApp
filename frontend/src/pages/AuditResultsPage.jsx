import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Loader2,
  SearchCheck,
  CreditCard,
  Mail,
  ArrowLeft,
  ExternalLink,
} from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import FeedbackBanner from '../components/FeedbackBanner.jsx';
import AuditEmailDraft from '../components/AuditEmailDraft.jsx';

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function MetadataField({ label, value, isLink = false }) {
  const missing = value === null || value === undefined || String(value).trim() === '';
  return (
    <div className="meta-item">
      <div className="meta-label">{label}</div>
      <div className="meta-value">
        {missing ? (
          <span className="meta-missing">Not Found</span>
        ) : isLink ? (
          <a href={value} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>{value}</span>
            <ExternalLink size={13} />
          </a>
        ) : (
          value
        )}
      </div>
    </div>
  );
}

export default function AuditResultsPage() {
  const { id } = useParams();
  const [audit, setAudit] = useState(null);
  const [findings, setFindings] = useState(null);
  const [related, setRelated] = useState({ leads: [], emails: [], payments: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function refreshAudit(targetId) {
    try {
      const res = await api.getAuditById(targetId);
      setAudit(res.audit);
      setFindings(res.findings || null);
      setRelated({
        leads: res.leads || [],
        emails: res.emails || [],
        payments: res.payments || [],
      });
    } catch {
      // ignore transient refresh failure
    }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      try {
        let targetId = id;
        if (!targetId || targetId === 'latest') {
          const listRes = await api.getAudits();
          if (!listRes.audits || listRes.audits.length === 0) {
            if (active) {
              setAudit(null);
              setLoading(false);
            }
            return;
          }
          targetId = listRes.audits[0].id;
        }
        const res = await api.getAuditById(targetId);
        if (active) {
          setAudit(res.audit);
          setFindings(res.findings || null);
          setRelated({
            leads: res.leads || [],
            emails: res.emails || [],
            payments: res.payments || [],
          });
        }
      } catch (err) {
        if (active) setError(err.message || 'Could not load audit record.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="loading-state">
        <Loader2 size={20} className="spinner" />
        <span>Loading audit results...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div>
        <div className="page-header">
          <h1 className="page-title">Audit Results</h1>
          <Link to="/history" className="btn btn-secondary">
            <ArrowLeft size={16} /> Back to History
          </Link>
        </div>
        <FeedbackBanner variant="danger">{error}</FeedbackBanner>
      </div>
    );
  }

  if (!audit) {
    return (
      <div>
        <div className="page-header">
          <h1 className="page-title">Audit Results</h1>
        </div>
        <div className="card empty-state">
          <SearchCheck size={34} />
          <div className="empty-state-title">No audits recorded yet</div>
          <p>Run a website audit first to inspect its extracted metadata here.</p>
          <Link to="/audit/new" className="btn btn-primary">
            Run New Audit
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit Results #{audit.id}</h1>
          <p className="page-subtitle" style={{ wordBreak: 'break-all' }}>
            Requested: <span className="mono">{audit.original_url}</span> · {formatDateTime(audit.created_at)}
          </p>
        </div>
        <div className="btn-row">
          <Link to="/history" className="btn btn-secondary">
            <ArrowLeft size={16} /> History
          </Link>
          {audit.audit_status === 'success' && (
            <a href="#audit-email" className="btn btn-primary">
              <Mail size={16} /> Email Audit Report
            </a>
          )}
          <Link to={`/payments?auditId=${audit.id}`} className="btn btn-secondary">
            <CreditCard size={16} /> Order Extended Audit
          </Link>
        </div>
      </div>

      <FeedbackBanner variant="info">
        <strong>Note:</strong> This is a <strong>basic metadata inspection</strong> of the fetched HTML, not a complete SEO audit. Missing tags are labelled &ldquo;Not Found&rdquo;.
      </FeedbackBanner>

      {audit.audit_status === 'failed' && (
        <FeedbackBanner variant="danger">
          <strong>Audit Failed:</strong> {audit.error_message || 'The website could not be audited.'}
        </FeedbackBanner>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Extracted Metadata</h2>
          <StatusBadge status={audit.audit_status} />
        </div>

        <div className="meta-grid">
          <MetadataField label="1. Final URL (after redirects)" value={audit.final_url} isLink />
          <MetadataField
            label="2. HTTP Status Code"
            value={audit.http_status !== null && audit.http_status !== undefined ? String(audit.http_status) : null}
          />
          <MetadataField label="3. Page Title" value={audit.page_title} />
          <MetadataField label="4. Meta Description" value={audit.meta_description} />
          <MetadataField label="5. Canonical URL" value={audit.canonical_url} isLink />
          <MetadataField label="6. First H1 Heading" value={audit.first_h1} />
          <MetadataField label="7. Open Graph Title (og:title)" value={audit.og_title} />
          <MetadataField label="8. Open Graph Description (og:description)" value={audit.og_description} />
        </div>
      </div>

      {findings && (
        <div className="stats-grid" style={{ marginTop: 20, marginBottom: 0 }}>
          <div className="stat-card">
            <div className="stat-top"><span>Overall Score</span></div>
            <div className="stat-value">{findings.overallScore}/100</div>
            <div className="stat-meta">{findings.issues?.length || 0} issue(s) detected</div>
          </div>
          <div className="stat-card">
            <div className="stat-top"><span>SEO (Metadata)</span></div>
            <div className="stat-value">{findings.seoScore}/100</div>
            <div className="stat-meta">Based on 6 HTML metadata checks</div>
          </div>
          <div className="stat-card">
            <div className="stat-top"><span>Security Check</span></div>
            <div className="stat-value">
              {findings.securityScore !== null && findings.securityScore !== undefined
                ? `${findings.securityScore}/100`
                : 'N/A'}
            </div>
            <div className="stat-meta">HTTPS &amp; response check</div>
          </div>
        </div>
      )}

      {audit.audit_status === 'success' && (
        <div id="audit-email" style={{ marginTop: 20 }}>
          <AuditEmailDraft auditId={audit.id} onSent={() => refreshAudit(audit.id)} />
        </div>
      )}

      {(related.leads.length > 0 || related.emails.length > 0 || related.payments.length > 0) && (
        <div className="two-col-grid" style={{ marginTop: 20 }}>
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 12 }}>
              Associated Leads ({related.leads.length})
            </h2>
            {related.leads.length === 0 ? (
              <p className="card-description">No leads recorded for this audit yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {related.leads.map((l) => (
                      <tr key={l.id}>
                        <td style={{ fontWeight: 600 }}>{l.name}</td>
                        <td className="mono">{l.email}</td>
                        <td>{formatDateTime(l.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header" style={{ marginBottom: 12 }}>
              <h2 className="card-title">Email History ({related.emails.length})</h2>
              <Link to="/emails" className="btn btn-secondary btn-sm">
                View All Emails
              </Link>
            </div>
            {related.emails.length === 0 ? (
              <p className="card-description">No emails sent for this audit yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Recipient</th>
                      <th>Subject</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {related.emails.map((em) => (
                      <tr key={em.id}>
                        <td className="mono">{em.recipient}</td>
                        <td className="url-cell" title={em.subject}>{em.subject}</td>
                        <td><StatusBadge status={em.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 12 }}>
              Linked Payment Orders ({related.payments.length})
            </h2>
            {related.payments.length === 0 ? (
              <p className="card-description">No Extended Audit payment orders created for this audit yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {related.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="mono">{p.provider_reference || p.transaction_id}</td>
                        <td>{p.currency} {p.amount}</td>
                        <td><StatusBadge status={p.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
