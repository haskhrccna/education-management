/**
 * Where the server may write files of its own (uploads in progress, PDFs
 * before they go to object storage). The project folder locally; on a
 * Supabase Edge Function only /tmp is writable, so edge-env sets WORK_DIR.
 */
export const workDir = (): string => process.env.WORK_DIR || process.cwd();
