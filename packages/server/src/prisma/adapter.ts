import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Build the Postgres driver adapter Prisma needs with engineType = "client".
 *
 * DATABASE_URL keeps Prisma's own URL options (`schema=app`, `pgbouncer=true`,
 * `connection_limit`, ...). The `pg` driver doesn't understand them, so they
 * are stripped here and `schema` is handed to the adapter instead.
 */
export function createPgAdapter(databaseUrl = process.env.DATABASE_URL): PrismaPg {
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const url = new URL(databaseUrl);
  const schema = url.searchParams.get('schema') || undefined;
  for (const key of ['schema', 'pgbouncer', 'connection_limit', 'pool_timeout', 'statement_cache_size']) {
    url.searchParams.delete(key);
  }
  return new PrismaPg({ connectionString: url.toString() }, schema ? { schema } : undefined);
}
