import './types/express';
import app from './app';
import { config } from './config';
import { setupSocketIO, closeSocketIO } from './services/socket.service';
import { closeQueues } from './lib/queue';
import { closeRedis } from './lib/redis';
import { initFCM } from './services/fcm.service';
import { prisma } from './prisma/client';
import { logger } from './lib/logger';
import { verifyMushafAssets, getMushafPagesDir, TOTAL_MUSHAF_PAGES } from './lib/mushaf-assets';
import http from 'http';

// Mushaf pages are core content: refuse to serve a production API that would
// 404 the Quran. Override consciously with ALLOW_MISSING_MUSHAF_PAGES=1.
const mushafAssets = verifyMushafAssets(getMushafPagesDir());
if (mushafAssets.present < TOTAL_MUSHAF_PAGES) {
  const msg = `mushaf-pages incomplete: ${mushafAssets.present}/${TOTAL_MUSHAF_PAGES} present (first missing: ${mushafAssets.missing[0]})`;
  if (config.env === 'production' && !config.allowMissingMushafPages) {
    logger.error(
      msg + ' — refusing to start. Populate with scripts/extract_mushaf_pages.py or set ALLOW_MISSING_MUSHAF_PAGES=1.'
    );
    process.exit(1);
  }
  logger.warn(msg);
}

const server = http.createServer(app);
setupSocketIO(server);

// Initialize FCM (non-blocking — works offline if no credentials)
initFCM().catch((err) => logger.error({ err }, 'FCM init failed'));

const httpServer = server.listen(config.port, () => {
  logger.info(`Education Management API running on port ${config.port} [${config.env}]`);
});

// Graceful shutdown
let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  let failed = signal !== 'SIGTERM' && signal !== 'SIGINT';
  logger.info({ signal }, 'Shutting down gracefully...');
  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000).unref();

  // Socket.IO closes its attached HTTP server and waits for existing requests.
  try {
    await closeSocketIO();
  } catch (err) {
    failed = true;
    logger.error({ err }, 'Socket.IO close failed');
  }
  if (httpServer.listening) {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  // Close BullMQ queues and workers
  try {
    await closeQueues();
  } catch (err) {
    failed = true;
    logger.error({ err }, 'BullMQ close failed');
  }

  closeRedis();
  try {
    await prisma.$disconnect();
    logger.info('Database disconnected');
  } catch (err) {
    failed = true;
    logger.error({ err }, 'Database disconnect failed');
  }
  process.exit(failed ? 1 : 0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  shutdown('uncaughtException');
});

process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled rejection');
  shutdown('unhandledRejection');
});

export default httpServer;
