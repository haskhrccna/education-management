import { Platform } from 'react-native';
import { resolveSocketOrigin } from '../api/apiBase';

export const TOTAL_MUSHAF_PAGES = 604;

// The Mushaf pages are served as static images by the API, one WebP per page,
// under /mushaf-pages/<page>.webp (see packages/server/scripts/extract_mushaf_pages.py).
// Same origin as every other client — never a second EXPO_PUBLIC_API_URL lookup.
export const IMAGE_ORIGIN = resolveSocketOrigin({
  os: Platform.OS,
  hostname: typeof window !== 'undefined' ? window.location?.hostname : undefined,
});

// When the API runs as a Supabase Edge Function the pages live in a public
// Storage bucket instead, e.g.
// https://<ref>.supabase.co/storage/v1/object/public/mushaf-pages
const MUSHAF_BASE_URL = process.env.EXPO_PUBLIC_MUSHAF_BASE_URL?.replace(/\/+$/, '');

export const mushafPageUri = (page: number) =>
  MUSHAF_BASE_URL ? `${MUSHAF_BASE_URL}/${page}.webp` : `${IMAGE_ORIGIN}/mushaf-pages/${page}.webp`;
