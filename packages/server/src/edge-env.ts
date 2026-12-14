// Imported first by edge.ts, before any module reads these at load time.
// Supabase Edge Functions have no Redis, so queues and the cache run without it.
process.env.DISABLE_REDIS ??= 'true';
process.env.NODE_ENV ??= 'production';
