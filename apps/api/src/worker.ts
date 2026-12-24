import { loadEnv } from './env.js';
import { createDatabase, initDatabase } from './db/client.js';
import { createMediaStorage } from './services/media.js';
import { HybridRealtimePublisher } from './services/realtime.js';
import { createApp } from './app.js';

let initialized = false;

export default {
  async fetch(request: Request, rawEnv: Record<string, string | undefined>): Promise<Response> {
    const env = loadEnv({ ...rawEnv, NODE_ENV: rawEnv.NODE_ENV || 'production' });
    const { client, db } = createDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
    if (!initialized) {
      await initDatabase(client);
      initialized = true;
    }
    const media = createMediaStorage(env);
    const realtime = new HybridRealtimePublisher(env);
    const app = createApp({ env, db, client, media, realtime });
    return app.fetch(request);
  },
};
