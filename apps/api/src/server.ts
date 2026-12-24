import path from 'node:path';
import { config } from 'dotenv';
import { serve } from '@hono/node-server';
import { loadEnv } from './env.js';
import { createDatabase, initDatabase } from './db/client.js';
import { createMediaStorage } from './services/media.js';
import { HybridRealtimePublisher } from './services/realtime.js';
import { createApp } from './app.js';

// Load root .env and optional .env.local overrides (both gitignored)
config({ path: path.resolve(process.cwd(), '../../.env') });
config({ path: path.resolve(process.cwd(), '../../.env.local'), override: true });
config({ path: path.resolve(process.cwd(), '.env') });
config({ path: path.resolve(process.cwd(), '.env.local'), override: true });

async function main() {
  const env = loadEnv(process.env);
  const { client, db } = createDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
  await initDatabase(client);

  const media = createMediaStorage(env, path.resolve(process.cwd(), '../../local-uploads'));
  const realtime = new HybridRealtimePublisher(env);
  const app = createApp({ env, db, client, media, realtime });

  serve({ fetch: app.fetch, port: env.PORT }, (info) => {
    console.warn(`Mobile Shop POS API listening on http://localhost:${info.port}`);
  });
}

main().catch((err) => {
  console.error('Fatal API startup error:', err);
  process.exit(1);
});
