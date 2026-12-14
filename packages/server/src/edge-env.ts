// Imported first by edge.ts, before any module reads these at load time.
// Supabase Edge Functions have no Redis, so queues and the cache run without it.
process.env.DISABLE_REDIS ??= 'true';
process.env.NODE_ENV ??= 'production';
// Files go to Supabase Storage, through the service key the function already has.
process.env.STORAGE_PROVIDER ??= 'supabase';
// Only /tmp is writable on an Edge Function; PDFs are built there, then stored.
process.env.WORK_DIR ??= '/tmp';
