import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  SearchCheck,
  History,
  CreditCard,
  FileText,
  Menu,
  X,
  Globe,
  ClipboardList,
  Bell,
  Mail,
} from 'lucide-react';
import { api } from '../api/client.js';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/audit/new', label: 'New Website Audit', icon: SearchCheck },
  { to: '/audits/latest', label: 'Audit Results', icon: ClipboardList },
  { to: '/history', label: 'Audit History', icon: History },
  { to: '/emails', label: 'Email History', icon: Mail },
  { to: '/payments', label: 'Payments', icon: CreditCard },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { to: '/outreach', label: 'Outreach Drafts', icon: FileText },
];

export default function Layout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modes, setModes] = useState({
    skipcashMode: 'sandbox',
    skipcashConfigured: null,
    skipcashBackendAvailable: true,
    skipcashConfigurationErrors: [],
  });
  const location = useLocation();

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    let inFlight = false;

    async function refreshSkipCashStatus() {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await api.getHealth();
        if (active) {
          setModes({
            skipcashMode: res.skipcashEnvironment || res.skipcashMode || 'sandbox',
            skipcashConfigured: Boolean(res.skipcashConfigured),
            skipcashBackendAvailable: true,
            skipcashConfigurationErrors: Array.isArray(res.skipcashConfigurationErrors)
              ? res.skipcashConfigurationErrors
              : [],
          });
        }
      } catch {
        if (active) {
          setModes((current) => ({
            ...current,
            skipcashConfigured: null,
            skipcashBackendAvailable: false,
            skipcashConfigurationErrors: [],
          }));
        }
      } finally {
        inFlight = false;
      }
    }

    const refreshOnFocus = () => {
      void refreshSkipCashStatus();
    };
    const refreshOnVisibility = () => {
      if (document.visibilityState === 'visible') refreshOnFocus();
    };
    void refreshSkipCashStatus();
    const intervalId = window.setInterval(refreshOnFocus, 30_000);
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnVisibility);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnVisibility);
    };
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <div
        className={`mobile-overlay ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Main navigation">
        <div className="sidebar-brand">
          <div className="brand-icon" aria-hidden="true">
            <Globe size={20} />
          </div>
          <div>
            <div className="brand-title">WebsiteAuditApp</div>
            <div className="brand-subtitle">Website Audit &amp; Reports</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-footer-row">
            <span>SkipCash</span>
            <span
              className={`mode-chip ${modes.skipcashConfigured ? 'live' : 'mock'}`}
              title={modes.skipcashConfigurationErrors.join(' ')}
            >
              {!modes.skipcashBackendAvailable
                ? 'Backend Unavailable'
                : modes.skipcashConfigured === null
                  ? 'Checking...'
                  : !modes.skipcashConfigured
                    ? 'Not Configured'
                    : modes.skipcashMode === 'production'
                      ? 'Production'
                      : 'Sandbox'}
            </span>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="brand-icon" style={{ width: 30, height: 30 }} aria-hidden="true">
              <Globe size={16} />
            </div>
            <strong style={{ fontSize: '0.98rem' }}>WebsiteAuditApp</strong>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setSidebarOpen((open) => !open)}
          >
            {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
