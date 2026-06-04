import { migrate } from 'drizzle-orm/libsql/migrator';
import { db } from './client.js';

// Applies the SQL files in ./drizzle to the configured database.
await migrate(db, { migrationsFolder: './drizzle' });
console.log('Migrations applied.');
process.exit(0);
