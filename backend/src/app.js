import express from 'express';
import cors from 'cors';
import { createAuditsRouter } from './routes/audits.js';
import { createLeadsRouter } from './routes/leads.js';
import { createWhatsAppRouter } from './routes/whatsapp.js';
import { createPaymentsRouter } from './routes/payments.js';
import { createDashboardRouter } from './routes/dashboard.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

/**
 * Factory function creating a configured Express app instance.
 * Accepting db/config/dependencies makes automated testing clean and isolated.
 */
export function createApp({ db, config, auditDependencies, whatsappDependencies, paymentDependencies }) {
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
    res.json({
      status: 'ok',
      service: 'WebsiteAuditApp Backend',
      whatsappMode: config.whatsapp.mode,
      whatsappProvider: config.whatsapp.provider,
      skipcashMode: config.skipcash.mode,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/audits', createAuditsRouter({ db, config, auditDependencies }));
  app.use('/api/leads', createLeadsRouter({ db }));
  app.use('/api/whatsapp', createWhatsAppRouter({ db, config, whatsappDependencies }));
  app.use('/api/payments', createPaymentsRouter({ db, config, paymentDependencies }));
  app.use('/api/dashboard', createDashboardRouter({ db, config }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
