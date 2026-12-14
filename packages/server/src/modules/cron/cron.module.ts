import { Router, type Request, type Response, type NextFunction } from 'express';
import { createHash, timingSafeEqual } from 'crypto';
import { logger } from '../../lib/logger';

/**
 * Scheduled jobs called from outside, for hosts with no Redis to run the
 * BullMQ repeat schedules (a Supabase Edge Function). Supabase Cron
 * (pg_cron + pg_net) POSTs here on a schedule; see scripts/schedule-cron.mjs.
 *
 * Off unless CRON_SECRET is set: every route then answers 404. A caller must
 * send the same value in the x-cron-secret header.
 */
export const cronRouter = Router();

const JOBS: Record<string, () => Promise<number>> = {
  'weekly-digest': async () => (await import('../../services/digest.service')).sendWeeklyDigests(),
  'streak-nudge': async () => (await import('../../services/streak-nudge.service')).sendStreakNudges(),
  'recurring-slots-extend': async () =>
    (await import('../../services/recurring-slot.service')).extendActiveRecurringSlots(),
};

// Hash both sides so the comparison never depends on the secret's length.
const sameSecret = (given: string, expected: string) =>
  timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update(expected).digest());

cronRouter.post('/:job', (req: Request, res: Response, next: NextFunction) => {
  const secret = process.env.CRON_SECRET;
  const job = String(req.params.job);
  const run = Object.prototype.hasOwnProperty.call(JOBS, job) ? JOBS[job] : undefined;
  if (!secret || !run) {
    res.status(404).json({ message: 'Not found' });
    return;
  }
  const given = req.get('x-cron-secret') ?? '';
  if (!given || !sameSecret(given, secret)) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }
  run()
    .then((count: number) => {
      logger.info({ job, count }, 'Scheduled job completed');
      res.json({ job, count });
    })
    .catch(next);
});
