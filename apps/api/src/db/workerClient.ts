import { createClient } from '@libsql/client/web';
import { drizzle } from 'drizzle-orm/libsql';
import * as schema from './schema.js';
import type { DatabaseBundle } from './client.js';

/**
 * Edge/Cloudflare Workers compatible Turso HTTP client (zero native SQLite binaries).
 */
export function createWorkerDatabase(url: string, authToken?: string): DatabaseBundle {
  const client = createClient({
    url,
    authToken: authToken || undefined,
  });
  const db = drizzle(client, { schema });
  return { client, db };
}
