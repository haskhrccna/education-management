#!/usr/bin/env node
/**
 * Upload the 604 Mushaf page images to a public Supabase Storage bucket, so
 * the web app can show them when the API runs as a Supabase Edge Function.
 *
 * 1. Make the images first:  python3 packages/server/scripts/extract_mushaf_pages.py mushaf.pdf
 * 2. Then run:
 *      SUPABASE_URL=https://<ref>.supabase.co \
 *      SUPABASE_SERVICE_ROLE_KEY=<service role or sb_secret_ key> \
 *      node packages/server/scripts/upload-mushaf-to-supabase.mjs [folder]
 * 3. Set the repository variable EXPO_PUBLIC_MUSHAF_BASE_URL to
 *      https://<ref>.supabase.co/storage/v1/object/public/mushaf-pages
 *
 * Safe to run again: existing pages are overwritten with the same file.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOTAL_PAGES = 604;
const BUCKET = process.env.MUSHAF_BUCKET || 'mushaf-pages';
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(process.argv[2] || path.join(here, '..', 'mushaf-pages'));

const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (Supabase dashboard → Project Settings → API Keys).');
  process.exit(1);
}
const auth = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };

const missing = [];
for (let p = 1; p <= TOTAL_PAGES; p++) {
  try {
    await fs.access(path.join(dir, `${p}.webp`));
  } catch {
    missing.push(p);
  }
}
if (missing.length) {
  console.error(`${missing.length} page images are missing from ${dir} (first: ${missing.slice(0, 5).join(', ')}).`);
  process.exit(1);
}

const bucket = await fetch(`${url}/storage/v1/bucket`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true, allowed_mime_types: ['image/webp'] }),
});
if (!bucket.ok) {
  const text = await bucket.text();
  if (!(bucket.status === 409 || /already exists|Duplicate/i.test(text))) {
    console.error(`Could not create the "${BUCKET}" bucket (${bucket.status}): ${text}`);
    process.exit(1);
  }
}

let next = 1;
let done = 0;
async function worker() {
  while (next <= TOTAL_PAGES) {
    const page = next++;
    const body = await fs.readFile(path.join(dir, `${page}.webp`));
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${url}/storage/v1/object/${BUCKET}/${page}.webp`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'image/webp', 'x-upsert': 'true', 'cache-control': 'max-age=31536000' },
        body,
      });
      if (res.ok) break;
      if (attempt >= 3) throw new Error(`Page ${page} failed (${res.status}): ${await res.text()}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
    done++;
    if (done % 50 === 0 || done === TOTAL_PAGES) console.log(`Uploaded ${done}/${TOTAL_PAGES}`);
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`Done. Set EXPO_PUBLIC_MUSHAF_BASE_URL to ${url}/storage/v1/object/public/${BUCKET}`);
