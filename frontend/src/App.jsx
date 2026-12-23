import React from 'react';
import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import NewAuditPage from './pages/NewAuditPage.jsx';
import AuditResultsPage from './pages/AuditResultsPage.jsx';
import AuditHistoryPage from './pages/AuditHistoryPage.jsx';
import PaymentsPage from './pages/PaymentsPage.jsx';
import PaymentStatusPage from './pages/PaymentStatusPage.jsx';
import OutreachDraftsPage from './pages/OutreachDraftsPage.jsx';
import NotificationSettingsPage from './pages/NotificationSettingsPage.jsx';
import EmailHistoryPage from './pages/EmailHistoryPage.jsx';

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/audit/new" element={<NewAuditPage />} />
        <Route path="/audits/:id" element={<AuditResultsPage />} />
        <Route path="/history" element={<AuditHistoryPage />} />
        <Route path="/emails" element={<EmailHistoryPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/payments/status" element={<PaymentStatusPage />} />
        <Route path="/payments/status/:id" element={<PaymentStatusPage />} />
        <Route path="/payments/success" element={<PaymentStatusPage />} />
        <Route path="/payments/failed" element={<PaymentStatusPage />} />
        <Route path="/payments/pending" element={<PaymentStatusPage />} />
        <Route path="/payments/cancelled" element={<PaymentStatusPage />} />
        <Route path="/notifications" element={<NotificationSettingsPage />} />
        <Route path="/outreach" element={<OutreachDraftsPage />} />
        <Route path="*" element={<DashboardPage />} />
      </Routes>
    </Layout>
  );
}
