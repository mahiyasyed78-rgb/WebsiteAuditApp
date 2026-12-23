import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/db/database.js';
import { createApp } from '../src/app.js';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('Website Audit API & Metadata Extraction', () => {
  let db;
  let server;
  let baseUrl;

  before(async () => {
    db = createDatabase(':memory:');

    const config = {
      port: 0,
      frontendOrigin: '*',
      audit: { timeoutMs: 5000, maxBytes: 1024 * 1024, maxRedirects: 5, userAgent: 'TestAgent/1.0' },
      skipcash: {
        mode: 'simulated',
        baseUrl: 'https://skipcashtest.azurewebsites.net',
        currency: 'QAR',
        extendedAuditPrice: '49.00',
        serviceName: 'Extended Website Audit',
        hasCredentials: false,
      },
    };

    // Mock validator + multi-hop redirect fetcher (no external network required in tests)
    const auditDependencies = {
      validateUrl: async (rawUrl) => ({
        url: new URL(rawUrl),
        hostname: new URL(rawUrl).hostname,
        pinnedAddress: '93.184.216.34',
        pinnedFamily: 4,
      }),
      requestHop: async (target) => {
        if (target.url.hostname === 'example.com') {
          return {
            isRedirect: true,
            statusCode: 301,
            location: 'https://www.example.com/landing',
            url: target.url.toString(),
          };
        }
        return {
          isRedirect: false,
          statusCode: 200,
          url: target.url.toString(),
          contentType: 'text/html; charset=utf-8',
          body: `
            <!doctype html>
            <html>
              <head>
                <title>Example Landing Page</title>
                <meta name="description" content="Fast metadata test description." />
                <link rel="canonical" href="/canonical-page" />
                <meta property="og:title" content="Example OG Title" />
              </head>
              <body>
                <h1>Primary Hero Heading</h1>
                <h1>Secondary Heading</h1>
              </body>
            </html>
          `,
        };
      },
    };

    const app = createApp({ db, config, auditDependencies });
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(() => {
    server.close();
    db.close();
  });

  it('extracts all required metadata fields, follows redirects, keeps missing fields null, and persists to SQLite', async () => {
    const createRes = await fetch(`${baseUrl}/api/audits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com' }),
    });

    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const audit = created.audit;

    assert.equal(audit.original_url, 'https://example.com/');
    assert.equal(audit.final_url, 'https://www.example.com/landing');
    assert.equal(audit.http_status, 200);
    assert.equal(audit.audit_status, 'success');
    assert.equal(audit.page_title, 'Example Landing Page');
    assert.equal(audit.meta_description, 'Fast metadata test description.');
    assert.equal(audit.canonical_url, 'https://www.example.com/canonical-page');
    assert.equal(audit.first_h1, 'Primary Hero Heading');
    assert.equal(audit.og_title, 'Example OG Title');
    // Missing og:description must be null so frontend renders "Not Found"
    assert.equal(audit.og_description, null);

    // Verify persistence via GET /api/audits and GET /api/audits/:id
    const listRes = await fetch(`${baseUrl}/api/audits`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.audits.length, 1);
    assert.equal(listData.audits[0].id, audit.id);

    const detailRes = await fetch(`${baseUrl}/api/audits/${audit.id}`);
    assert.equal(detailRes.status, 200);
    const detailData = await detailRes.json();
    assert.equal(detailData.audit.page_title, 'Example Landing Page');
    assert.equal(detailData.findings.overallScore, created.findings.overallScore);
    assert.equal('findings_json' in detailData.audit, false);
  });
});
