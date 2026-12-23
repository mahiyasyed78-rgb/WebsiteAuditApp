import React, { useEffect, useState } from 'react';
import { Copy, Check, Linkedin, Mail, RotateCcw } from 'lucide-react';
import { api } from '../api/client.js';
import FeedbackBanner from '../components/FeedbackBanner.jsx';
import AuditEmailDraft from '../components/AuditEmailDraft.jsx';

const DEFAULT_LINKEDIN_DRAFT = `Is your website silently losing clicks because of missing titles or broken meta descriptions?

Before investing in a full SEO overhaul, start with a fast, practical sanity check. We built a lightweight Basic Website Metadata Audit tool that instantly inspects the essentials:
• Final destination URL (after redirects)
• HTTP status code
• Page title & meta description
• Canonical URL & first H1 heading
• Open Graph title & description for social previews

Target audience: Small business owners, startup founders, and web freelancers who want quick visibility into how their pages appear in search results and link previews.

Ready to see what your homepage tells search engines? Run a free basic metadata inspection today or reply "AUDIT" in the comments to receive our demo checklist.

Primary performance metric to track: Percentage of visitors who click "Run Audit" and subsequently request a follow-up review (audit-to-lead conversion rate).

#WebDevelopment #SEO #DigitalMarketing #SmallBusiness #WebsiteAudit`;

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  return (
    <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopy}>
      {copied ? (
        <>
          <Check size={14} color="#047857" />
          Copied!
        </>
      ) : (
        <>
          <Copy size={14} />
          {label}
        </>
      )}
    </button>
  );
}

export default function OutreachDraftsPage() {
  const [linkedinDraft, setLinkedinDraft] = useState(DEFAULT_LINKEDIN_DRAFT);
  const [audits, setAudits] = useState([]);
  const [selectedAuditId, setSelectedAuditId] = useState('');

  useEffect(() => {
    api
      .getAudits()
      .then((res) => {
        const successful = (res.audits || []).filter((a) => a.audit_status === 'success');
        setAudits(successful);
        if (successful.length > 0) {
          setSelectedAuditId(String(successful[0].id));
        }
      })
      .catch(() => {});
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Outreach Drafts</h1>
          <p className="page-subtitle">
            Editable marketing drafts using actual website audit results. Preview and confirm before sending any email.
          </p>
        </div>
      </div>

      <FeedbackBanner variant="info">
        <strong>Manual Review Required:</strong> LinkedIn posts are for copy-and-review only, and follow-up emails are{' '}
        <strong>never</strong> sent automatically or in bulk. Use fictional lead details and approved test recipients only.
      </FeedbackBanner>

      {/* Draft 1: LinkedIn Marketing Post */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Linkedin size={19} color="#0a66c2" />
            1. LinkedIn Promotional Post Draft
          </h2>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setLinkedinDraft(DEFAULT_LINKEDIN_DRAFT)}
            >
              <RotateCcw size={14} /> Reset
            </button>
            <CopyButton text={linkedinDraft} label="Copy LinkedIn Post" />
          </div>
        </div>

        <div className="draft-meta">
          <div className="draft-meta-pill">
            <strong>Target Audience</strong>
            Small business owners, startup founders, and freelance web developers
          </div>
          <div className="draft-meta-pill">
            <strong>Main Message</strong>
            Quick visibility into missing titles, meta descriptions, and Open Graph tags
          </div>
          <div className="draft-meta-pill">
            <strong>Call to Action</strong>
            Run a free basic metadata inspection or comment &ldquo;AUDIT&rdquo;
          </div>
          <div className="draft-meta-pill">
            <strong>Measurable Metric</strong>
            Audit-to-lead conversion rate (%)
          </div>
        </div>

        <textarea
          className="textarea"
          style={{ minHeight: 220, lineHeight: 1.6 }}
          aria-label="Editable LinkedIn marketing post"
          value={linkedinDraft}
          onChange={(e) => setLinkedinDraft(e.target.value)}
        />
      </div>

      {/* Draft 2: Personalized Email Follow-up based on real audit data */}
      <div className="card" style={{ marginTop: 20 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Mail size={19} color="#4f46e5" />
              2. Personalized Email Follow-up Draft
            </h2>
            <p className="card-description">
              Automatically pulls real website audit metadata from SQLite for preview and editing before sending.
            </p>
          </div>
        </div>

        <div className="draft-meta">
          <div className="draft-meta-pill">
            <strong>Target Audience</strong>
            Website owners who requested a basic metadata inspection (fictional/test recipients)
          </div>
          <div className="draft-meta-pill">
            <strong>Main Message</strong>
            Personalized summary of actual audit findings, scores, and top recommendations
          </div>
          <div className="draft-meta-pill">
            <strong>Call to Action</strong>
            View the full audit report or request an Extended Website Audit
          </div>
          <div className="draft-meta-pill">
            <strong>Measurable Metric</strong>
            Report email open-to-reply rate (%)
          </div>
        </div>

        {audits.length === 0 ? (
          <FeedbackBanner variant="warning">
            Run at least one successful website audit to generate a personalized follow-up email draft from real database records.
          </FeedbackBanner>
        ) : (
          <div className="form-group" style={{ marginBottom: 16 }}>
            <label htmlFor="outreach-audit-select" className="form-label">
              Select Audited Website
            </label>
            <select
              id="outreach-audit-select"
              className="select"
              value={selectedAuditId}
              onChange={(e) => setSelectedAuditId(e.target.value)}
            >
              {audits.map((a) => (
                <option key={a.id} value={String(a.id)}>
                  #{a.id} — {a.final_url || a.original_url} {a.page_title ? `(${a.page_title})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {selectedAuditId && (
        <div style={{ marginTop: 20 }}>
          <AuditEmailDraft
            auditId={Number(selectedAuditId)}
            initialLeadName="Alex Morgan (Test)"
            initialBody="I noticed a few quick wins from your website inspection above. If you would like a walkthrough or want to explore our Extended Website Audit, simply reply to this email."
            heading="Your Personalized Website Audit Follow-up"
            ctaLabel="Review Full Audit Report"
            title="Personalized Email Preview & Send"
          />
        </div>
      )}
    </div>
  );
}
