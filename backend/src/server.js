import { envLoadDiagnostics, getConfig } from './config/env.js';
import { createDatabase } from './db/database.js';
import { createApp } from './app.js';
import { getSkipCashConfigurationIssues } from './services/skipcashService.js';

const config = getConfig();
const skipcashIssues = getSkipCashConfigurationIssues(config.skipcash);
console.info(
  JSON.stringify({
    scope: 'skipcash',
    event: 'configuration_diagnostics',
    backendEnvPath: envLoadDiagnostics.backendEnvPath,
    backendEnvLoaded: envLoadDiagnostics.backendEnvLoaded,
    rootEnvLoaded: envLoadDiagnostics.rootEnvLoaded,
    variableSources: envLoadDiagnostics.variableSources,
    overriddenProcessVariables: envLoadDiagnostics.overriddenProcessVariables,
    variablesPresent: {
      SKIPCASH_KEY_ID: Boolean(config.skipcash.keyId),
      SKIPCASH_SECRET_KEY: Boolean(config.skipcash.secretKey),
      SKIPCASH_CLIENT_ID: Boolean(config.skipcash.clientId),
      SKIPCASH_WEBHOOK_KEY: Boolean(config.skipcash.webhookKey),
    },
    environment: config.skipcash.environment,
    validationPassed: skipcashIssues.length === 0,
    validationErrors: skipcashIssues.map((issue) => issue.code),
  }),
);
if (skipcashIssues.length > 0) {
  console.warn('[SkipCash] Payment integration is not ready:');
  for (const issue of skipcashIssues) {
    console.warn(`[SkipCash] ${issue.message}`);
  }
}
const db = createDatabase(config.databasePath);
const app = createApp({ db, config });

const server = app.listen(config.port, () => {
  console.log(`WebsiteAuditApp backend running at http://localhost:${config.port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log(`SkipCash mode: ${config.skipcash.mode}`);
  console.log(`Email SMTP configured: ${config.email.isConfigured}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
