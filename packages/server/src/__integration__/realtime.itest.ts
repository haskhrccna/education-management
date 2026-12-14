import request from 'supertest';
import { Role } from '@prisma/client';
import app from '../app';
import { prisma } from '../prisma/client';
import { createUser, TestUser } from './factory';
import { truncateAll, disconnect } from './db';
import { sendToUser } from '../services/socket.service';
import { userChannel } from '../services/realtime.service';

// Supabase Realtime path (Edge Function deploy): the server hands each user a
// channel only it can derive, and sends live events there through
// Realtime's REST broadcast endpoint.

const REALTIME_ENV = {
  SUPABASE_URL: 'https://example-ref.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJ.service.key',
  SUPABASE_ANON_KEY: 'anon-key',
};
const saved: Record<string, string | undefined> = {};
const realFetch = global.fetch;
let fetchMock: jest.Mock;

function enableRealtime() {
  for (const [k, v] of Object.entries(REALTIME_ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
}

beforeEach(async () => {
  await truncateAll();
  fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 202 });
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  for (const k of Object.keys(REALTIME_ENV)) {
    if (k in saved) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
afterAll(disconnect);

const get = (path: string, user: TestUser) => request(app).get(path).set('Authorization', `Bearer ${user.token}`);
const post = (path: string, user: TestUser) => request(app).post(path).set('Authorization', `Bearer ${user.token}`);

async function world() {
  const teacher = await createUser({ role: Role.TEACHER });
  const student = await createUser({ role: Role.STUDENT });
  const stranger = await createUser({ role: Role.STUDENT });
  await prisma.appointment.create({
    data: {
      studentId: student.id,
      teacherId: teacher.id,
      requestedDate: new Date(),
      requestedTime: '10:00',
      status: 'ACCEPTED',
    },
  });
  const room = await prisma.halaqaRoom.create({
    data: { teacherId: teacher.id, title: 'Juz Amma circle', status: 'LIVE', startedAt: new Date() },
  });
  return { teacher, student, stranger, roomId: room.id };
}

describe('GET /realtime/session', () => {
  it('says socket.io when Supabase Realtime is not configured', async () => {
    const { student } = await world();
    const res = await get('/api/v1/realtime/session', student);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ provider: 'socket.io' });
  });

  it('gives each user their own channel, and a new one after a password change', async () => {
    enableRealtime();
    const { student, stranger } = await world();
    const mine = (await get('/api/v1/realtime/session', student)).body.data;
    const theirs = (await get('/api/v1/realtime/session', stranger)).body.data;
    expect(mine).toMatchObject({ provider: 'supabase', url: REALTIME_ENV.SUPABASE_URL, key: 'anon-key' });
    expect(mine.channel).toMatch(/^user:[0-9a-f]{40}$/);
    expect(mine.channel).not.toBe(theirs.channel);
    expect(mine.channel).not.toContain(student.id);

    const before = await prisma.user.findUniqueOrThrow({ where: { id: student.id } });
    const after = { ...before, passwordChangedAt: new Date(Date.now() + 1000) };
    expect(userChannel(after)).not.toBe(userChannel(before));
  });

  it('needs a signed-in user', async () => {
    expect((await request(app).get('/api/v1/realtime/session')).status).toBe(401);
  });
});

describe('POST /realtime/halaqa/:roomId/join', () => {
  it('gives members the room channel and records attendance; outsiders are refused', async () => {
    enableRealtime();
    const w = await world();
    const res = await post(`/api/v1/realtime/halaqa/${w.roomId}/join`, w.student);
    expect(res.status).toBe(200);
    expect(res.body.data.channel).toMatch(/^halaqa:[0-9a-f]{40}$/);
    expect(await prisma.halaqaParticipant.count({ where: { roomId: w.roomId, userId: w.student.id } })).toBe(1);

    const teacherRes = await post(`/api/v1/realtime/halaqa/${w.roomId}/join`, w.teacher);
    expect(teacherRes.body.data.channel).toBe(res.body.data.channel);

    const outsider = await post(`/api/v1/realtime/halaqa/${w.roomId}/join`, w.stranger);
    expect(outsider.status).toBe(403);
    expect(outsider.body.data).toBeUndefined();
  });

  it('records the leave', async () => {
    enableRealtime();
    const w = await world();
    await post(`/api/v1/realtime/halaqa/${w.roomId}/join`, w.student);
    expect((await post(`/api/v1/realtime/halaqa/${w.roomId}/leave`, w.student)).status).toBe(204);
    const row = await prisma.halaqaParticipant.findFirstOrThrow({ where: { roomId: w.roomId, userId: w.student.id } });
    expect(row.leftAt).not.toBeNull();
  });
});

describe('sendToUser over Supabase Realtime', () => {
  it('broadcasts to the user’s own channel with the server key', async () => {
    enableRealtime();
    const { student } = await world();
    const channel = (await get('/api/v1/realtime/session', student)).body.data.channel;
    await sendToUser(student.id, 'appointment_update', { id: 'a1' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example-ref.supabase.co/realtime/v1/api/broadcast');
    expect(init.headers).toMatchObject({ apikey: 'eyJ.service.key', Authorization: 'Bearer eyJ.service.key' });
    expect(JSON.parse(init.body)).toEqual({
      messages: [{ topic: channel, event: 'appointment_update', payload: { id: 'a1' }, private: false }],
    });
  });

  it('sends nothing to a banned user, and nothing when Realtime is off', async () => {
    const { student, stranger } = await world();
    await sendToUser(student.id, 'appointment_update', {});
    expect(fetchMock).not.toHaveBeenCalled();

    enableRealtime();
    await prisma.user.update({ where: { id: stranger.id }, data: { status: 'BANNED' } });
    await sendToUser(stranger.id, 'appointment_update', {});
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
