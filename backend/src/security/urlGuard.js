import dns from 'node:dns/promises';
import net from 'node:net';

export class UnsafeUrlError extends Error {
  constructor(message, code = 'UNSAFE_URL') {
    super(message);
    this.name = 'UnsafeUrlError';
    this.code = code;
    this.statusCode = 400;
  }
}

const BLOCKED_HOSTNAME_EXACT = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'ip6-localhost',
  'ip6-loopback',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.home.arpa',
  '.corp',
  '.lan',
];

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function isIpv4InCidr(ipInt, baseIp, prefixBits) {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null || ipInt === null) return false;
  const mask = prefixBits === 0 ? 0 : (~((1 << (32 - prefixBits)) - 1)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/**
 * Returns true if the given IPv4 address is loopback, private, link-local,
 * multicast, unspecified, reserved, or documentation-only.
 */
export function isBlockedIpv4(ip) {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return true;

  const blockedRanges = [
    ['0.0.0.0', 8],       // Unspecified / current network
    ['10.0.0.0', 8],      // RFC 1918 private
    ['100.64.0.0', 10],   // Carrier-grade NAT (RFC 6598)
    ['127.0.0.0', 8],     // Loopback
    ['169.254.0.0', 16],  // Link-local & cloud metadata (169.254.169.254)
    ['172.16.0.0', 12],   // RFC 1918 private
    ['192.0.0.0', 24],    // IETF protocol assignments
    ['192.0.2.0', 24],    // TEST-NET-1
    ['192.168.0.0', 16],  // RFC 1918 private
    ['198.18.0.0', 15],   // Benchmarking
    ['198.51.100.0', 24], // TEST-NET-2
    ['203.0.113.0', 24],  // TEST-NET-3
    ['224.0.0.0', 4],     // Multicast
    ['240.0.0.0', 4],     // Reserved / broadcast
  ];

  return blockedRanges.some(([base, prefix]) => isIpv4InCidr(ipInt, base, prefix));
}

function expandIpv6(rawIp) {
  const ip = rawIp.toLowerCase();
  if (ip.includes('%')) return null; // Reject zone identifiers

  // Handle embedded IPv4 suffix (e.g. ::ffff:127.0.0.1)
  let ipv6Part = ip;
  let embeddedBytes = [];
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const ipv4 = ip.slice(lastColon + 1);
    if (net.isIPv4(ipv4)) {
      const octets = ipv4.split('.').map(Number);
      embeddedBytes = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
      ipv6Part = ip.slice(0, lastColon);
    } else {
      return null;
    }
  }

  const sides = ipv6Part.split('::');
  if (sides.length > 2) return null;

  const left = sides[0] ? sides[0].split(':').filter(Boolean) : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':').filter(Boolean) : [];
  const targetGroups = 8 - embeddedBytes.length;

  let groups;
  if (sides.length === 2) {
    const missing = targetGroups - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    if (left.length !== targetGroups) return null;
    groups = left;
  }

  const numbers = groups.map((g) => Number.parseInt(g, 16));
  if (numbers.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return [...numbers, ...embeddedBytes];
}

/**
 * Returns true if the given IPv6 address is loopback, unspecified, private/ULA,
 * link-local, multicast, documentation, NAT64, or maps to a blocked IPv4 address.
 */
export function isBlockedIpv6(ip) {
  const groups = expandIpv6(ip);
  if (!groups || groups.length !== 8) return true;

  const isAllZeroExceptLast = groups.slice(0, 7).every((g) => g === 0);
  if (isAllZeroExceptLast && (groups[7] === 0 || groups[7] === 1)) {
    return true; // :: or ::1
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96) or IPv4-compatible IPv6 (::/96)
  const isIpv4Mapped =
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 &&
    groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff;
  const isIpv4Compat =
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 &&
    groups[3] === 0 && groups[4] === 0 && groups[5] === 0;
  // NAT64 well-known prefix (64:ff9b::/96)
  const isNat64 =
    groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0 &&
    groups[3] === 0 && groups[4] === 0 && groups[5] === 0;

  if (isIpv4Mapped || isIpv4Compat || isNat64) {
    const ipv4 = [
      (groups[6] >> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >> 8) & 0xff,
      groups[7] & 0xff,
    ].join('.');
    return isBlockedIpv4(ipv4);
  }

  // Unique local addresses fc00::/7
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;

  // Site-local deprecated fec0::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true;

  // Multicast ff00::/8
  if ((groups[0] & 0xff00) === 0xff00) return true;

  // Documentation 2001:db8::/32
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  return false;
}

export function isBlockedIp(address) {
  const ipVersion = net.isIP(address);
  if (ipVersion === 4) return isBlockedIpv4(address);
  if (ipVersion === 6) return isBlockedIpv6(address);
  return true;
}

function normalizeHostname(rawHostname) {
  return rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '') // Strip IPv6 brackets
    .replace(/\.+$/, '');     // Strip trailing DNS dot
}

export function isBlockedHostname(hostname) {
  if (!hostname) return true;
  if (BLOCKED_HOSTNAME_EXACT.has(hostname)) return true;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;

  // Allow literal IPs to proceed to IP-range validation below; reject single-label internal names
  if (net.isIP(hostname) === 0 && !hostname.includes('.')) {
    return true;
  }

  return false;
}

async function defaultResolveHost(hostname) {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

/**
 * Validates that a URL is strictly public HTTP/HTTPS and resolves DNS to safe public IPs.
 * Returns a validated target object with a pinned IP address to prevent DNS rebinding.
 */
export async function validateAuditUrl(rawUrl, options = {}) {
  const resolveHost = options.resolveHost || defaultResolveHost;

  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new UnsafeUrlError('Please provide a website URL.', 'INVALID_URL');
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    throw new UnsafeUrlError('URL is too long (maximum 2048 characters).', 'INVALID_URL');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeUrlError(
      'Invalid URL format. Please include http:// or https:// (for example: https://example.com).',
      'INVALID_URL',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeUrlError('Only HTTP and HTTPS URLs are allowed.', 'INVALID_PROTOCOL');
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeUrlError('URLs with embedded credentials are not allowed.', 'UNSAFE_URL');
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (isBlockedHostname(hostname)) {
    throw new UnsafeUrlError(
      `Blocked destination "${hostname}". Localhost, internal, and single-label hostnames are not permitted.`,
      'BLOCKED_HOST',
    );
  }

  // Case 1: Hostname is a literal IP address
  const ipVersion = net.isIP(hostname);
  if (ipVersion !== 0) {
    if (isBlockedIp(hostname)) {
      throw new UnsafeUrlError(
        `Blocked IP address "${hostname}". Private, loopback, and link-local addresses are not permitted.`,
        'BLOCKED_IP',
      );
    }
    return {
      url: parsed,
      hostname,
      pinnedAddress: hostname,
      pinnedFamily: ipVersion,
    };
  }

  // Case 2: Resolve DNS and verify EVERY returned address is public
  let addresses;
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new UnsafeUrlError(
      `Could not resolve domain "${hostname}". Please verify the website URL exists.`,
      'DNS_ERROR',
    );
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new UnsafeUrlError(`Domain "${hostname}" did not resolve to any IP address.`, 'DNS_ERROR');
  }

  for (const record of addresses) {
    if (!record?.address || isBlockedIp(record.address)) {
      throw new UnsafeUrlError(
        `Blocked destination: "${hostname}" resolves to a private, loopback, or unsafe IP address.`,
        'BLOCKED_RESOLVED_IP',
      );
    }
  }

  const primary = addresses[0];
  return {
    url: parsed,
    hostname,
    pinnedAddress: primary.address,
    pinnedFamily: primary.family || net.isIP(primary.address),
  };
}
