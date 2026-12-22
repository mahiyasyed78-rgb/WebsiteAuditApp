import React from 'react';
import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import NewAuditPage from './pages/NewAuditPage.jsx';
import AuditResultsPage from './pages/AuditResultsPage.jsx';
import AuditHistoryPage from './pages/AuditHistoryPage.jsx';
import LeadFollowupPage from './pages/LeadFollowupPage.jsx';
import PaymentsPage from './pages/PaymentsPage.jsx';
import OutreachDraftsPage from './pages/OutreachDraftsPage.jsx';

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/audit/new" element={<NewAuditPage />} />
        <Route path="/audits/:id" element={<AuditResultsPage />} />
        <Route path="/history" element={<AuditHistoryPage />} />
        <Route path="/leads" element={<LeadFollowupPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/outreach" element={<OutreachDraftsPage />} />
        <Route path="*" element={<DashboardPage />} />
      </Routes>
    </Layout>
  );
}
