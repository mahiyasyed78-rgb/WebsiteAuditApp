import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { validateAuditUrl, isBlockedIp } from '../src/security/urlGuard.js';
import { safeFetchWebsite } from '../src/services/auditService.js';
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

describe('SSRF Protection & URL Validation', () => {
  let db;
  let server;
  let baseUrl;

  before(async () => {
    db = createDatabase(':memory:');
    const config = {
      port: 0,
      frontendOrigin: '*',
      audit: { timeoutMs: 3000, maxBytes: 512 * 1024, maxRedirects: 3, userAgent: 'TestAgent/1.0' },
      whatsapp: { mode: 'mock', apiVersion: 'v22.0', hasCredentials: false },
      skipcash: {
        mode: 'simulated',
        baseUrl: 'https://skipcashtest.azurewebsites.net',
        currency: 'QAR',
        extendedAuditPrice: '49.00',
        serviceName: 'Extended Website Audit',
        hasCredentials: false,
      },
    };
    const app = createApp({ db, config });
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(() => {
    server.close();
    db.close();
  });

  it('blocks localhost, loopback, private, link-local, metadata, and IPv4-mapped IPv6 addresses', () => {
    const blockedIps = [
      '127.0.0.1',
      '127.255.255.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.10',
      '169.254.169.254',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
    ];
    for (const ip of blockedIps) {
      assert.equal(isBlockedIp(ip), true, `Expected ${ip} to be blocked`);
    }
    assert.equal(isBlockedIp('93.184.216.34'), false);
    assert.equal(isBlockedIp('8.8.8.8'), false);
  });

  it('rejects unsafe URLs via POST /api/audits with HTTP 400', async () => {
    const unsafeUrls = [
      'http://localhost:4000/api/health',
      'http://127.0.0.1:8080/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.1/',
      'http://10.0.0.5/internal',
      'http://[::1]:3000/',
      'http://intranet.local/status',
      'http://metadata.google.internal/',
      'http://internalservice/metrics',
      'file:///etc/passwd',
      'ftp://example.com/file.txt',
      'https://user:pass@example.com/',
    ];

    for (const target of unsafeUrls) {
      const res = await fetch(`${baseUrl}/api/audits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      assert.equal(res.status, 400, `Expected 400 for ${target}, got ${res.status}`);
      const data = await res.json();
      assert.ok(data.error, `Expected error message for ${target}`);
    }
  });

  it('rejects domains whose DNS resolves to a private IP address', async () => {
    await assert.rejects(
      () =>
        validateAuditUrl('https://evil-rebind.example.com', {
          resolveHost: async () => [{ address: '127.0.0.1', family: 4 }],
        }),
      { code: 'BLOCKED_RESOLVED_IP' },
    );
  });

  it('re-validates redirect destinations and blocks redirects to internal URLs', async () => {
    await assert.rejects(
      () =>
        safeFetchWebsite(
          'https://public-site.example.com',
          { maxRedirects: 5, timeoutMs: 2000, maxBytes: 102400 },
          {
            validateUrl: (u) =>
              validateAuditUrl(u, {
                resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
              }),
            requestHop: async () => ({
              isRedirect: true,
              statusCode: 302,
              location: 'http://127.0.0.1:4000/internal',
            }),
          },
        ),
      { code: 'BLOCKED_IP' },
    );
  });
});
