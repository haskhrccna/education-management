/**
 * Entry point for Supabase Edge Functions (Deno).
 *
 * The whole Express API runs inside one function named "api". Supabase routes
 * https://<ref>.supabase.co/functions/v1/api/... to it with the path
 * /api/..., which is exactly where the app mounts its routes, so the app
 * needs no prefix changes. The edge runtime serves whatever app.listen binds.
 *
 * Not started here, because an edge function can't hold them: Socket.IO
 * (replaced by Supabase Realtime) and the BullMQ workers (jobs run inline
 * when Redis is absent).
 */
import './edge-env';
import './types/express';
import app from './app';
import { logger } from './lib/logger';

const port = Number(process.env.PORT) || 8000;
app.listen(port, () => logger.info(`Education Management API (edge) listening on ${port}`));
