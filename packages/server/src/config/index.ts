import path from 'path';
import dotenv from 'dotenv';
dotenv.config();

const MIN_JWT_SECRET_LENGTH = 32;

const WEAK_JWT_SECRETS = new Set([
  'change-this-to-a-256-bit-secret-minimum-32-characters',
  'super-secret-jwt-key-change-in-production-minimum-32-characters-long',
  'secret',
  'changeme',
  // Test fixtures committed to this public repo. Inert by design (they only
  // ever run under NODE_ENV=test), but they are world-readable, so an
  // operator copy-pasting a test env into production must still be refused.
  'a-test-secret-key-that-is-long-enough-32',
  'integration-test-secret-0123456789abcdef0123456789abcdef',
  'test-secret-key-for-ci-only-min-32-characters',
]);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function requireJwtSecret(): string {
  const secret = requireEnv('JWT_SECRET');
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters (got ${secret.length}). ` +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`
    );
  }
  if ((process.env.NODE_ENV || 'development') === 'production' && WEAK_JWT_SECRETS.has(secret)) {
    throw new Error('JWT_SECRET matches a known placeholder value. Refusing to start in production.');
  }
  return secret;
}

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  env: process.env.NODE_ENV || 'development',
  databaseUrl: requireEnv('DATABASE_URL'),
  jwtSecret: requireJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
  refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
  emailHost: process.env.EMAIL_HOST,
  emailPort: parseInt(process.env.EMAIL_PORT || '587', 10),
  emailUser: process.env.EMAIL_USER || '',
  emailPass: process.env.EMAIL_PASS || '',
  emailFrom: process.env.EMAIL_FROM || 'noreply@quran-review.app',
  clientUrl: process.env.CLIENT_URL,
  // Firebase Cloud Messaging — all optional; if any is missing, FCM is disabled gracefully
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID || '',
  firebaseClientEmail: process.env.FIREBASE_CLIENT_EMAIL || '',
  firebasePrivateKey: process.env.FIREBASE_PRIVATE_KEY || '',
  // Optional: only needed when "enhanced push security" is on in the Expo project.
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN || '',
  // Mushaf page images (604 WebPs) served statically; populated by
  // scripts/extract_mushaf_pages.py. Env-overridable for tests/deploys.
  mushafPagesDir: process.env.MUSHAF_PAGES_DIR || path.join(__dirname, '..', '..', 'mushaf-pages'),
  allowMissingMushafPages: process.env.ALLOW_MISSING_MUSHAF_PAGES === '1',
  // Bundled font for server-side SVG->PNG rendering (share-image.service.ts).
  // The Docker base image (Alpine) ships zero fonts, and resvg silently
  // drops <text> nodes rather than throwing when no font is available — so
  // this must be a font we ship, not one we hope the host has.
  shareImageFontPath:
    process.env.SHARE_IMAGE_FONT_PATH || path.join(__dirname, '..', '..', 'assets', 'fonts', 'Cairo-Variable.ttf'),
  // Absolute base URL this API is publicly reachable at — required for
  // og:image (WhatsApp/Facebook crawlers need an absolute URL, and the
  // Host header must not be trusted to build one). Optional in dev, where
  // we fall back to localhost.
  //
  // On a Supabase Edge Function the API is reachable under
  // <SUPABASE_URL>/functions/v1 (the function "api" then serves /api/...),
  // and SUPABASE_URL is set by the platform, so a first deploy boots without
  // a manual step. An explicit PUBLIC_API_URL still wins (custom domain).
  publicApiUrl:
    process.env.PUBLIC_API_URL ||
    (process.env.SUPABASE_URL ? `${process.env.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1` : undefined),
};

// Validate CLIENT_URL in production to prevent silent CORS failures
if (config.env === 'production' && !config.clientUrl) {
  throw new Error('Missing required environment variable in production: CLIENT_URL');
}

// Validate PUBLIC_API_URL in production so og:image is never silently relative/wrong
if (config.env === 'production' && !config.publicApiUrl) {
  throw new Error('Missing required environment variable in production: PUBLIC_API_URL');
}

// SMTP in production: without EMAIL_HOST, password reset and admin-approval
// emails don't go out, which strands newly-registered students behind the
// approval gate. The owner chose to let the server start without mail for
// now, so this warns loudly at boot instead of refusing to start.
if (config.env === 'production' && !process.env.EMAIL_HOST) {
  console.warn(
    'EMAIL_HOST is not set: password reset and approval emails will not be sent until the mail settings are added.'
  );
}

// Object storage in production: with STORAGE_ENABLED=1 the media layer is the
// system of record for recordings/reports/certificates. Refuse half
// configuration and the well-known MinIO default credentials, which would
// put student recordings behind 'minioadmin'.
if (config.env === 'production' && process.env.STORAGE_ENABLED === '1' && process.env.STORAGE_PROVIDER !== 'supabase') {
  for (const name of ['STORAGE_ENDPOINT', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY']) {
    if (!process.env[name]) {
      throw new Error(`Missing required environment variable in production (STORAGE_ENABLED=1): ${name}`);
    }
  }
  if (process.env.STORAGE_ACCESS_KEY === 'minioadmin' || process.env.STORAGE_SECRET_KEY === 'minioadmin') {
    throw new Error(
      'STORAGE_ACCESS_KEY/STORAGE_SECRET_KEY still use the MinIO default (minioadmin). ' +
        'Refusing to start in production with default storage credentials.'
    );
  }
}

/**
 * The browser origin CORS should allow for a CLIENT_URL. A browser sends only
 * scheme, host and port in its Origin header, so a CLIENT_URL with a path or a
 * trailing slash (https://user.github.io/app/) would never match it and every
 * call from the website would fail as a "Network Error".
 */
export function corsOrigin(clientUrl: string | undefined): string | undefined {
  if (!clientUrl) return clientUrl;
  try {
    return new URL(clientUrl).origin;
  } catch {
    return clientUrl;
  }
}
