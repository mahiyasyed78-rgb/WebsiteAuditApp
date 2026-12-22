import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  SearchCheck,
  History,
  MessageSquare,
  CreditCard,
  FileText,
  Menu,
  X,
  Globe,
  ClipboardList,
} from 'lucide-react';
import { api } from '../api/client.js';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/audit/new', label: 'New Website Audit', icon: SearchCheck },
  { to: '/audits/latest', label: 'Audit Results', icon: ClipboardList },
  { to: '/history', label: 'Audit History', icon: History },
  { to: '/leads', label: 'Lead Follow-up', icon: MessageSquare },
  { to: '/payments', label: 'Payments', icon: CreditCard },
  { to: '/outreach', label: 'Outreach Drafts', icon: FileText },
];

export default function Layout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modes, setModes] = useState({ whatsappMode: 'mock', skipcashMode: 'simulated' });
  const location = useLocation();

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    api
      .getHealth()
      .then((res) => {
        if (active) {
          setModes({
            whatsappMode: res.whatsappMode || 'mock',
            skipcashMode: res.skipcashMode || 'simulated',
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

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
            <div className="brand-subtitle">Metadata &amp; Lead Follow-up</div>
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
            <span>WhatsApp</span>
            <span className={`mode-chip ${modes.whatsappMode === 'live' ? 'live' : 'mock'}`}>
              {modes.whatsappMode === 'live' ? 'Cloud API' : 'Mock Mode'}
            </span>
          </div>
          <div className="sidebar-footer-row">
            <span>SkipCash</span>
            <span className={`mode-chip ${modes.skipcashMode === 'sandbox' ? 'live' : 'mock'}`}>
              {modes.skipcashMode === 'sandbox' ? 'Sandbox' : 'Simulated'}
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
