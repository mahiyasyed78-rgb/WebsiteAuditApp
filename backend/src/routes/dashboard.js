import express from 'express';
import { asyncHandler } from '../middleware/errorHandler.js';

export function createDashboardRouter({ db, config }) {
  const router = express.Router();

  // GET /api/dashboard - Aggregated counters & recent activity across audits, messages, payments
  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const totalAudits = db.prepare('SELECT COUNT(*) AS count FROM audits').get().count;
      const successfulAudits = db
        .prepare("SELECT COUNT(*) AS count FROM audits WHERE audit_status = 'success'")
        .get().count;
      const totalLeads = db.prepare('SELECT COUNT(*) AS count FROM leads').get().count;

      const totalMessages = db.prepare('SELECT COUNT(*) AS count FROM message_attempts').get().count;
      const successfulMessages = db
        .prepare("SELECT COUNT(*) AS count FROM message_attempts WHERE status IN ('accepted', 'mock_sent')")
        .get().count;
      const failedMessages = db
        .prepare("SELECT COUNT(*) AS count FROM message_attempts WHERE status = 'failed'")
        .get().count;

      const totalPayments = db.prepare('SELECT COUNT(*) AS count FROM payments').get().count;
      const pendingPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'pending'")
        .get().count;
      const paidPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'paid'")
        .get().count;
      const failedPayments = db
        .prepare("SELECT COUNT(*) AS count FROM payments WHERE status = 'failed'")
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

      const recentMessages = db
        .prepare(`
          SELECT m.id, l.name AS title, m.status, m.mode AS detail, m.created_at
          FROM message_attempts m
          JOIN leads l ON l.id = m.lead_id
          ORDER BY datetime(m.created_at) DESC, m.id DESC
          LIMIT 8
        `)
        .all()
        .map((row) => ({ ...row, type: 'whatsapp' }));

      const recentPayments = db
        .prepare(`
          SELECT id, transaction_id AS title, status, (currency || ' ' || amount) AS detail, mode, created_at
          FROM payments
          ORDER BY datetime(created_at) DESC, id DESC
          LIMIT 8
        `)
        .all()
        .map((row) => ({ ...row, type: 'payment' }));

      const activity = [...recentAudits, ...recentMessages, ...recentPayments]
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(0, 15);

      return res.json({
        stats: {
          totalAudits,
          successfulAudits,
          totalLeads,
          totalMessages,
          successfulMessages,
          failedMessages,
          totalPayments,
          pendingPayments,
          paidPayments,
          failedPayments,
        },
        integrations: {
          whatsappMode: config.whatsapp.mode,
          skipcashMode: config.skipcash.mode,
          extendedAuditPrice: config.skipcash.extendedAuditPrice,
          currency: config.skipcash.currency,
        },
        activity,
      });
    }),
  );

  return router;
}
