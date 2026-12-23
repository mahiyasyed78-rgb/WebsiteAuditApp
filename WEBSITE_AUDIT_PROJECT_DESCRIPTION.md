# Website Audit App

## Short Description

Website Audit App is a full-stack web application that inspects essential HTML metadata on public websites and keeps audit results in a searchable history. It also provides editable audit-report emails, SMTP notifications, and an implemented SkipCash checkout flow for an optional extended-audit service.

## Detailed Description

The application gives website owners and developers a quick way to check how a page presents itself to search engines and social platforms. A user submits a public HTTP or HTTPS URL; the backend safely fetches the page, follows validated redirects, and extracts its final URL, HTTP status, page title, meta description, canonical URL, first H1, and Open Graph title and description. The app highlights missing metadata and presents findings and recommendations in an audit results view.

Audit results, audit failures, leads, email records, payment orders, and notification events are stored in SQLite. The dashboard summarizes audit, email, and payment activity, while audit history lets users revisit saved records. Completed audits can be used to prepare an editable email report with a preview before sending. Notification preferences support configurable audit-related email alerts. A separate outreach page provides editable promotional and follow-up drafts for manual review.

**Scope limitation:** This is a basic HTML metadata inspection, not a complete technical SEO, performance, accessibility, or security audit. Performance and accessibility measurements are not independently collected by the application.

## Key Features

1. **Basic website metadata inspection** with extraction of eight page and response fields.
2. **SSRF-conscious URL fetching**, including restrictions on private/local targets, DNS validation and IP pinning, redirect revalidation, timeouts, and response-size limits.
3. **Saved audit results and history**, including missing-field findings, scores, issues, and recommendations.
4. **Dashboard and activity view** summarizing audits, emails, and payment records.
5. **Email workflow** with editable audit-report previews, SMTP sending, test messages, notification preferences, and email history.
6. **SkipCash extended-audit checkout implementation** with payment records, status display, server-side verification, and signed, idempotent webhook handling.
7. **Manual outreach drafts** for LinkedIn and personalized email; the app does not publish or send these drafts automatically.

## Technologies Used

- **Languages:** JavaScript (ES modules; JSX for React views)
- **Frontend:** React 18, React Router 6, Vite 6, custom responsive CSS, and `lucide-react`
- **Backend:** Node.js (version 22.5 or newer) and Express 4
- **Database:** SQLite through Node.js's built-in `node:sqlite` (`DatabaseSync`)
- **HTML parsing and validation:** Cheerio and Zod
- **Configuration and email:** dotenv and Nodemailer/SMTP
- **Payment integration:** SkipCash Sandbox API
- **Testing and CI:** Node.js built-in test runner and GitHub Actions

## Technical Implementation

The React frontend communicates with an Express REST API; during development, Vite proxies `/api` requests to the backend. The backend validates request data with Zod and uses a URL guard before fetching a submitted site. Cheerio parses the returned HTML, and the audit service records extracted fields and findings in SQLite. Database setup and migrations are handled by the existing backend.

Email content is generated from audit data, previewed and editable in the interface, then sent through a configured SMTP server using Nodemailer. Email history and notification preferences are persisted separately from SMTP credentials.

The payment service constructs and signs SkipCash payment requests on the backend, stores payment and event data in SQLite, and provides a checkout redirect and status page. Payment state is not determined from browser-return parameters alone: the code supports SkipCash server-side status verification and verifies webhook signatures before applying notifications. The implementation and automated tests cover request construction and payment handling, but a successful real Sandbox checkout and provider callback were **not confirmed** during this project analysis. Live provider validation therefore remains dependent on authentic, working merchant credentials and a completed Sandbox transaction. SMTP delivery likewise requires valid SMTP settings.

## GitHub Repository

[https://github.com/mahiyasyed78-rgb/WebsiteAuditApp](https://github.com/mahiyasyed78-rgb/WebsiteAuditApp)

## Professional Email Draft

**Subject: Project Description – Website Audit App**

Hello,

I’d like to share my Website Audit App, a full-stack application for inspecting essential website metadata and reviewing saved audit results. Users can check page titles, descriptions, canonical URLs, headings, and Open Graph tags, then view findings and recommendations in a dashboard and audit history.

The project is built with React, Vite, JavaScript, Node.js, Express, and SQLite. Its backend includes safeguards for fetching public websites, while its email workflow supports editable report previews and SMTP delivery. It also includes an implemented SkipCash Sandbox checkout and payment-verification flow; a successful live Sandbox transaction has not yet been confirmed.

You can view the source code here: [WebsiteAuditApp on GitHub](https://github.com/mahiyasyed78-rgb/WebsiteAuditApp).

Best regards,  
[Your Name]
