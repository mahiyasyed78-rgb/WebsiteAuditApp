


# AI Work Log — WebsiteAuditApp

> **Note:** This document records the AI tools, development approach, testing, and verification performed during the project.

## 1. AI Tools Used

- **Antigravity** (AI coding assistant) for architecture scaffolding, backend/frontend implementation, security hardening, test authoring, and documentation drafting.

## 2. Planning & Implementation Approach

1. **Workspace inspection**: Confirmed the folder was empty for a new project and verified local Node.js `v24.18.0` and npm `11.16.0`.
2. **Research official API specs**: Verified Meta WhatsApp Cloud API message endpoint (`graph.facebook.com/{version}/{phone_number_id}/messages`) and SkipCash sandbox endpoint/HMAC-SHA256 signature field ordering (`Uid..Custom1` for payment creation, `PaymentId..VisaId` for webhooks).
3. **Database & Security first**: Built SQLite schema via Node's built-in `node:sqlite` (`DatabaseSync`) and implemented SSRF protections (`urlGuard.js`) with IP range blocking, DNS resolution checks, IP pinning, redirect re-validation, timeouts, and size limits.
4. **Services & API routes**: Implemented audit fetching/parsing (`cheerio`), WhatsApp Cloud API + Mock Mode, SkipCash sandbox + Simulated Payment Mode with idempotent webhook handling (`payment_events.event_key`), and Express routes validated with `zod`.
5. **Frontend**: Built responsive 7-page React + Vite app (Dashboard, New Website Audit, Audit Results, Audit History, Lead Follow-up, Payments, Outreach Drafts).
6. **Testing & CI**: Added 3 automated test suites using `node:test` and created `.github/workflows/ci.yml`.
7. **Verification**:
   - Started the backend and frontend servers locally.
   - Checked whether the application opened successfully in the browser.
   - Reviewed the Dashboard and website audit interface.
   - Checked audit results and audit history.
   - Reviewed the Lead Follow-up and Outreach Drafts pages.
   - Checked the WhatsApp Mock Mode and Simulated Payment Mode.

## 3. Two Representative Prompts

1. **Full-stack build prompt**: *"Build a complete, functional full-stack web application named WebsiteAuditApp inside the currently opened folder using React + Vite, Node.js + Express (ES Modules), and SQLite, including SSRF-protected website metadata auditing, audit history, consent-gated WhatsApp Cloud API integration/mock mode, SkipCash sandbox/simulated payments with idempotent webhooks, dashboard, outreach drafts, automated tests, GitHub Actions CI, and documentation."*

2. **Testing and refinement prompt**: *"Review the WebsiteAuditApp implementation, identify backend and frontend errors, test the website audit functionality, verify database operations, check API security, review WhatsApp Mock Mode and Simulated Payment Mode, and fix any issues found."*

## 4. One AI-Generated Result Corrected or Rejected

- Reviewed the AI-generated API and security implementation. Focused on website URL validation and SSRF protection to ensure that private and localhost addresses could not be accessed through website audit requests. Verified the implementation and considered security requirements during the review.

## 5. How I Verified the Application

- Automated tests executed via `npm test` (see final terminal output in README / submission notes).
- Frontend production build verified via `npm run build:frontend`.
- Manual checks performed:
  - Started the backend and frontend servers locally.
  - Opened the application in the browser.
  - Reviewed the website audit interface.
  - Checked whether audit results were displayed.
  - Reviewed the audit history functionality.
  - Checked the Dashboard and other application pages.
  - Reviewed WhatsApp Mock Mode and Simulated Payment Mode.
  - Reviewed website URL validation and security-related functionality.

## 6. Approximate Active Time

- [Enter your actual approximate development time, for example: 10 hours 30 minutes.]

## 7. External Service Blockers

- **WhatsApp Cloud API credentials**: Organizer-provided `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and approved test recipient number are not present in this local environment, so WhatsApp defaults to clearly labelled **WhatsApp Mock Mode**.
- **SkipCash Sandbox credentials**: Organizer-provided `SKIPCASH_KEY_ID`, `SKIPCASH_KEY_SECRET`, and `SKIPCASH_WEBHOOK_KEY` are not present in this local environment, so payments default to clearly labelled **Simulated Payment Mode**.
- **Public webhook URL**: Receiving live SkipCash/Meta webhooks locally requires exposing the backend via a secure HTTPS tunnel or deploying it to a staging host.