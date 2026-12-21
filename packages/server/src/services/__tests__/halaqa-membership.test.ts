import type { Appointment, HalaqaGroup, HalaqaParticipant, HalaqaRoom, PrismaClient } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import * as halaqa from '../halaqa.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const room = { id: 'r', teacherId: 't', status: 'LIVE', groupId: 'g' } as HalaqaRoom;
const group = { id: 'g', teacherId: 't', attendanceThreshold: 3, currentStreak: 2, longestStreak: 2 } as HalaqaGroup;
beforeEach(() => {
  mockReset(db);
  db.halaqaRoom.findUnique.mockResolvedValue(room);
  db.halaqaGroup.findUnique.mockResolvedValue(group);
});

test.each([
  ['TEACHER', 't', false, true],
  ['ADMIN', 'a', false, true],
  ['PARENT', 'p', false, false],
  ['STUDENT', 's', false, false],
  ['STUDENT', 's', true, true],
  ['TEACHER', 'other', false, false],
] as const)('room visibility and joining agree for %s %s linked=%s', async (role, caller, linked, allowed) => {
  db.appointment.findFirst.mockResolvedValue(linked ? ({ id: 'a' } as Appointment) : null);
  db.halaqaParticipant.upsert.mockResolvedValue({ userId: caller } as HalaqaParticipant);
  if (allowed) {
    await expect(halaqa.getRoom('r', caller, role)).resolves.toEqual(room);
    await expect(halaqa.recordJoin('r', caller, role)).resolves.toMatchObject({ userId: caller });
  } else {
    await expect(halaqa.getRoom('r', caller, role)).rejects.toMatchObject({ statusCode: 404 });
    await expect(halaqa.recordJoin('r', caller, role)).rejects.toMatchObject({ statusCode: 403 });
  }
});

test('parents and unlinked students have no room list', async () => {
  db.appointment.findMany.mockResolvedValue([]);
  await expect(halaqa.listRooms('p', 'PARENT')).resolves.toEqual([]);
  await expect(halaqa.listRooms('s', 'STUDENT')).resolves.toEqual([]);
});

test.each([
  ['TEACHER', 't', { teacherId: 't' }],
  ['STUDENT', 's', { teacherId: { in: ['t'] } }],
  ['ADMIN', 'a', {}],
] as const)('room history is scoped by %s membership', async (role, id, scope) => {
  db.appointment.findMany.mockResolvedValue([{ teacherId: 't' }, { teacherId: 't' }] as Appointment[]);
  await halaqa.listRooms(id, role, 'ENDED');
  expect(db.halaqaRoom.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { ...scope, status: 'ENDED' } })
  );
});

test.each([
  [2, 0, 2],
  [3, 3, 3],
])('ending with %i attendees updates the streak once', async (attendance, currentStreak, longestStreak) => {
  db.halaqaParticipant.count.mockResolvedValue(attendance);
  await halaqa.endRoom('r', 't', 'TEACHER');
  expect(db.halaqaGroup.update).toHaveBeenCalledWith({ where: { id: 'g' }, data: { currentStreak, longestStreak } });
  db.halaqaRoom.findUnique.mockResolvedValue({ ...room, status: 'ENDED' });
  await expect(halaqa.endRoom('r', 'admin', 'ADMIN')).rejects.toMatchObject({ statusCode: 409 });
  await expect(halaqa.recordJoin('r', 't', 'TEACHER')).rejects.toMatchObject({ statusCode: 410 });
  expect(db.halaqaGroup.update).toHaveBeenCalledTimes(1);
});

test('past attendance grants group visibility but cannot authorize creation', async () => {
  db.halaqaParticipant.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'past' } as HalaqaParticipant);
  await expect(halaqa.getGroup('g', 's', 'STUDENT')).rejects.toMatchObject({ statusCode: 404 });
  await expect(halaqa.getGroup('g', 's', 'STUDENT')).resolves.toEqual(group);
  await expect(halaqa.createRoom('s', 'title', 'g')).rejects.toMatchObject({ statusCode: 404 });
  await expect(halaqa.createGroup('t', 'title', 0)).rejects.toMatchObject({ statusCode: 400 });
});
