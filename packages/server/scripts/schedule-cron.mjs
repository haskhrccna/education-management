#!/usr/bin/env node
/**
 * Schedule the API's recurring jobs with Supabase Cron (pg_cron + pg_net).
 * Each job POSTs to /api/v1/cron/<job> on the "api" Edge Function, with the
 * CRON_SECRET kept in Supabase Vault rather than in the job text.
 *
 * Env: DIRECT_URL (session connection), SUPABASE_PROJECT_REF, CRON_SECRET.
 * Run by .github/workflows/supabase.yml on every deploy; safe to run again,
 * since jobs are replaced by name. Times are UTC, like the old schedules.
 */
import pg from 'pg';

const { DIRECT_URL, SUPABASE_PROJECT_REF, CRON_SECRET } = process.env;
if (!DIRECT_URL || !SUPABASE_PROJECT_REF || !CRON_SECRET) {
  console.error('Set DIRECT_URL, SUPABASE_PROJECT_REF and CRON_SECRET.');
  process.exit(1);
}

const JOBS = [
  { name: 'edu-weekly-digest', schedule: '0 8 * * 0', path: 'weekly-digest' },
  { name: 'edu-streak-nudge', schedule: '0 20 * * *', path: 'streak-nudge' },
  { name: 'edu-recurring-slots-extend', schedule: '0 6 * * 1', path: 'recurring-slots-extend' },
];
const SECRET_NAME = 'edu_cron_secret';
const base = `https://${SUPABASE_PROJECT_REF}.supabase.co/functions/v1/api/v1/cron`;

// node-postgres does not know Prisma's ?schema= / ?pgbouncer= options.
const url = new URL(DIRECT_URL);
url.searchParams.delete('schema');
url.searchParams.delete('pgbouncer');
const client = new pg.Client({
  connectionString: url.toString(),
  ...(url.searchParams.has('sslmode') ? {} : { ssl: { rejectUnauthorized: false } }),
});

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

await client.connect();
try {
  await client.query('create extension if not exists pg_cron');
  await client.query('create extension if not exists pg_net');

  const found = await client.query('select id from vault.secrets where name = $1', [SECRET_NAME]);
  if (found.rows[0]) {
    await client.query('select vault.update_secret($1, $2)', [found.rows[0].id, CRON_SECRET]);
  } else {
    await client.query('select vault.create_secret($1, $2)', [CRON_SECRET, SECRET_NAME]);
  }

  for (const job of JOBS) {
    const command = `select net.http_post(
      url := ${quote(`${base}/${job.path}`)},
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = ${quote(SECRET_NAME)})
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    )`;
    await client.query('select cron.schedule($1, $2, $3)', [job.name, job.schedule, command]);
    console.log(`Scheduled ${job.name} (${job.schedule} UTC)`);
  }
} finally {
  await client.end();
}
