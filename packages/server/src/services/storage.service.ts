import crypto from 'crypto';
import fs from 'fs/promises';
import { Readable } from 'stream';
import path from 'path';
import * as Minio from 'minio';
import { AppError } from '../middleware/error.middleware';
import { logger } from '../lib/logger';
import { supabaseUrl, supabaseServerKey, supabaseServerHeaders } from '../lib/supabase';

/**
 * S3-compatible object storage (MinIO locally, AWS S3 / R2 / Spaces in prod).
 *
 * Env:
 *  STORAGE_ENABLED        '1' enables; anything else (or unset) = local-disk mode (legacy).
 *  STORAGE_ENDPOINT       host[:port] of the S3 endpoint (e.g. 'localhost:9000', 's3.eu-west-1.amazonaws.com').
 *  STORAGE_PORT / STORAGE_USE_SSL   port override + TLS ('true'/'1').
 *  STORAGE_ACCESS_KEY / STORAGE_SECRET_KEY    credentials.
 *  STORAGE_BUCKET         target bucket (default 'quran-review-media').
 *  STORAGE_PUBLIC_BASE_URL  optional CDN/base URL used to turn an object key
 *                           into a browser-playable URL on /files/complete when
 *                           no DB record exists. Without it the canonical
 *                           '/api/v1/files/recordings/:id' URL is used instead.
 *  STORAGE_PRESIGN_ENDPOINT_URL  optional public origin of the same store
 *                           (e.g. 'https://media.example.com'), used only to
 *                           sign upload URLs. See getPresignClient below.
 *  STORAGE_PROVIDER       'supabase' stores objects in Supabase Storage through its
 *                           REST API, using SUPABASE_URL and the service key that a
 *                           Supabase Edge Function already has. No S3 keys needed,
 *                           and STORAGE_ENABLED is implied.
 */

const BUCKET = process.env.STORAGE_BUCKET || 'quran-review-media';

// Read once at load, like every other setting here.
const SUPABASE = process.env.STORAGE_PROVIDER === 'supabase';
const ENABLED = SUPABASE ? Boolean(supabaseUrl() && supabaseServerKey()) : process.env.STORAGE_ENABLED === '1';
const useSupabase = () => SUPABASE;

let client: Minio.Client | null = null;

let presignClient: Minio.Client | null = null;

// The client is created lazily, so "enabled" must not depend on it existing:
// the presign route checks this flag BEFORE anything has built the client,
// and would otherwise answer 503 forever on a freshly booted server.
export const isStorageEnabled = (): boolean => ENABLED;

// ── Supabase Storage (REST) ──────────────────────────────────────────────

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

const sbFetch = (pathPart: string, init: RequestInit = {}) => {
  const key = supabaseServerKey()!;
  return fetch(`${supabaseUrl()}/storage/v1${pathPart}`, {
    ...init,
    headers: { ...supabaseServerHeaders(key), ...(init.headers as Record<string, string> | undefined) },
  });
};

const sbEnsureBucket = async () => {
  const res = await sbFetch('/bucket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  });
  if (res.ok) return;
  const text = await res.text().catch(() => '');
  // Already there is the usual answer after the first run.
  if (res.status === 409 || /already exists|Duplicate/i.test(text)) return;
  throw new Error(`Supabase Storage bucket check failed (${res.status}): ${text.slice(0, 200)}`);
};

const sbStat = async (storageKey: string): Promise<{ size: number | null } | null> => {
  const res = await sbFetch(`/object/${BUCKET}/${encodeKey(storageKey)}`, { method: 'HEAD' });
  if (!res.ok) return null;
  const len = res.headers.get('content-length');
  return { size: len ? Number(len) : null };
};

const getClient = (): Minio.Client => {
  if (!client) {
    const endpoint = process.env.STORAGE_ENDPOINT || 'localhost';
    const port = process.env.STORAGE_PORT
      ? parseInt(process.env.STORAGE_PORT, 10)
      : endpoint.includes(':')
        ? parseInt(endpoint.split(':').pop()!, 10)
        : process.env.STORAGE_USE_SSL === 'true' || process.env.STORAGE_USE_SSL === '1'
          ? 443
          : 9000;
    const cleanEndpoint = endpoint.split(':')[0];
    client = new Minio.Client({
      endPoint: cleanEndpoint,
      port,
      useSSL: process.env.STORAGE_USE_SSL === 'true' || process.env.STORAGE_USE_SSL === '1',
      accessKey: process.env.STORAGE_ACCESS_KEY || '',
      secretKey: process.env.STORAGE_SECRET_KEY || '',
      region: process.env.STORAGE_REGION || '',
    });
  }
  return client;
};

/**
 * Presigned URLs are used by the CLIENT — the phone PUTs the blob straight to
 * storage — so they must name a host the client can reach. When the API talks
 * to storage over a private name (STORAGE_ENDPOINT=minio:9000 inside the
 * compose network), STORAGE_PRESIGN_ENDPOINT_URL is the public origin of the
 * same store. Unset, URLs are signed for STORAGE_ENDPOINT, which is correct
 * when that endpoint is already public (AWS S3, R2, B2).
 */
const getPresignClient = (): Minio.Client => {
  const publicUrl = process.env.STORAGE_PRESIGN_ENDPOINT_URL;
  if (!publicUrl) return getClient();
  if (!presignClient) {
    const url = new URL(publicUrl);
    const useSSL = url.protocol === 'https:';
    presignClient = new Minio.Client({
      endPoint: url.hostname,
      port: url.port ? parseInt(url.port, 10) : useSSL ? 443 : 80,
      useSSL,
      accessKey: process.env.STORAGE_ACCESS_KEY || '',
      secretKey: process.env.STORAGE_SECRET_KEY || '',
      // A fixed region keeps signing offline. Without one the SDK asks the
      // endpoint for the bucket's region first, and the API container cannot
      // be assumed to reach its own public hostname.
      region: process.env.STORAGE_REGION || 'us-east-1',
    });
  }
  return presignClient;
};

const ALLOWED_MIME_PREFIXES = ['audio/', 'video/', 'image/'];

export const sanitizeObjectKey = (prefix: string, fileName: string): string => {
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${prefix.replace(/^\/+|\/+$/g, '')}/${crypto.randomUUID()}-${safeName}`;
};

/** Ensure the bucket exists (best-effort; called lazily, not at startup). */
let bucketChecked = false;
const ensureBucket = async () => {
  if (bucketChecked) return;
  try {
    if (useSupabase()) {
      await sbEnsureBucket();
    } else {
      const c = getClient();
      const exists = await c.bucketExists(BUCKET);
      if (!exists) await c.makeBucket(BUCKET);
    }
    bucketChecked = true;
  } catch (err) {
    logger.warn({ err, bucket: BUCKET }, 'storage: bucket existence check failed');
    // Leave bucketChecked false — the presigned PUT will surface the error.
  }
};

export interface PresignResult {
  storageKey: string;
  uploadUrl: string;
  headers: Record<string, string> | undefined;
  expiresInSeconds: number;
}

export const presignUpload = async (
  prefix: string,
  fileName: string,
  contentType: string,
  fileSizeBytes?: number
): Promise<PresignResult> => {
  if (!isStorageEnabled()) throw new AppError(503, 'Object storage is not enabled');

  const MAX_PRESIGN_BYTES = 500 * 1024 * 1024;
  if (fileSizeBytes != null && fileSizeBytes > MAX_PRESIGN_BYTES) {
    throw new AppError(413, 'File too large — maximum 500 MB');
  }

  if (
    contentType &&
    !ALLOWED_MIME_PREFIXES.some((p) => contentType.startsWith(p)) &&
    !['application/pdf'].includes(contentType)
  ) {
    throw new AppError(400, `Unsupported content type: ${contentType}`);
  }

  await ensureBucket();
  const storageKey = sanitizeObjectKey(prefix, fileName);

  if (useSupabase()) {
    // A signed upload URL takes a plain PUT of the file, with no other key.
    const res = await sbFetch(`/object/upload/sign/${BUCKET}/${encodeKey(storageKey)}`, { method: 'POST' });
    if (!res.ok) {
      logger.warn({ status: res.status }, 'storage: Supabase signed upload URL refused');
      throw new AppError(502, 'Could not prepare the upload');
    }
    const { url } = (await res.json()) as { url: string };
    // Supabase signed upload URLs last two hours.
    return {
      storageKey,
      uploadUrl: `${supabaseUrl()}/storage/v1${url}`,
      headers: undefined,
      expiresInSeconds: 2 * 60 * 60,
    };
  }

  const expiry = 15 * 60;
  const uploadUrl = await getPresignClient().presignedPutObject(BUCKET, storageKey, expiry);

  return { storageKey, uploadUrl, headers: undefined, expiresInSeconds: expiry };
};

export interface CompleteResult {
  url: string;
  fileSizeBytes: number | null;
}

/** Verify the object landed in the bucket and resolve its final URL. */
export const completeUpload = async (storageKey: string): Promise<CompleteResult> => {
  if (!isStorageEnabled()) throw new AppError(503, 'Object storage is not enabled');

  const stat = useSupabase()
    ? await sbStat(storageKey).then((found) => {
        if (!found) throw new AppError(404, 'Uploaded object not found — did the presigned PUT succeed?');
        return found;
      })
    : await getClient()
        .statObject(BUCKET, storageKey)
        .catch(() => {
          throw new AppError(404, 'Uploaded object not found — did the presigned PUT succeed?');
        });

  const base = process.env.STORAGE_PUBLIC_BASE_URL?.replace(/\/+$/, '');
  const url = base ? `${base}/${BUCKET}/${storageKey}` : storageKey;
  return { url, fileSizeBytes: stat.size ?? null };
};

/**
 * Upload a file that the server generated locally (report / certificate PDFs).
 * Used to make generated documents survive a redeploy on an ephemeral host,
 * where the local-disk adapter loses them.
 */
export const putFile = async (localPath: string, storageKey: string, contentType: string): Promise<void> => {
  if (!isStorageEnabled()) throw new AppError(503, 'Object storage is not enabled');
  await ensureBucket();
  if (useSupabase()) {
    const body = await fs.readFile(localPath);
    const res = await sbFetch(`/object/${BUCKET}/${encodeKey(storageKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType, 'x-upsert': 'true' },
      body,
    });
    if (!res.ok) throw new Error(`Supabase Storage upload failed (${res.status})`);
    return;
  }
  await getClient().fPutObject(BUCKET, storageKey, localPath, { 'Content-Type': contentType });
};

/** Delete an object; best-effort (used by the recordings cleanup path later). */
export const removeObject = async (storageKey: string): Promise<void> => {
  if (!isStorageEnabled()) return;
  try {
    if (useSupabase()) {
      const res = await sbFetch(`/object/${BUCKET}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [storageKey] }),
      });
      if (!res.ok) logger.warn({ status: res.status, storageKey }, 'storage: Supabase delete refused');
      return;
    }
    await getClient().removeObject(BUCKET, storageKey);
  } catch (err) {
    logger.warn({ err, storageKey }, 'storage: removeObject failed');
  }
};

/** Pipe an object to an HTTP response (recording download path). The caller
 *  sets Content-Disposition; status defaults to 200. */
export const streamObject = async (storageKey: string, res: import('express').Response): Promise<void> => {
  if (!isStorageEnabled()) throw new AppError(503, 'Object storage is not enabled');
  if (useSupabase()) {
    const obj = await sbFetch(`/object/authenticated/${BUCKET}/${encodeKey(storageKey)}`);
    if (!obj.ok || !obj.body) throw new AppError(404, 'File not found');
    const type = obj.headers.get('content-type');
    const length = obj.headers.get('content-length');
    if (type && !res.getHeader('Content-Type')) res.setHeader('Content-Type', type);
    if (length) res.setHeader('Content-Length', length);
    const body = Readable.fromWeb(obj.body as import('stream/web').ReadableStream<Uint8Array>);
    await new Promise<void>((resolve, reject) => {
      body.on('error', reject);
      body.pipe(res).on('finish', resolve).on('error', reject);
    });
    return;
  }
  const stream = await getClient()
    .getObject(BUCKET, storageKey)
    .catch(() => {
      throw new AppError(404, 'File not found');
    });
  await new Promise<void>((resolve, reject) => {
    stream.on('error', reject);
    stream.pipe(res).on('finish', resolve).on('error', reject);
  });
};

/** Assert an object exists BEFORE side effects (e.g. audit logging) run.
 *  Throws 503 when storage is disabled and 404 when the object is missing. */
export const assertObjectExists = async (storageKey: string): Promise<void> => {
  if (!isStorageEnabled()) throw new AppError(503, 'Object storage is not enabled');
  if (useSupabase()) {
    if (!(await sbStat(storageKey))) throw new AppError(404, 'File not found');
    return;
  }
  try {
    await getClient().statObject(BUCKET, storageKey);
  } catch {
    throw new AppError(404, 'File not found');
  }
};

export const __resetStorageForTests = () => {
  client = null;
  presignClient = null;
  bucketChecked = false;
};
