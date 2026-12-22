import { getConfig } from './config/env.js';
import { createDatabase } from './db/database.js';
import { createApp } from './app.js';

const config = getConfig();
const db = createDatabase(config.databasePath);
const app = createApp({ db, config });

const server = app.listen(config.port, () => {
  console.log(`WebsiteAuditApp backend running at http://localhost:${config.port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log(`WhatsApp mode: ${config.whatsapp.mode}`);
  console.log(`SkipCash mode: ${config.skipcash.mode}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
