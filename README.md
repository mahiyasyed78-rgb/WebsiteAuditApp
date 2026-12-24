# WebsiteAuditApp

A full-stack **Website Audit** web application built with React, Vite, Node.js, Express (ES Modules), and SQLite (`node:sqlite`).

> **Scope disclaimer:** This application performs a **basic HTML metadata inspection** (8 fields). It is **not** a complete technical SEO, performance, accessibility, or security audit.

---

## Features

1. **Dashboard**: Real-time audit and payment counters plus a unified recent activity feed.
2. **Website Audit (SSRF-Protected)**: Backend fetches public HTTP/HTTPS pages and extracts:
   - Final URL after redirects
   - HTTP status code
   - Page title (`<title>`)
   - Meta description
   - Canonical URL (resolved to absolute URL)
   - First `<h1>` heading
   - Open Graph title (`og:title`)
   - Open Graph description (`og:description`)
   - Missing fields display **`Not Found`**.
3. **Audit History & Results**: Persisted in SQLite across server restarts. Open any previous audit to inspect extracted metadata and linked payment orders.
4. **Email Notifications**: Nodemailer/Gmail SMTP preferences and test email, plus an automatically generated, editable audit email draft with recipient, subject, description, and professional preview before sending.
5. **Extended Audit Payments (SkipCash)**:
   - Displays the fictional fixed-price **Extended Website Audit** service (`QAR 49.00` by default).
   - Implements the official **SkipCash Sandbox API** (`POST https://skipcashtest.azurewebsites.net/api/v1/payments`) with Base64 HMAC-SHA256 signing using the exact documented field ordering.
   - Verifies webhook signatures (`Authorization` header) with `crypto.timingSafeEqual` using `SKIPCASH_WEBHOOK_KEY`.
   - Handles repeated notifications **idempotently** via `payment_events.event_key` (`UNIQUE`) and prevents downgrading `paid` orders.
   - Reserves pending orders before contacting SkipCash, suppresses repeated requests, and verifies an existing pending order before allowing a retry.
   - Confirms gateway status using the server-side payment lookup and matches the returned payment ID, transaction ID, amount, and currency before updating an order.
   - Never collects card details and never marks orders `paid` on browser return.
   - Never creates simulated payments when credentials are missing or invalid.
6. **Outreach Drafts**: Pre-written LinkedIn promotional post with target audience, CTA, and a performance metric. Never published automatically.
7. **Automated Testing & CI**: Built-in Node test runner (`node --test`) + GitHub Actions workflow on pull requests.

---

## Technology Stack

- **Frontend**: React 18, Vite 6, React Router 6, JavaScript, custom responsive CSS, `lucide-react`
- **Backend**: Node.js (v22.5+ / v24 recommended), Express 4, JavaScript ES Modules
- **Database**: SQLite via Node.js built-in `node:sqlite` (`DatabaseSync`) — zero native build tools required
- **Parsing & Validation**: `cheerio` (HTML parsing), `zod` (request validation)
- **Testing**: Node.js built-in test runner (`node:test` + `node:assert/strict`)

---

## Architecture

```text
React + Vite Frontend (http://localhost:5173)
        │  (/api proxied via Vite in dev)
        ▼
Express Backend API (http://localhost:4000)
  ├── urlGuard.js        ── Strict SSRF validation, DNS check & IP pinning
  ├── auditService.js    ── Safe HTTP/HTTPS fetch + cheerio metadata extraction
  ├── emailService.js    ── Nodemailer SMTP transport and audit email rendering
  ├── skipcashService.js ── SkipCash Sandbox HMAC signing + idempotent webhooks
  └── database.js        ── SQLite (audits, payments, payment_events, email notification settings)
```

---

## Folder Structure

```text
WebsiteAuditApp/
├── .github/workflows/ci.yml       # GitHub Actions PR workflow
├── .env.example                   # Placeholder environment variables
├── .gitignore
├── package.json                   # Convenience root scripts
├── README.md
├── AI_WORK_LOG.md
├── backend/
│   ├── package.json
│   ├── data/                      # SQLite database file (created automatically, gitignored)
│   ├── src/
│   │   ├── app.js                 # Express app factory
│   │   ├── server.js              # HTTP server entry point
│   │   ├── config/env.js          # Environment loader & mode detection
│   │   ├── db/database.js         # SQLite schema & connection
│   │   ├── middleware/errorHandler.js
│   │   ├── security/urlGuard.js   # SSRF protection
│   │   ├── services/
│   │   │   ├── auditService.js
│   │   │   ├── emailService.js
│   │   │   └── skipcashService.js
│   │   └── routes/
│   │       ├── audits.js
│   │       ├── notificationRoutes.js
│   │       ├── payments.js
│   │       └── dashboard.js
│   └── tests/
│       ├── audit.test.js
│       ├── notifications.test.js
│       ├── ssrf.test.js
│       └── payments.test.js
└── frontend/
    ├── package.json
    ├── index.html
    ├── vite.config.js
    └── src/
        ├── main.jsx
        ├── App.jsx
        ├── index.css
        ├── api/client.js
        ├── components/
        │   ├── Layout.jsx
        │   ├── AuditEmailDraft.jsx
        │   ├── StatusBadge.jsx
        │   └── FeedbackBanner.jsx
        └── pages/
            ├── DashboardPage.jsx
            ├── NewAuditPage.jsx
            ├── AuditResultsPage.jsx
            ├── AuditHistoryPage.jsx
            ├── PaymentsPage.jsx
            ├── NotificationSettingsPage.jsx
            └── OutreachDraftsPage.jsx
```

---

## Prerequisites

- **Node.js** `>= 22.5.0` (recommended: **Node.js 24 LTS**, tested on `v24.18.0`)
- **npm** `>= 10`
- Windows PowerShell (commands below use PowerShell syntax)

---

## Installation Instructions (Windows PowerShell)

```powershell
cd "c:\Users\DELL\OneDrive\Desktop\practical test\WebsiteAuditApp"
npm --prefix backend install
npm --prefix frontend install
```

Copy the environment template. Payment creation and email delivery require their respective credentials.

```powershell
Copy-Item .env.example backend\.env
```

---

## Running the Application Locally (Windows PowerShell)

### 1. Start the Backend (Terminal 1)

```powershell
cd "c:\Users\DELL\OneDrive\Desktop\practical test\WebsiteAuditApp"
npm run start:backend
```

For auto-reload during development:

```powershell
npm run dev:backend
```

Backend runs at: `http://localhost:4000` (health check: `http://localhost:4000/api/health`).

### 2. Start the Frontend (Terminal 2)

```powershell
cd "c:\Users\DELL\OneDrive\Desktop\practical test\WebsiteAuditApp"
npm run dev:frontend
```

Frontend runs at: `http://localhost:5173`

Vite proxies `/api/*` requests directly to `http://localhost:4000`.

---

## Database Setup

No manual database setup is required. When the backend starts, `backend/src/db/database.js`:
1. Automatically creates `backend/data/website_audit.db` (or the path specified in `DATABASE_PATH`).
2. Enables WAL journal mode and foreign-key enforcement.
3. Creates the tables if they do not exist: `audits`, `payments`, `payment_events`, and email notification preferences/logs. Legacy messaging tables are removed by migration.

All records persist across server restarts.

---

## Environment Variables (`backend/.env`)

Never commit real secrets. All credentials live strictly on the backend:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | Backend server port | `4000` |
| `FRONTEND_ORIGIN` | Allowed CORS origin | `http://localhost:5173` |
| `DATABASE_PATH` | SQLite database file path | `./data/website_audit.db` |
| `AUDIT_TIMEOUT_MS` | Per-request timeout (ms) | `10000` |
| `AUDIT_MAX_BYTES` | Max response size (bytes) | `2097152` (2 MB) |
| `AUDIT_MAX_REDIRECTS` | Max redirect hops followed | `5` |
| `EMAIL_HOST` | SMTP server hostname | `smtp.gmail.com` |
| `EMAIL_PORT` | SMTP server port | `587` |
| `EMAIL_SECURE` | Use TLS immediately (`true` for port 465) | `false` |
| `EMAIL_USER` | SMTP account username | *(empty)* |
| `EMAIL_PASSWORD` | SMTP password or Gmail App Password | *(empty)* |
| `EMAIL_FROM` | Sender address | Defaults to `EMAIL_USER` |
| `SKIPCASH_ENVIRONMENT` | `sandbox` or `production` | `sandbox` |
| `SKIPCASH_SECRET_KEY` | SkipCash secret key (HMAC signing) | Required |
| `SKIPCASH_KEY_ID` | GUID Key ID for the selected SkipCash environment | Required |
| `SKIPCASH_CLIENT_ID` | SkipCash Client ID (backend `GET` verification) | Required |
| `SKIPCASH_SANDBOX_URL` | SkipCash sandbox base URL | `https://skipcashtest.azurewebsites.net` |
| `SKIPCASH_PRODUCTION_URL` | SkipCash production base URL | `https://api.skipcash.app` |
| `SKIPCASH_WEBHOOK_KEY` | SkipCash webhook signing key | Required |
| `PAYMENTS_ADMIN_TOKEN` | Backend-only Bearer token protecting payment administration and PII | Required for payment administration (32+ characters) |
| `SKIPCASH_RETURN_URL` | Browser return URL after checkout | `http://localhost:5173/payments/status` |
| `SKIPCASH_CURRENCY` | Payment currency code | `QAR` |
| `EXTENDED_AUDIT_PRICE` | Fixed price of Extended Audit | `49.00` |

---

## SkipCash Payment Gateway Setup & Testing

1. **Configure Environment (`backend/.env`)**:
   - Copy `.env.example` to `backend/.env` (never commit `backend/.env`).
   - Add your newly rotated SkipCash sandbox credentials:
     - `SKIPCASH_ENVIRONMENT=sandbox`
     - `SKIPCASH_SECRET_KEY=<your-rotated-sandbox-secret-key>`
     - `SKIPCASH_KEY_ID=<GUID from the private key created in the selected SkipCash environment>`
     - `SKIPCASH_CLIENT_ID=<your-client-id>`
     - `SKIPCASH_SANDBOX_URL=https://skipcashtest.azurewebsites.net`
     - `SKIPCASH_PRODUCTION_URL=https://api.skipcash.app`
     - `SKIPCASH_WEBHOOK_KEY=<your-rotated-webhook-key>`
     - `PAYMENTS_ADMIN_TOKEN=<private random token of at least 32 characters>`
     - `SKIPCASH_WEBHOOK_URL=` *(optional public HTTPS URL ending in `/api/payments/webhook` or `/api/payments/notification`)*
   - Copy the Key ID exactly from the private key in the selected environment; it must parse as a GUID. Never invent or replace it with a generated UUID.
   - `backend/.env` is loaded from its absolute path and takes precedence over inherited process values for keys it contains; startup diagnostics report sources and presence only, never values. Restart the backend after editing the file.
   - The backend checks all four credentials at startup and reports missing or invalid settings without printing values. Payment creation is blocked until the Key ID, secret key, Client ID, webhook key, API URL, and any configured webhook URL are valid. Mock/simulated payments are **disabled**.
   - `PAYMENTS_ADMIN_TOKEN` is a separate backend-only secret for the payment administration list, detail, and manual verification APIs. The payment page prompts for it; it is held in memory only and is never embedded in the frontend bundle. Without it, payment administration is unavailable, but customer checkout and the reduced-PII status view remain available. Use HTTPS when exposing the app outside localhost.
2. **Official Endpoints Implemented** (per `https://dev.skipcash.app/doc/`):
   - **Create Payment**: `POST {baseUrl}/api/v1/payments` (backend route `POST /api/payments/create`)
     - `KeyId`: `SKIPCASH_KEY_ID` is sent in the request body. `SKIPCASH_CLIENT_ID` is not part of this request.
     - `Authorization`: Base64 HMAC-SHA256 using `SKIPCASH_SECRET_KEY` over non-empty `Key=Value` pairs joined by `,` in this exact order:
       `Uid, KeyId, Amount, FirstName, LastName, Phone, Email, TransactionId, Custom1`
     - Backend validates all required shopper fields (`FirstName`, `LastName`, `Phone`, and `Email`) and enforces SkipCash's documented per-field size limits before making the provider request.
     - Supports optional non-signature fields (`ExpiryDate`, `Subject`, `Description`, `Custom2`–`Custom10`, `ReturnUrl`, `WebhookUrl`) included only when non-empty.
     - Frontend collects first name, last name, email, and phone, then redirects automatically to `resultObj.payUrl`.
   - **Verify Payment**: `GET {baseUrl}/api/v1/payments/{id}` (admin route `POST /api/payments/:id/verify`; customer status flow uses rate-limited `POST /api/payments/status/:reference/verify`)
     - `Authorization`: `SKIPCASH_CLIENT_ID`
     - Cross-checks returned `PaymentId`, `TransactionId`, `Amount`, `Currency`, and `StatusId` against SQLite when those response fields are provided.
   - **Webhook Receiver**: `POST /api/payments/webhook` (and alias `POST /api/payments/notification`)
     - `Authorization`: Base64 HMAC-SHA256 using `SKIPCASH_WEBHOOK_KEY` over non-empty pairs in this exact order:
       `PaymentId, Amount, StatusId, TransactionId, Custom1, VisaId`
       compared with `crypto.timingSafeEqual`.
   - **Payment Status Routes**: `/payments/status`, `/payments/status/:id`, `/payments/success`, `/payments/failed`, `/payments/pending`, `/payments/cancelled` (backed by stored status and server-side verification; public API responses exclude customer contact and billing details).
3. **Official StatusId Mapping**:
   - `0` New / `1` Pending / `7` Pending refund / `12` Customer started payment process → `pending`
   - `2` Paid → `paid`
   - `3` Canceled → `cancelled`
   - `4` Failed / `5` Rejected / `8` Refund failed → `failed`
   - `6` Refunded → `refunded` (stored as a distinct state)
4. **Idempotency & Security**:
   - Supports `Idempotency-Key` header (or `idempotencyKey` body field) to prevent duplicate payment creation (`200` on repeat, `409` on conflicting reuse).
   - Each webhook/verification event computes a SHA-256 `event_key` stored in `payment_events` (`UNIQUE`). Replayed webhooks return `200 OK` with `duplicate: true` without repeating state updates.
   - Late pending, failed, or cancelled events cannot downgrade a `paid` order; a verified refund transitions it to `refunded`, which is terminal against later stale events.
   - Payment administration list, detail, and manual verification routes require `Authorization: Bearer <PAYMENTS_ADMIN_TOKEN>`; public customer status routes return an allow-listed, non-PII response.
   - Browser return URL query parameters never mark an order as `paid`.
5. **Running the Automated Tests**:
   - Run `npm test` to execute automated tests covering payment creation, status transitions including refunds, mismatched webhook identifiers, access control and PII filtering, signature validation, idempotency, payment verification, missing-credentials refusal (`503`), and legacy DB migration.
   - For sandbox webhooks from localhost, expose `http://localhost:4000` over HTTPS (e.g., via ngrok) and configure that public URL ending in `/api/payments/webhook` in the SkipCash Merchant Portal and `SKIPCASH_WEBHOOK_URL`. The backend receives notifications at `POST /api/payments/webhook`; localhost itself is not reachable by SkipCash.

---

## Email Notifications Setup (Nodemailer / Gmail SMTP)

### 1. Configure Gmail SMTP
1. Enable **2-Step Verification** on your Google Account.
2. Go to **Google Account → Security → App passwords** and generate a 16-character App Password for Mail.
3. Set these variables in `backend/.env`:
   - `EMAIL_HOST=smtp.gmail.com`
   - `EMAIL_PORT=587`
   - `EMAIL_SECURE=false`
   - `EMAIL_USER=<your-gmail-address>`
   - `EMAIL_PASSWORD=<your-16-char-app-password>`
   - `EMAIL_FROM=<your-gmail-address>`
   *(Never use your regular Gmail password.)*

### 2. Configure Preferences in the Dashboard
1. Restart the backend (`npm run start:backend`) and open **Notifications** in the sidebar (`http://localhost:5173/notifications`).
2. Enter your notification email address, toggle **Enable email notifications**, select desired triggers, and click **Save Notification Preferences**.
3. Click **Send Test Email** to verify SMTP delivery.
4. Run or open a successful audit. The audit results page automatically generates an editable email draft. Review the recipient, sender, subject, description, findings, and report link in the preview before clicking **Send Email**.

### 3. Email Preview, Send, History & Notification API Endpoints
- `POST /api/email/preview` — Generate exact responsive HTML & plain-text email preview from real SQLite audit results (never sends)
- `POST /api/email/send` — Persist `email_history` row (`pending` → `sent` / `failed`), link/create a lead when provided, prevent duplicates via `Idempotency-Key`, and deliver the exact previewed email via Nodemailer
- `GET /api/email/history` — Retrieve persisted email history (supports `?status=pending|sent|failed`)
- `GET /api/email/:id` — Retrieve a single email record with complete HTML & plain-text content
- `GET /api/leads` & `POST /api/leads` — Manage email-based leads linked to audits
- `GET /api/notifications/preferences` — Load saved email preferences & delivery logs
- `PUT /api/notifications/preferences` — Save email address, toggle, and trigger preferences
- `POST /api/notifications/email/test` — Send a real SMTP test email
- `POST /api/notifications/email/audit-draft` — Generate an email draft from a completed audit
- `POST /api/notifications/email/audit-send` — Send the reviewed draft through the configured SMTP transport

> **Note:** Notifications run best-effort inside `POST /api/audits` after audit records are persisted in SQLite. Notification failures never cause the website audit itself to fail. Duplicate notifications are prevented via `notification_logs.event_key` (`UNIQUE`) and `email_history.idempotency_key` (`UNIQUE`). Performance and accessibility scores show `N/A` unless measured externally.

---

## Running Automated Tests

```powershell
cd "c:\Users\DELL\OneDrive\Desktop\practical test\WebsiteAuditApp"
npm test
```

Or directly inside `backend/`:

```powershell
npm --prefix backend test
```

Tests cover:
1. Successful audit with redirect following, metadata extraction for all 8 fields, `null` for missing tags, and SQLite persistence (`backend/tests/audit.test.js`).
2. Rejection of `localhost`, loopback, private, link-local, cloud metadata, IPv4-mapped IPv6, internal hostnames, non-HTTP(S) schemes, DNS resolving to private IPs, and redirects targeting internal IPs (`backend/tests/ssrf.test.js`).
3. SkipCash sandbox initiation, invalid webhook signature rejection (`401`), valid signature transition to `paid`, repeated identical notification handling without duplicates, and non-downgrade protection (`backend/tests/payments.test.js`).
4. SMTP preference validation, test and audit email delivery, persisted findings, editable draft content, optional metrics, and escaped HTML (`backend/tests/notifications.test.js`).

All external provider calls (target websites, SMTP, SkipCash API) are mocked inside tests.

---

## GitHub Actions CI

`.github/workflows/ci.yml` runs on every `pull_request` (and push to `main`/`master`):
- Sets up Node.js 24
- Installs backend dependencies (`npm --prefix backend ci`)
- Runs automated tests (`npm --prefix backend test`) — fails the check if any test fails
- Installs frontend dependencies and verifies the production Vite build

---

## Security Measures

- **SSRF Defense (`backend/src/security/urlGuard.js`)**:
  - Allows only `http:` and `https:` protocols without embedded credentials.
  - Rejects `localhost`, `.localhost`, `.local`, `.internal`, `.home.arpa`, metadata hostnames, and single-label internal hostnames.
  - Blocks private, loopback, link-local, multicast, carrier-grade NAT, unspecified, reserved, and documentation IPv4/IPv6 ranges (including IPv4-mapped IPv6 `::ffff:127.0.0.1` and NAT64).
  - Resolves DNS and rejects the request if **any** returned IP is unsafe.
  - Pins the validated IP in `http`/`https` `lookup` to prevent DNS rebinding.
  - Re-validates every redirect hop (max 5 redirects), enforces request timeout (10 s) and max response size (2 MB, including decompression bomb protection).
- **Secret Hygiene**: `.env` is in `.gitignore`; `.env.example` holds placeholders only; frontend never receives API keys; errors never print secrets.
- **Webhook Authenticity**: HMAC-SHA256 verified with `crypto.timingSafeEqual` and amount cross-checked against stored order amount.

---

## Known Limitations

- Performs basic server-side HTML inspection only; JavaScript-rendered SPAs (client-side meta tags) are not executed in a headless browser.
- Localhost cannot receive real external SkipCash webhooks directly without a public HTTPS tunnel (e.g., ngrok or a deployed staging server).
- Uses fictional test data only; no user authentication / multi-tenant login system is included for this single-evaluator assessment app.

---

## Acceptance Checklist

- [x] Enter public URL & run backend audit
- [x] All 8 metadata fields displayed; missing fields show `Not Found`
- [x] Basic metadata disclaimer shown (not a full SEO audit)
- [x] Audits persisted in SQLite & visible after restart
- [x] Automatically generated editable audit email draft with recipient, subject, and professional preview
- [x] Nodemailer SMTP send flow and configurable email notifications
- [x] Fixed-price Extended Audit payment with SkipCash sandbox HMAC + webhook verification
- [x] Idempotent notification handling + clearly labelled Simulated Payment Mode
- [x] No card details collected; browser return never marks Paid
- [x] Outreach Drafts page (LinkedIn post with audience/CTA/metric)
- [x] Strict SSRF protection (localhost/private/DNS/redirects/timeout/size limit)
- [x] Automated tests executed and passing
- [x] GitHub Actions PR CI workflow included
- [x] `README.md`, `.env.example`, `.gitignore`, and `AI_WORK_LOG.md` created
