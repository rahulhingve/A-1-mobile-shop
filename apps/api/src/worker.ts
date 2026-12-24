import { loadEnv } from './env.js';
import { initDatabase } from './db/client.js';
import { createWorkerDatabase } from './db/workerClient.js';
import { createMediaStorage } from './services/media.js';
import { HybridRealtimePublisher } from './services/realtime.js';
import { createApp } from './app.js';

let initialized = false;

interface WorkerBindings extends Record<string, unknown> {
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
}

export default {
  async fetch(request: Request, rawEnv: WorkerBindings): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && rawEnv.ASSETS) {
      return rawEnv.ASSETS.fetch(request);
    }

    const stringEnv: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(rawEnv)) {
      if (typeof v === 'string') stringEnv[k] = v;
    }

    const env = loadEnv({ ...stringEnv, NODE_ENV: stringEnv.NODE_ENV || 'production' });
    const { client, db } = createWorkerDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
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
