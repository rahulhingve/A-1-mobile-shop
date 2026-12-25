import type { ExecutionContext } from 'hono';
import { loadEnv } from './env.js';
import { createWorkerDatabase } from './db/workerClient.js';
import { createMediaStorage } from './services/media.js';
import { HybridRealtimePublisher } from './services/realtime.js';
import { createApp } from './app.js';

interface WorkerBindings extends Record<string, unknown> {
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
}

// Reuse Hono app, Turso HTTP client, rate limiter & short-TTL session cache within warm Worker isolates.
// Schema DDL is NEVER executed on Worker requests (run `npm run db:migrate` on deploy instead).
let cachedApp: ReturnType<typeof createApp> | null = null;
let cachedEnvKey = '';

function getOrCreateWorkerApp(rawEnv: WorkerBindings): ReturnType<typeof createApp> {
  const stringEnv: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(rawEnv)) {
    if (typeof v === 'string') stringEnv[k] = v;
  }

  const envKey = `${stringEnv.TURSO_DATABASE_URL ?? ''}|${stringEnv.CORS_ORIGIN ?? ''}|${stringEnv.NODE_ENV ?? ''}`;
  if (cachedApp && cachedEnvKey === envKey) {
    return cachedApp;
  }

  const env = loadEnv({ ...stringEnv, NODE_ENV: stringEnv.NODE_ENV || 'production' });
  const { client, db } = createWorkerDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
  const media = createMediaStorage(env);
  const realtime = new HybridRealtimePublisher(env);
  cachedApp = createApp({ env, db, client, media, realtime });
  cachedEnvKey = envKey;
  return cachedApp;
}

export default {
  async fetch(request: Request, rawEnv: WorkerBindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && rawEnv.ASSETS) {
      return rawEnv.ASSETS.fetch(request);
    }

    const app = getOrCreateWorkerApp(rawEnv);
    return app.fetch(request, rawEnv, ctx);
  },
};
