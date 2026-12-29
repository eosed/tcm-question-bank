import path from 'node:path';
import { initDatabase } from './db/database.js';
import { createApp } from './app.js';
import { getAppSettings, getLanUrls } from './routes/systemRoutes.js';

const dataDir = process.env.QB_DATA_DIR || path.resolve(process.cwd(), 'data');
const ctx = initDatabase(dataDir);
const settings = getAppSettings(ctx);
const port = Number(process.env.PORT) || settings.lanPort || 18080;

const distDir = path.resolve(process.cwd(), 'dist');
const app = createApp(ctx, {
  staticDir: distDir,
  getActivePort: () => port,
});

app.listen(port, '0.0.0.0', () => {
  console.log(`[QuestionBank Server] Listening on port ${port}`);
  for (const url of getLanUrls(port)) {
    console.log(`  LAN URL: ${url}`);
  }
});
