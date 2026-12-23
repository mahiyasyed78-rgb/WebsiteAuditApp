import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Edit3,
  Eye,
  Loader2,
  Mail,
  RotateCcw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../api/client.js';
import StatusBadge from './StatusBadge.jsx';
import FeedbackBanner from './FeedbackBanner.jsx';

function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `email-${crypto.randomUUID()}`;
  }
  return `email-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function AuditEmailDraft({
  auditId,
  initialLeadName = '',
  initialRecipient = '',
  initialBody = '',
  heading,
  ctaLabel,
  onBack,
  onSent,
  title = 'Email Description & Preview',
}) {
  const [preview, setPreview] = useState(null);
  const [to, setTo] = useState(initialRecipient);
  const [leadName, setLeadName] = useState(initialLeadName);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState(initialBody);
  const [idempotencyKey, setIdempotencyKey] = useState(createIdempotencyKey);

  const [viewMode, setViewMode] = useState('preview'); // 'preview' | 'edit'
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const sendLockRef = useRef(false);

  const resetIdempotency = () => {
    setIdempotencyKey(createIdempotencyKey());
    setSent(false);
  };

  const loadPreview = useCallback(
    async ({ useDefaults = false, overrides = {}, silent = false } = {}) => {
      if (!auditId) return;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setFeedback(null);

      try {
        const reqPayload = {
          auditId: Number(auditId),
          ...(heading ? { heading } : {}),
          ...(ctaLabel ? { ctaLabel } : {}),
          ...(useDefaults
            ? {
                leadName: initialLeadName || undefined,
                to: initialRecipient || undefined,
                body: initialBody || '',
              }
            : {
                leadName: (overrides.leadName ?? leadName) || undefined,
                to: (overrides.to ?? to) || undefined,
                subject: (overrides.subject ?? subject) || undefined,
                description: (overrides.description ?? description) || undefined,
                body: overrides.body ?? body,
              }),
        };

        const res = await api.previewEmail(reqPayload);
        const next = res.preview;
        setPreview(next);

        if (useDefaults) {
          setTo(next.to || initialRecipient || '');
          setLeadName(next.leadName || initialLeadName || '');
          setSubject(next.defaultSubject || next.subject || '');
          setDescription(next.defaultDescription || next.description || '');
          setBody(initialBody || '');
          resetIdempotency();
        } else if (!silent) {
          setTo((prev) => prev || next.to || '');
          setSubject((prev) => prev || next.subject || '');
          setDescription((prev) => prev || next.description || '');
        }
      } catch (err) {
        setFeedback({ variant: 'danger', text: err.message || 'Could not generate email preview.' });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [auditId, body, ctaLabel, description, heading, initialBody, initialLeadName, initialRecipient, leadName, subject, to],
  );

  // Generate fresh draft from database whenever auditId changes
  useEffect(() => {
    let active = true;
    setLoading(true);
    setFeedback(null);
    setSent(false);
    setViewMode('preview');

    api
      .previewEmail({
        auditId: Number(auditId),
        leadName: initialLeadName || undefined,
        to: initialRecipient || undefined,
        body: initialBody || '',
        ...(heading ? { heading } : {}),
        ...(ctaLabel ? { ctaLabel } : {}),
      })
      .then((res) => {
        if (!active) return;
        const next = res.preview;
        setPreview(next);
        setTo(next.to || initialRecipient || '');
        setLeadName(next.leadName || initialLeadName || '');
        setSubject(next.subject || '');
        setDescription(next.description || '');
        setBody(initialBody || '');
        setIdempotencyKey(createIdempotencyKey());
      })
      .catch((err) => {
        if (active) setFeedback({ variant: 'danger', text: err.message || 'Could not generate email draft.' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [auditId, ctaLabel, heading, initialBody, initialLeadName, initialRecipient]);

  async function handlePreviewClick() {
    await loadPreview({ silent: true });
    setViewMode('preview');
  }

  async function handleResetTemplate() {
    await loadPreview({ useDefaults: true, silent: true });
    setViewMode('preview');
    setFeedback({ variant: 'info', text: 'Email template restored to the automatically generated audit draft.' });
  }

  async function handleOpenConfirm() {
    setFeedback(null);
    const trimmedTo = to.trim();
    if (!trimmedTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedTo)) {
      setFeedback({ variant: 'danger', text: 'Please enter a valid recipient email address.' });
      return;
    }
    if (!subject.trim()) {
      setFeedback({ variant: 'danger', text: 'Email subject cannot be empty.' });
      return;
    }
    if (!description.trim()) {
      setFeedback({ variant: 'danger', text: 'Email description cannot be empty.' });
      return;
    }

    // Refresh preview HTML from backend before showing confirmation so what user confirms == what SMTP sends
    await loadPreview({ silent: true });
    setConfirmOpen(true);
  }

  async function handleConfirmSend() {
    if (sending || sendLockRef.current) return;
    sendLockRef.current = true;
    setSending(true);
    setFeedback(null);

    try {
      const res = await api.sendEmail(
        {
          auditId: Number(auditId),
          leadName: leadName.trim() || undefined,
          to: to.trim(),
          subject: subject.trim(),
          description: description.trim(),
          body: body.trim() || undefined,
          ...(heading ? { heading } : {}),
          ...(ctaLabel ? { ctaLabel } : {}),
        },
        idempotencyKey,
      );
      setConfirmOpen(false);
      setSent(true);
      setFeedback({
        variant: 'success',
        text: res.message || `Email sent successfully to ${to.trim()}.`,
      });
      if (typeof onSent === 'function') {
        await onSent(res);
      }
    } catch (err) {
      setConfirmOpen(false);
      setFeedback({
        variant: 'danger',
        text: err.message || 'Could not send email.',
      });
      if (typeof onSent === 'function') {
        await onSent(null).catch(() => {});
      }
    } finally {
      setSending(false);
      sendLockRef.current = false;
    }
  }

  if (loading) {
    return (
      <div className="card loading-state">
        <Loader2 size={18} className="spinner" />
        <span>Generating email preview from persisted audit data...</span>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="card">
        {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}
      </div>
    );
  }

  const emailConfigured = Boolean(preview.emailConfigured);

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Mail size={18} color="#4f46e5" /> {title}
          </h2>
          <p className="card-description">
            Review the real audit details, edit the recipient, subject, description, or body, preview the exact HTML email, and confirm before sending.
          </p>
        </div>
        <div className="btn-row">
          <StatusBadge
            status={emailConfigured ? 'live' : 'disconnected'}
            label={emailConfigured ? 'SMTP Ready' : 'SMTP Not Configured'}
          />
          {onBack && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
              <ArrowLeft size={14} /> Back
            </button>
          )}
        </div>
      </div>

      {feedback && <FeedbackBanner variant={feedback.variant}>{feedback.text}</FeedbackBanner>}
      {!emailConfigured && (
        <FeedbackBanner variant="warning">
          SMTP is not configured. Set <span className="mono">EMAIL_HOST</span>, <span className="mono">EMAIL_PORT</span>,{' '}
          <span className="mono">EMAIL_USER</span>, <span className="mono">EMAIL_PASSWORD</span>, and{' '}
          <span className="mono">EMAIL_FROM</span> in <span className="mono">backend/.env</span> to send emails.
        </FeedbackBanner>
      )}

      {/* Action Toolbar */}
      <div className="email-toolbar">
        <div className="btn-row">
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'edit' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setViewMode('edit')}
            disabled={sending}
          >
            <Edit3 size={14} /> Edit Email
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'preview' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={handlePreviewClick}
            disabled={refreshing || sending}
          >
            {refreshing ? <Loader2 size={14} className="spinner" /> : <Eye size={14} />}
            Preview Email
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleResetTemplate}
            disabled={refreshing || sending}
          >
            <RotateCcw size={14} /> Reset Template
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={handleOpenConfirm}
          disabled={sending || refreshing || !emailConfigured}
        >
          {sending ? (
            <>
              <Loader2 size={14} className="spinner" /> Sending...
            </>
          ) : (
            <>
              <Send size={14} /> {sent ? 'Send Another Copy' : 'Send Email'}
            </>
          )}
        </button>
      </div>

      {/* Edit Mode Fields */}
      {viewMode === 'edit' && (
        <div className="form-stack" style={{ marginBottom: 18 }}>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor={`email-to-${auditId}`} className="form-label">
                Recipient Email (To) *
              </label>
              <input
                id={`email-to-${auditId}`}
                type="email"
                className="input"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  resetIdempotency();
                }}
                placeholder="recipient@example.com"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor={`email-lead-${auditId}`} className="form-label">
                Lead / Recipient Name (optional)
              </label>
              <input
                id={`email-lead-${auditId}`}
                type="text"
                className="input"
                value={leadName}
                onChange={(e) => {
                  setLeadName(e.target.value);
                  resetIdempotency();
                }}
                placeholder="e.g., Jordan Lee (Test)"
              />
              <span className="form-help">If provided, the lead is saved and linked to this audit &amp; email record.</span>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor={`email-subject-${auditId}`} className="form-label">
              Email Subject *
            </label>
            <input
              id={`email-subject-${auditId}`}
              type="text"
              className="input"
              value={subject}
              maxLength={200}
              onChange={(e) => {
                setSubject(e.target.value);
                resetIdempotency();
              }}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor={`email-description-${auditId}`} className="form-label">
              Email Description *
            </label>
            <textarea
              id={`email-description-${auditId}`}
              className="textarea"
              rows={4}
              value={description}
              maxLength={5000}
              onChange={(e) => {
                setDescription(e.target.value);
                resetIdempotency();
              }}
              required
            />
            <span className="form-help">Generated from the real website audit findings. Customize it as needed.</span>
          </div>

          <div className="form-group">
            <label htmlFor={`email-body-${auditId}`} className="form-label">
              Additional Personal Message Body (optional)
            </label>
            <textarea
              id={`email-body-${auditId}`}
              className="textarea"
              rows={4}
              value={body}
              maxLength={10000}
              onChange={(e) => {
                setBody(e.target.value);
                resetIdempotency();
              }}
              placeholder="Add an optional personalized note, next steps, or meeting invitation..."
            />
          </div>
        </div>
      )}

      {/* Realistic Email Preview */}
      <div className="email-preview-shell" aria-label="Exact email preview">
        <div className="email-preview-header">
          <div className="email-meta-row">
            <span className="email-meta-key">From:</span>
            <span>{preview.senderName} {preview.from ? `<${preview.from}>` : ''}</span>
          </div>
          <div className="email-meta-row">
            <span className="email-meta-key">To:</span>
            <span>{to || <em style={{ color: 'var(--warning)' }}>Enter a recipient email address</em>}</span>
          </div>
          <div className="email-meta-row">
            <span className="email-meta-key">Subject:</span>
            <strong>{subject}</strong>
          </div>
        </div>

        <iframe
          title="Rendered Email HTML Preview"
          className="email-preview-iframe"
          sandbox=""
          srcDoc={preview.html}
        />
      </div>

      {/* Explicit Confirmation Modal */}
      {confirmOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="email-confirm-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !sending) setConfirmOpen(false);
          }}
        >
          <div className="modal-card">
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldAlert size={20} color="#4f46e5" />
                <h3 id="email-confirm-title" style={{ margin: 0, fontSize: '1.1rem' }}>
                  Confirm Send Email
                </h3>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close confirmation dialog"
                onClick={() => setConfirmOpen(false)}
                disabled={sending}
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body">
              <p style={{ margin: '0 0 14px', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                You are about to send this website audit email via SMTP. This action will deliver the exact previewed HTML email below.
              </p>

              <div className="meta-grid" style={{ marginBottom: 14 }}>
                <div className="meta-item" style={{ padding: '10px 12px' }}>
                  <div className="meta-label">Recipient (To)</div>
                  <div className="meta-value" style={{ fontWeight: 600 }}>{to.trim()}</div>
                </div>
                <div className="meta-item" style={{ padding: '10px 12px' }}>
                  <div className="meta-label">From</div>
                  <div className="meta-value">{preview.from || preview.senderName}</div>
                </div>
                <div className="meta-item" style={{ padding: '10px 12px', gridColumn: '1 / -1' }}>
                  <div className="meta-label">Subject</div>
                  <div className="meta-value" style={{ fontWeight: 600 }}>{subject.trim()}</div>
                </div>
                <div className="meta-item" style={{ padding: '10px 12px', gridColumn: '1 / -1' }}>
                  <div className="meta-label">Description</div>
                  <div className="meta-value" style={{ fontSize: '0.86rem', whiteSpace: 'pre-line' }}>
                    {description.trim()}
                  </div>
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmOpen(false)}
                disabled={sending}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmSend}
                disabled={sending}
              >
                {sending ? (
                  <>
                    <Loader2 size={15} className="spinner" /> Sending Email...
                  </>
                ) : (
                  <>
                    <Send size={15} /> Confirm &amp; Send Email
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
