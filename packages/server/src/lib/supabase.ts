/**
 * Supabase project settings, read from the environment.
 *
 * Supabase Edge Functions set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY /
 * SUPABASE_SECRET_KEYS and SUPABASE_ANON_KEY / SUPABASE_PUBLISHABLE_KEYS on
 * their own. Anywhere else (local dev, tests) these are unset unless the
 * developer sets them, and every Supabase feature stays off.
 */

function keyFromJsonList(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed.default ?? Object.values(parsed)[0];
  } catch {
    return undefined;
  }
}

export const supabaseUrl = (): string | undefined => process.env.SUPABASE_URL?.replace(/\/+$/, '') || undefined;

/** The server-only key (service role / secret). Never sent to a client. */
export const supabaseServerKey = (): string | undefined =>
  process.env.SUPABASE_SERVICE_ROLE_KEY || keyFromJsonList(process.env.SUPABASE_SECRET_KEYS);

/** The public key (anon / publishable) that a browser may hold. */
export const supabaseClientKey = (): string | undefined =>
  process.env.SUPABASE_ANON_KEY || keyFromJsonList(process.env.SUPABASE_PUBLISHABLE_KEYS);

/**
 * Headers for a server-to-Supabase call. A legacy key is a JWT and also goes
 * in Authorization; a new-style secret key (sb_secret_…) goes in apikey only,
 * and the API gateway turns it into the service role.
 */
export const supabaseServerHeaders = (key: string): Record<string, string> =>
  key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
