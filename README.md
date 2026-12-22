<<<<<<< HEAD
# WebsiteAuditApp

A full-stack **Website Audit & Lead Follow-up** web application built with React, Vite, Node.js, Express (ES Modules), and SQLite (`node:sqlite`).

> **Scope disclaimer:** This application performs a **basic HTML metadata inspection** (8 fields). It is **not** a complete technical SEO, performance, accessibility, or security audit.

---

## Features

1. **Dashboard**: Real-time summary counters (total audits, total leads, WhatsApp attempts/successes/failures, total/pending/paid/failed payments) plus a unified recent activity feed.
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
3. **Audit History & Results**: Persisted in SQLite across server restarts. Open any previous audit to inspect all extracted metadata and linked leads/messages/payments.
4. **Lead Management & WhatsApp Integration**:
   - Captures lead name, test phone number, and explicit WhatsApp consent checkbox.
   - Blocks sending without explicit opt-in consent.
   - Implements the official **Meta WhatsApp Cloud API** (`POST https://graph.facebook.com/{API_VERSION}/{PHONE_NUMBER_ID}/messages`).
   - Clearly distinguishes **API acceptance (`200 OK`)** from confirmed handset delivery.
   - Automatically uses clearly labelled **WhatsApp Mock Mode** when credentials are missing, saving attempts and showing the exact request payload structure (without secrets).
5. **Extended Audit Payments (SkipCash)**:
   - Displays the fictional fixed-price **Extended Website Audit** service (`QAR 49.00` by default).
   - Implements the official **SkipCash Sandbox API** (`POST https://skipcashtest.azurewebsites.net/api/v1/payments`) with Base64 HMAC-SHA256 signing using the exact documented field ordering.
   - Verifies webhook signatures (`Authorization` header) with `crypto.timingSafeEqual` using `SKIPCASH_WEBHOOK_KEY`.
   - Handles repeated notifications **idempotently** via `payment_events.event_key` (`UNIQUE`) and prevents downgrading `paid` orders.
   - Never collects card details and never marks orders `paid` on browser return.
   - Automatically uses clearly labelled **Simulated Payment Mode** when sandbox credentials are missing.
6. **Outreach Drafts**: Pre-written LinkedIn promotional post (with target audience, CTA, and 1 performance metric) and short WhatsApp follow-up draft with copy buttons. Never sent automatically.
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
  ├── whatsappService.js ── Meta WhatsApp Cloud API + Mock Mode
  ├── skipcashService.js ── SkipCash Sandbox HMAC signing + idempotent webhooks
  └── database.js        ── SQLite (audits, leads, message_attempts, payments, payment_events)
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
│   │   │   ├── whatsappService.js
│   │   │   └── skipcashService.js
│   │   └── routes/
│   │       ├── audits.js
│   │       ├── leads.js
│   │       ├── whatsapp.js
│   │       ├── payments.js
│   │       └── dashboard.js
│   └── tests/
│       ├── audit.test.js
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
        │   ├── StatusBadge.jsx
        │   └── FeedbackBanner.jsx
        └── pages/
            ├── DashboardPage.jsx
            ├── NewAuditPage.jsx
            ├── AuditResultsPage.jsx
            ├── AuditHistoryPage.jsx
            ├── LeadFollowupPage.jsx
            ├── PaymentsPage.jsx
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

Copy the environment template (optional — the app runs out of the box in Mock/Simulated modes):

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
3. Creates the tables if they do not exist: `audits`, `leads`, `message_attempts`, `payments`, and `payment_events`.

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
| `WHATSAPP_MODE` | `auto`, `mock`, or `live` | `auto` |
| `WHATSAPP_API_VERSION` | Meta Graph API version | `v22.0` |
| `WHATSAPP_PHONE_NUMBER_ID` | Organizer-provided Phone Number ID | *(empty → Mock Mode)* |
| `WHATSAPP_ACCESS_TOKEN` | Organizer-provided Cloud API token | *(empty → Mock Mode)* |
| `WHATSAPP_APPROVED_TEST_RECIPIENT` | Optional strict allowlist phone number | *(empty)* |
| `SKIPCASH_MODE` | `auto`, `simulated`, or `sandbox` | `auto` |
| `SKIPCASH_BASE_URL` | SkipCash sandbox base URL | `https://skipcashtest.azurewebsites.net` |
| `SKIPCASH_KEY_ID` | Organizer-provided sandbox Key ID | *(empty → Simulated)* |
| `SKIPCASH_KEY_SECRET` | Organizer-provided sandbox Secret Key | *(empty → Simulated)* |
| `SKIPCASH_WEBHOOK_KEY` | Organizer-provided Webhook signing key | *(empty)* |
| `SKIPCASH_RETURN_URL` | Browser return URL after checkout | `http://localhost:5173/payments` |
| `SKIPCASH_CURRENCY` | Payment currency code | `QAR` |
| `EXTENDED_AUDIT_PRICE` | Fixed price of Extended Audit | `49.00` |

---

## WhatsApp Cloud API Setup (and Mock Mode)

- **Official Endpoint**: `POST https://graph.facebook.com/{WHATSAPP_API_VERSION}/{WHATSAPP_PHONE_NUMBER_ID}/messages`
- **Headers**: `Content-Type: application/json`, `Authorization: Bearer <ACCESS_TOKEN>`
- **Body**: `messaging_product: "whatsapp"`, `recipient_type: "individual"`, `to: "<digits>"`, `type: "text"`, `text: { preview_url: false, body: "..." }`
- **Important**: A `200 OK` response only records status **`accepted`** (queued by Meta) and **never** claims confirmed delivery. Real delivery confirmation requires a separate WhatsApp delivery status webhook.
- **Mock Mode**: When `WHATSAPP_PHONE_NUMBER_ID` or `WHATSAPP_ACCESS_TOKEN` is missing, the app clearly displays **WhatsApp Mock Mode**, saves the attempt with `mode = "mock"` and `status = "mock_sent"`, and shows the exact API request structure with redacted secrets.

---

## SkipCash Sandbox Setup (and Simulated Payment Mode)

- **Official Sandbox Base URL**: `https://skipcashtest.azurewebsites.net`
- **Create Payment Endpoint**: `POST /api/v1/payments`
- **Authorization Header**: Base64 HMAC-SHA256 using `SKIPCASH_KEY_SECRET` over non-empty `Key=Value` pairs joined by `,` in this exact order:
  `Uid, KeyId, Amount, FirstName, LastName, Phone, Email, Street, City, State, Country, PostalCode, TransactionId, Custom1`
- **Webhook Endpoint**: `POST /api/payments/notification`
- **Webhook Verification**: Base64 HMAC-SHA256 using `SKIPCASH_WEBHOOK_KEY` over non-empty pairs in this exact order:
  `PaymentId, Amount, StatusId, TransactionId, Custom1, VisaId`
  compared using `crypto.timingSafeEqual`.
- **StatusId Mapping**: `0` New / `1` Pending / `7` Pending Refund → `pending`; `2` Paid → `paid`; `3` Canceled / `4` Failed / `5` Rejected / `6` Refunded / `8` Refund Failed → `failed`.
- **Idempotency**: Each notification computes a SHA-256 `event_key` stored in `payment_events` (`UNIQUE`). Replayed webhooks increment `duplicate_count` and return `200 OK` with `duplicate: true` without repeating updates. Once a payment is `paid`, late non-paid webhooks cannot downgrade it.
- **Simulated Payment Mode**: When sandbox keys are missing, the UI clearly shows **Simulated Payment Mode**. Orders start as `pending`, and the **Simulate Paid** / **Simulate Failed** buttons invoke the exact same idempotent `processPaymentNotification` handler. Clicking **Simulate Paid** twice demonstrates live duplicate suppression. Simulation is strictly disabled (`403`) for real sandbox orders.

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
3. SkipCash sandbox initiation, invalid webhook signature rejection (`401`), valid signature transition to `paid`, repeated identical notification handling without duplicates, non-downgrade protection, and WhatsApp consent enforcement (`backend/tests/payments.test.js`).

All external provider calls (target websites, Meta Graph API, SkipCash API) are mocked inside tests.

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
- **Consent Gate**: WhatsApp sending is strictly rejected server-side unless explicit opt-in consent is checked.

---

## Known Limitations

- Performs basic server-side HTML inspection only; JavaScript-rendered SPAs (client-side meta tags) are not executed in a headless browser.
- WhatsApp delivery confirmation webhooks (`sent` → `delivered` → `read`) are not yet wired up; live API `200 OK` is intentionally recorded only as `accepted`.
- Localhost cannot receive real external SkipCash or Meta webhooks directly without a public HTTPS tunnel (e.g., ngrok or a deployed staging server).
- Uses fictional test data only; no user authentication / multi-tenant login system is included for this single-evaluator assessment app.

---

## Acceptance Checklist

- [x] Enter public URL & run backend audit
- [x] All 8 metadata fields displayed; missing fields show `Not Found`
- [x] Basic metadata disclaimer shown (not a full SEO audit)
- [x] Audits persisted in SQLite & visible after restart
- [x] Lead form with name, test phone, explicit WhatsApp consent checkbox
- [x] Official WhatsApp Cloud API backend code + clearly labelled Mock Mode
- [x] API acceptance distinguished from confirmed delivery
- [x] Fixed-price Extended Audit payment with SkipCash sandbox HMAC + webhook verification
- [x] Idempotent notification handling + clearly labelled Simulated Payment Mode
- [x] No card details collected; browser return never marks Paid
- [x] Outreach Drafts page (LinkedIn post with audience/CTA/metric + WhatsApp draft with copy button)
- [x] Strict SSRF protection (localhost/private/DNS/redirects/timeout/size limit)
- [x] Automated tests executed and passing
- [x] GitHub Actions PR CI workflow included
- [x] `README.md`, `.env.example`, `.gitignore`, and `AI_WORK_LOG.md` created
=======
# WebsiteAuditApp
>>>>>>> 969f601bbc6f90fe5e3a117295c41c7b355d5e96
