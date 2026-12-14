import { randomBytes } from 'crypto';
import request from 'supertest';
import app from '../app';
import { truncateAll, disconnect } from './db';

// Scheduled jobs called by Supabase Cron with a shared secret.

// Made fresh per run, so no secret-looking value is committed.
const SECRET = randomBytes(24).toString('hex');
let savedSecret: string | undefined;

beforeEach(async () => {
  await truncateAll();
  savedSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
});
afterEach(() => {
  if (savedSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedSecret;
});
afterAll(disconnect);

describe('POST /api/v1/cron/:job', () => {
  it('is hidden when no CRON_SECRET is set', async () => {
    delete process.env.CRON_SECRET;
    await request(app).post('/api/v1/cron/weekly-digest').set('x-cron-secret', SECRET).expect(404);
  });

  it('refuses a missing or wrong secret', async () => {
    await request(app).post('/api/v1/cron/weekly-digest').expect(401);
    await request(app).post('/api/v1/cron/weekly-digest').set('x-cron-secret', 'wrong').expect(401);
  });

  it('404s an unknown job', async () => {
    await request(app).post('/api/v1/cron/drop-tables').set('x-cron-secret', SECRET).expect(404);
  });

  it.each(['weekly-digest', 'streak-nudge', 'recurring-slots-extend'])('runs %s', async (job) => {
    const res = await request(app).post(`/api/v1/cron/${job}`).set('x-cron-secret', SECRET).expect(200);
    expect(res.body).toEqual({ job, count: 0 });
  });
});
