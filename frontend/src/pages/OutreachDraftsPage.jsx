import React, { useState } from 'react';
import { Copy, Check, Linkedin, MessageSquare } from 'lucide-react';
import FeedbackBanner from '../components/FeedbackBanner.jsx';

const LINKEDIN_DRAFT = `Is your website silently losing clicks because of missing titles or broken meta descriptions?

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

const WHATSAPP_DRAFT = `Hi there! Thanks for trying our Website Audit service. We just finished a basic metadata inspection of your site (title, meta description, canonical URL, H1, and Open Graph tags). Would you like a quick walkthrough of what was found or details on our optional Extended Audit? Reply "YES" whenever convenient — no obligation.`;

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
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Outreach Drafts</h1>
          <p className="page-subtitle">
            Ready-to-review promotional and follow-up copy for the fictional Website Audit service.
          </p>
        </div>
      </div>

      <FeedbackBanner variant="info">
        <strong>Manual Review Required:</strong> These drafts are for copy-and-review only. WebsiteAuditApp does{' '}
        <strong>not</strong> publish LinkedIn posts or send WhatsApp drafts automatically.
      </FeedbackBanner>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Linkedin size={19} color="#0a66c2" />
            LinkedIn Promotional Post Draft
          </h2>
          <CopyButton text={LINKEDIN_DRAFT} label="Copy LinkedIn Post" />
        </div>

        <div className="draft-meta">
          <div className="draft-meta-pill">
            <strong>Target Audience</strong>
            Small business owners, startup founders, and freelance web developers
          </div>
          <div className="draft-meta-pill">
            <strong>Call to Action</strong>
            Run a free basic metadata inspection or comment &ldquo;AUDIT&rdquo;
          </div>
          <div className="draft-meta-pill">
            <strong>Performance Metric</strong>
            Audit-to-lead conversion rate (%)
          </div>
        </div>

        <div className="draft-box">{LINKEDIN_DRAFT}</div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MessageSquare size={19} color="#047857" />
            WhatsApp Follow-up Message Draft
          </h2>
          <CopyButton text={WHATSAPP_DRAFT} label="Copy WhatsApp Draft" />
        </div>

        <div className="draft-meta">
          <div className="draft-meta-pill">
            <strong>Tone</strong>
            Short, polite, consent-respecting
          </div>
          <div className="draft-meta-pill">
            <strong>Call to Action</strong>
            Reply &ldquo;YES&rdquo; for a walkthrough or Extended Audit details
          </div>
          <div className="draft-meta-pill">
            <strong>Sending Rule</strong>
            Manual copy only — never auto-sent or bulk-sent
          </div>
        </div>

        <div className="draft-box">{WHATSAPP_DRAFT}</div>
      </div>
    </div>
  );
}
