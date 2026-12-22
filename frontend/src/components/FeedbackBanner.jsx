import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

const ICON_MAP = {
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
  info: Info,
};

export default function FeedbackBanner({ variant = 'info', children, style }) {
  const Icon = ICON_MAP[variant] || Info;
  return (
    <div className={`banner banner-${variant}`} role={variant === 'danger' ? 'alert' : 'status'} style={style}>
      <Icon size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}
