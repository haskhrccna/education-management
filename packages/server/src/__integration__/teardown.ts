import { closeQueues } from '../lib/queue';
import { closeRedis } from '../lib/redis';

// Jest has a separate module registry per suite. Each registry owns its
// BullMQ producers and a lazy Redis cache connection.
afterAll(async () => {
  try {
    await closeQueues();
  } finally {
    closeRedis();
  }
});
