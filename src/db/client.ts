import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { env } from '../lib/env.js';
import * as schema from './schema.js';

// The same libSQL client serves both worlds:
//   - local dev:   url = "file:dev.db"      (no auth token)
//   - production:  url = "libsql://...turso.io" + DATABASE_AUTH_TOKEN
const client = createClient({
  url: env.DATABASE_URL,
  authToken: env.DATABASE_AUTH_TOKEN,
});

export const db = drizzle(client, { schema });
export { schema };
