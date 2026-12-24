import React from 'react';

const STATUS_MAP = {
  success: { label: 'Success', cls: 'badge-success' },
  paid: { label: 'Paid', cls: 'badge-success' },
  refunded: { label: 'Refunded', cls: 'badge-neutral' },
  accepted: { label: 'API Accepted', cls: 'badge-info' },
  mock_sent: { label: 'Mock Sent', cls: 'badge-warning' },
  pending: { label: 'Pending', cls: 'badge-warning' },
  cancelled: { label: 'Cancelled', cls: 'badge-neutral' },
  canceled: { label: 'Cancelled', cls: 'badge-neutral' },
  expired: { label: 'Expired', cls: 'badge-neutral' },
  failed: { label: 'Failed', cls: 'badge-danger' },
  mock: { label: 'Mock Mode', cls: 'badge-warning' },
  simulated: { label: 'Simulated', cls: 'badge-warning' },
  sandbox: { label: 'Sandbox', cls: 'badge-info' },
  production: { label: 'Production', cls: 'badge-success' },
  live: { label: 'Live API', cls: 'badge-success' },
  sent: { label: 'Sent', cls: 'badge-success' },
  skipped: { label: 'Skipped', cls: 'badge-neutral' },
  disconnected: { label: 'Not Configured', cls: 'badge-neutral' },
};

export default function StatusBadge({ status, label }) {
  const key = String(status || '').toLowerCase();
  const config = STATUS_MAP[key] || { label: status || 'Unknown', cls: 'badge-neutral' };
  return <span className={`badge ${config.cls}`}>{label || config.label}</span>;
}
