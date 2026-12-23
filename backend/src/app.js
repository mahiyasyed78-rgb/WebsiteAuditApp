import express from 'express';
import cors from 'cors';
import { createAuditsRouter } from './routes/audits.js';
import { createLeadsRouter } from './routes/leads.js';
import { createEmailRouter } from './routes/email.js';
import { createPaymentsRouter } from './routes/payments.js';
import { createDashboardRouter } from './routes/dashboard.js';
import { createNotificationsRouter } from './routes/notificationRoutes.js';
import { getSkipCashConfigurationIssues, isConfiguredSkipCash } from './services/skipcashService.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

/**
 * Factory function creating a configured Express app instance.
 * Accepting db/config/dependencies makes automated testing clean and isolated.
 */
export function createApp({
  db,
  config,
  auditDependencies,
  paymentDependencies,
  notificationDependencies,
}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    cors({
      origin: config.frontendOrigin === '*' ? true : [config.frontendOrigin, 'http://127.0.0.1:5173'],
      credentials: false,
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  // Lightweight health endpoint (no secrets exposed)
  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      service: 'WebsiteAuditApp Backend',
      skipcashMode: config.skipcash.mode,
      skipcashEnvironment: config.skipcash.environment || config.skipcash.mode,
      skipcashConfigured: isConfiguredSkipCash(config.skipcash),
      skipcashConfigurationErrors: getSkipCashConfigurationIssues(config.skipcash).map((issue) => issue.message),
      emailConfigured: Boolean(config.email?.isConfigured),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/audits', createAuditsRouter({ db, config, auditDependencies, notificationDependencies }));
  app.use('/api/leads', createLeadsRouter({ db }));
  app.use('/api/email', createEmailRouter({ db, config, notificationDependencies }));
  app.use('/api/payments', createPaymentsRouter({ db, config, paymentDependencies }));
  app.use('/api/notifications', createNotificationsRouter({ db, config, notificationDependencies }));
  app.use('/api/dashboard', createDashboardRouter({ db, config }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
