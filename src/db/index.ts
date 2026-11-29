import fs from 'fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function resolveSqlHost(): string | undefined {
  const configured = process.env.SQL_HOST;
  if (configured) {
    if (!configured.startsWith('/app/cloudsql/') || fs.existsSync(configured)) {
      return configured;
    }
  }
  try {
    if (fs.existsSync('/app/cloudsql')) {
      const entries = fs.readdirSync('/app/cloudsql');
      if (entries.length === 1) {
        return `/app/cloudsql/${entries[0]}`;
      }
    }
  } catch {
    // ignore socket discovery failures
  }
  return configured;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: resolveSqlHost(),
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 4000,
    });

    global._postgresPool.on('error', () => {
      // Handled per-query via fallback store in workspaceStore.ts
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });
