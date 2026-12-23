import express from 'express';
import { asyncHandler } from '../middleware/errorHandler.js';

export function createDashboardRouter({ db, config }) {
  const router = express.Router();

  // GET /api/dashboard - Aggregated counters & recent activity across audits and payments
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const totalAudits = db.prepare('SELECT COUNT(*) AS count FROM audits').get().count;
      const successfulAudits = db
        .prepare("SELECT COUNT(*) AS count FROM audits WHERE audit_status = 'success'")
        .get().count;
      const totalLeads = db.prepare('SELECT COUNT(*) AS count FROM leads').get().count;
      const totalEmails = db.prepare('SELECT COUNT(*) AS count FROM email_history').get().count;
      const sentEmails = db
        .prepare("SELECT COUNT(*) AS count FROM email_history WHERE status = 'sent'")
        .get().count;
      const failedEmails = db
        .prepare("SELECT COUNT(*) AS count FROM email_history WHERE status = 'failed'")
        .get().count;
      const pendingEmails = db
        .prepare("SELECT COUNT(*) AS count FROM email_history WHERE status = 'pending'")
        .get().count;
      const totalPayments = db.prepare('SELECT COUNT(*) AS count FROM payments').get().count;
      const pendingPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'pending'")
        .get().count;
      const paidPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'paid'")
        .get().count;
      const cancelledPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'cancelled'")
        .get().count;
      const failedPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'failed'")
        .get().count;
      const refundedPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'refunded'")
        .get().count;

      const recentAudits = db
        .prepare(`
          SELECT id, original_url AS title, audit_status AS status, http_status AS detail, created_at
          FROM audits
          ORDER BY datetime(created_at) DESC, id DESC
          LIMIT 8
        `)
        .all()
        .map((row) => ({ ...row, type: 'audit' }));

      const recentEmails = db
        .prepare(`
          SELECT id, subject AS title, status, recipient AS detail, created_at
          FROM email_history
          ORDER BY datetime(created_at) DESC, id DESC
          LIMIT 8
        `)
        .all()
        .map((row) => ({ ...row, type: 'email' }));

      const recentPayments = db
        .prepare(`
          SELECT id, transaction_id AS title, status, (currency || ' ' || amount) AS detail, mode, created_at
          FROM payments
          ORDER BY datetime(created_at) DESC, id DESC
          LIMIT 8
        `)
        .all()
        .map((row) => ({ ...row, type: 'payment' }));

      const activity = [...recentAudits, ...recentEmails, ...recentPayments]
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(0, 15);

      return res.json({
        stats: {
          totalAudits,
          successfulAudits,
          totalLeads,
          totalEmails,
          sentEmails,
          failedEmails,
          pendingEmails,
          totalPayments,
          pendingPayments,
          paidPayments,
          cancelledPayments,
          failedPayments,
          refundedPayments,
        },
        integrations: {
          emailConfigured: Boolean(config.email?.isConfigured),
          skipcashMode: config.skipcash.mode,
          skipcashEnvironment: config.skipcash.environment || config.skipcash.mode,
          skipcashConfigured: Boolean(config.skipcash.hasCredentials),
          extendedAuditPrice: config.skipcash.extendedAuditPrice,
          currency: config.skipcash.currency,
        },
        activity,
      });
    }),
  );

  return router;
}
