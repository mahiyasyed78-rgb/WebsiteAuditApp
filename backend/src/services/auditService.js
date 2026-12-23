import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { load } from 'cheerio';
import { validateAuditUrl, UnsafeUrlError } from '../security/urlGuard.js';

export class AuditFetchError extends Error {
  constructor(message, code = 'FETCH_ERROR', statusCode = 502) {
    super(message);
    this.name = 'AuditFetchError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function cleanText(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Extracts the required basic SEO / social metadata fields from raw HTML.
 * Missing fields return null so the UI can consistently display "Not Found".
 */
export function extractMetadata(html, finalUrl, httpStatus) {
  const $ = load(html || '');

  const pageTitle = cleanText($('title').first().text());
  const metaDescription = cleanText(
    $('meta[name="description" i]').first().attr('content') ||
      $('meta[name="Description"]').first().attr('content'),
  );
  const canonicalRaw = cleanText($('link[rel="canonical" i]').first().attr('href'));
  let canonicalUrl = canonicalRaw;
  if (canonicalRaw && finalUrl) {
    try {
      canonicalUrl = new URL(canonicalRaw, finalUrl).toString();
    } catch {
      canonicalUrl = canonicalRaw;
    }
  }
  const firstH1 = cleanText($('h1').first().text());
  const ogTitle = cleanText($('meta[property="og:title" i]').first().attr('content'));
  const ogDescription = cleanText($('meta[property="og:description" i]').first().attr('content'));

  return {
    finalUrl,
    httpStatus,
    pageTitle,
    metaDescription,
    canonicalUrl,
    firstH1,
    ogTitle,
    ogDescription,
  };
}

function decompressBuffer(buffer, contentEncoding, maxBytes) {
  const encoding = (contentEncoding || '').toLowerCase().trim();
  const options = { maxOutputLength: maxBytes };

  try {
    if (encoding === 'gzip' || encoding === 'x-gzip') {
      return zlib.gunzipSync(buffer, options);
    }
    if (encoding === 'deflate') {
      return zlib.inflateSync(buffer, options);
    }
    if (encoding === 'br') {
      return zlib.brotliDecompressSync(buffer, options);
    }
    return buffer;
  } catch (err) {
    if (err.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new AuditFetchError(
        `Decompressed website response exceeded the maximum allowed size (${maxBytes} bytes).`,
        'RESPONSE_TOO_LARGE',
        413,
      );
    }
    return buffer;
  }
}

function requestSingleHop(target, options) {
  const { timeoutMs, maxBytes, userAgent } = options;
  const { url, hostname, pinnedAddress, pinnedFamily } = target;
  const transport = url.protocol === 'https:' ? https : http;
  const defaultPort = url.protocol === 'https:' ? 443 : 80;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, arg) => {
      if (!settled) {
        settled = true;
        fn(arg);
      }
    };

    const req = transport.request(
      {
        protocol: url.protocol,
        hostname,
        port: url.port ? Number.parseInt(url.port, 10) : defaultPort,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        // Pin DNS lookup to the already-validated IP address to prevent DNS rebinding
        lookup: (_host, lookupOpts, cb) => {
          if (typeof lookupOpts === 'function') {
            lookupOpts(null, pinnedAddress, pinnedFamily);
            return;
          }
          if (lookupOpts && lookupOpts.all) {
            cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
            return;
          }
          cb(null, pinnedAddress, pinnedFamily);
        },
        servername: url.protocol === 'https:' ? hostname : undefined,
        headers: {
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Encoding': 'gzip, deflate, br',
          Connection: 'close',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const statusCode = res.statusCode || 0;
        const location = res.headers.location;

        // If redirect, immediately stop reading body and return redirect target
        if ([301, 302, 303, 307, 308].includes(statusCode) && location) {
          res.resume();
          finish(resolve, {
            isRedirect: true,
            statusCode,
            location,
            url: url.toString(),
          });
          return;
        }

        const contentLengthHeader = Number.parseInt(res.headers['content-length'] || '', 10);
        if (Number.isFinite(contentLengthHeader) && contentLengthHeader > maxBytes) {
          res.destroy();
          req.destroy();
          finish(
            reject,
            new AuditFetchError(
              `Website response exceeds the maximum allowed size of ${maxBytes} bytes.`,
              'RESPONSE_TOO_LARGE',
              413,
            ),
          );
          return;
        }

        const chunks = [];
        let receivedBytes = 0;

        res.on('data', (chunk) => {
          receivedBytes += chunk.length;
          if (receivedBytes > maxBytes) {
            res.destroy();
            req.destroy();
            finish(
              reject,
              new AuditFetchError(
                `Website response exceeded the maximum allowed size of ${maxBytes} bytes.`,
                'RESPONSE_TOO_LARGE',
                413,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          const rawBuffer = Buffer.concat(chunks);
          const decodedBuffer = decompressBuffer(rawBuffer, res.headers['content-encoding'], maxBytes);
          finish(resolve, {
            isRedirect: false,
            statusCode,
            url: url.toString(),
            contentType: String(res.headers['content-type'] || ''),
            headers: res.headers || {},
            body: decodedBuffer.toString('utf8'),
          });
        });

        res.on('error', (err) => {
          finish(
            reject,
            new AuditFetchError(`Failed while reading website response: ${err.message}`, 'READ_ERROR', 502),
          );
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('TIMEOUT'));
      finish(
        reject,
        new AuditFetchError(
          `Request timed out after ${timeoutMs} ms. The website took too long to respond.`,
          'TIMEOUT',
          504,
        ),
      );
    });

    req.on('error', (err) => {
      if (err.message === 'TIMEOUT') return;
      if (err.code === 'ECONNREFUSED' || err.code === 'EHOSTUNREACH' || err.code === 'ENOTFOUND') {
        finish(
          reject,
          new AuditFetchError(
            'The website could not be reached. Please check the URL and try again.',
            'UNREACHABLE',
            502,
          ),
        );
        return;
      }
      finish(
        reject,
        new AuditFetchError(`Network error while contacting website: ${err.message}`, 'NETWORK_ERROR', 502),
      );
    });

    req.end();
  });
}

/**
 * Performs an SSRF-safe fetch following redirects manually and re-validating every hop.
 */
export async function safeFetchWebsite(initialUrl, config, dependencies = {}) {
  const validateUrl = dependencies.validateUrl || ((u) => validateAuditUrl(u));
  const doSingleHop = dependencies.requestHop || requestSingleHop;
  const maxRedirects = config.maxRedirects ?? 5;

  let currentUrl = initialUrl;
  let redirectCount = 0;

  while (true) {
    const validatedTarget = await validateUrl(currentUrl);
    const hop = await doSingleHop(validatedTarget, {
      timeoutMs: config.timeoutMs ?? 10_000,
      maxBytes: config.maxBytes ?? 2 * 1024 * 1024,
      userAgent: config.userAgent || 'WebsiteAuditApp/1.0',
    });

    if (hop.isRedirect) {
      redirectCount += 1;
      if (redirectCount > maxRedirects) {
        throw new AuditFetchError(
          `Too many redirects (exceeded limit of ${maxRedirects}).`,
          'TOO_MANY_REDIRECTS',
          502,
        );
      }
      let nextUrl;
      try {
        nextUrl = new URL(hop.location, validatedTarget.url.toString()).toString();
      } catch {
        throw new UnsafeUrlError('Website returned an invalid redirect location.', 'INVALID_REDIRECT');
      }
      currentUrl = nextUrl;
      continue;
    }

    return hop;
  }
}

/**
 * Runs a full basic metadata audit and persists the result in SQLite.
 * Failed fetches to valid-format URLs (e.g. timeouts) are also logged so history stays accurate;
 * SSRF/unsafe URL rejections throw UnsafeUrlError with HTTP 400 and are NOT fetched.
 */
export async function runWebsiteAudit(db, rawUrl, auditConfig, dependencies = {}) {
  const validateUrl = dependencies.validateUrl || ((u) => validateAuditUrl(u));
  // First validate the initial URL strictly before attempting anything
  const initialTarget = await validateUrl(rawUrl);
  const originalUrl = initialTarget.url.toString();

  try {
    const response = await safeFetchWebsite(originalUrl, auditConfig, {
      validateUrl,
      requestHop: dependencies.requestHop,
    });

    const metadata = extractMetadata(response.body, response.url, response.statusCode);
    if (typeof dependencies.onResponseHeaders === 'function') {
      dependencies.onResponseHeaders(response.headers || null);
    }
    const stmt = db.prepare(`
      INSERT INTO audits (
        original_url, final_url, http_status, audit_status, error_message,
        page_title, meta_description, canonical_url, first_h1, og_title, og_description
      ) VALUES (?, ?, ?, 'success', NULL, ?, ?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      originalUrl,
      metadata.finalUrl,
      metadata.httpStatus,
      metadata.pageTitle,
      metadata.metaDescription,
      metadata.canonicalUrl,
      metadata.firstH1,
      metadata.ogTitle,
      metadata.ogDescription,
    );

    return db.prepare('SELECT * FROM audits WHERE id = ?').get(Number(result.lastInsertRowid));
  } catch (err) {
    // Save failed audit attempts for audit history when the URL itself wasn't blocked as unsafe
    const stmt = db.prepare(`
      INSERT INTO audits (
        original_url, final_url, http_status, audit_status, error_message
      ) VALUES (?, NULL, NULL, 'failed', ?)
    `);
    const result = stmt.run(originalUrl, err.message);
    err.auditRecord = db.prepare('SELECT * FROM audits WHERE id = ?').get(Number(result.lastInsertRowid));
    throw err;
  }
}
