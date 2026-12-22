import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SearchCheck, Loader2, ShieldCheck, Globe } from 'lucide-react';
import { api } from '../api/client.js';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

const SAMPLE_URLS = ['https://example.com', 'https://www.wikipedia.org', 'https://httpbin.org/html'];

export default function NewAuditPage() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [failedAuditId, setFailedAuditId] = useState(null);
  const navigate = useNavigate();

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setFailedAuditId(null);

    const trimmed = url.trim();
    if (!trimmed) {
      setError('Please enter a valid HTTP or HTTPS website URL.');
      return;
    }

    setLoading(true);
    try {
      const response = await api.runAudit(trimmed);
      navigate(`/audits/${response.audit.id}`);
    } catch (err) {
      setError(err.message || 'Could not complete the website audit.');
      if (err.payload?.audit?.id) {
        setFailedAuditId(err.payload.audit.id);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">New Website Audit</h1>
          <p className="page-subtitle">
            Enter a public website URL to fetch its HTML from the backend and inspect core metadata tags.
          </p>
        </div>
      </div>

      <FeedbackBanner variant="info">
        <strong>Scope Notice:</strong> This tool performs a <strong>basic metadata inspection</strong> (final URL,
        HTTP status, page title, meta description, canonical URL, first H1 heading, Open Graph title, and Open Graph
        description). It is <strong>not</strong> a complete technical SEO, performance, or security audit.
      </FeedbackBanner>

      <div className="card">
        <form onSubmit={handleSubmit} className="form-stack" noValidate>
          <div className="form-group">
            <label htmlFor="audit-url" className="form-label">
              Website URL
            </label>
            <input
              id="audit-url"
              type="url"
              className="input"
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={loading}
              required
              autoComplete="url"
            />
            <span className="form-help">Only public HTTP and HTTPS URLs are accepted. Localhost, private IPs, and internal hostnames are blocked.</span>
          </div>

          {error && (
            <FeedbackBanner variant="danger">
              <div>{error}</div>
              {failedAuditId && (
                <div style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => navigate(`/audits/${failedAuditId}`)}
                  >
                    View Saved Failure Record
                  </button>
                </div>
              )}
            </FeedbackBanner>
          )}

          <div className="btn-row">
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 size={17} className="spinner" />
                  Running Audit...
                </>
              ) : (
                <>
                  <SearchCheck size={17} />
                  Run Audit
                </>
              )}
            </button>

            <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginLeft: 4 }}>Try:</span>
            {SAMPLE_URLS.map((sample) => (
              <button
                key={sample}
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => setUrl(sample)}
              >
                <Globe size={13} />
                {sample.replace('https://', '')}
              </button>
            ))}
          </div>
        </form>
      </div>

      <div className="two-col-grid" style={{ marginTop: 20 }}>
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 8 }}>
            Extracted Metadata Fields (8)
          </h2>
          <ul className="feature-list">
            <li>Final URL after redirects</li>
            <li>HTTP status code</li>
            <li>Page title (&lt;title&gt;)</li>
            <li>Meta description</li>
            <li>Canonical URL</li>
            <li>First H1 heading</li>
            <li>Open Graph title (og:title)</li>
            <li>Open Graph description (og:description)</li>
          </ul>
        </div>

        <div className="card">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <ShieldCheck size={18} color="#047857" />
            Backend SSRF Protections
          </h2>
          <ul className="feature-list">
            <li>Rejects non-HTTP(S) schemes and embedded URL credentials</li>
            <li>Blocks localhost, loopback, private (RFC 1918), and link-local IPs</li>
            <li>Resolves DNS and rejects private resolved IPv4/IPv6 addresses</li>
            <li>Pins the validated IP during connection to prevent DNS rebinding</li>
            <li>Re-validates every redirect hop (max 5 redirects)</li>
            <li>Enforces request timeout (10 s) and max response size (2 MB)</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
