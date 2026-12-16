// Imported first by edge.ts, before any module reads these at load time.
//
// Supabase Edge Functions refuse writes to the environment: setting
// process.env.X throws "NotSupported", and the function dies at start-up.
// So process.env is swapped for a plain copy here. Our defaults and any
// library that writes process.env (the `debug` package does) then change
// only that copy. The workflow also sets the four fixed ones as function settings.
const defaults: Record<string, string> = {
  // Supabase Edge Functions have no Redis, so queues and the cache run without it.
  DISABLE_REDIS: 'true',
  NODE_ENV: 'production',
  // Files go to Supabase Storage, through the service key the function already has.
  STORAGE_PROVIDER: 'supabase',
  // Only /tmp is writable on an Edge Function; PDFs are built there, then stored.
  WORK_DIR: '/tmp',
};

// The server's public address, used for links and og:image. On Supabase it is
// the function's own URL unless PUBLIC_API_URL is set.
if (process.env.SUPABASE_URL) {
  defaults.PUBLIC_API_URL = `${process.env.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/api`;
}

const env: Record<string, string | undefined> = { ...process.env };
for (const [key, value] of Object.entries(defaults)) {
  if (env[key] === undefined || env[key] === '') env[key] = value;
}

try {
  Object.defineProperty(process, 'env', {
    value: env,
    writable: true,
    configurable: true,
    enumerable: true,
  });
} catch {
  // If process.env can't be replaced, fall back to setting each default,
  // and never let a refused write stop the function from starting.
  for (const [key, value] of Object.entries(defaults)) {
    try {
      if (!process.env[key]) process.env[key] = value;
    } catch {
      /* the settings in the deploy workflow still provide it */
    }
  }
}
