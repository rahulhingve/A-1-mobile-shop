import 'dotenv/config';
import { loadEnv } from '../env.js';
import { createDatabase, initDatabase } from './client.js';

async function main() {
  const env = loadEnv(process.env);
  const { client } = createDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN);
  process.stdout.write('Running database schema migration...\n');
  await initDatabase(client);
  process.stdout.write('Database schema migration completed successfully.\n');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
