import type { Appointment, Ayah, PrismaClient, User, WeakAyahFlag } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import { flagWeakAyah, listWeakAyahFlags } from '../weak-ayah.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const flag = { studentId: 's', ayahId: 7, id: 'flag' } as WeakAyahFlag;
beforeEach(() => {
  mockReset(db);
  db.ayah.findUnique.mockResolvedValue({ id: 7, surahId: 1 } as Ayah);
  db.user.findUnique.mockResolvedValue({ deletedAt: null } as User);
  db.appointment.findFirst.mockResolvedValue({ id: 'a' } as Appointment);
});
afterEach(() => {
  jest.useRealTimers();
});

test.each([undefined, 't'])('flagged by %s: seeds one drill even on repeated flags', async (teacher) => {
  jest.useFakeTimers({ now: new Date('2026-12-31T13:00:00Z') });
  db.weakAyahFlag.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(flag);
  db.weakAyahFlag.create.mockResolvedValue(flag);
  await flagWeakAyah('s', 7, teacher);
  await expect(flagWeakAyah('s', 7, teacher)).resolves.toEqual(flag);
  expect(db.revisionSchedule.create).toHaveBeenCalledTimes(1);
  expect(db.revisionSchedule.create).toHaveBeenCalledWith({
    data: {
      userId: 's',
      surahId: 1,
      ayahId: 7,
      status: 'PENDING',
      scheduledFor: new Date('2027-01-01T13:00:00Z'),
    },
  });
});

test('unassigned teachers cannot flag or list student drills', async () => {
  db.appointment.findFirst.mockResolvedValue(null);
  db.appointment.findMany.mockResolvedValue([]);
  await expect(flagWeakAyah('s', 7, 't')).rejects.toMatchObject({ statusCode: 403 });
  await expect(listWeakAyahFlags('t', 'TEACHER')).resolves.toEqual([]);
});

test('missing ayahs never produce a revision', async () => {
  db.ayah.findUnique.mockResolvedValue(null);
  await expect(flagWeakAyah('s', 7)).rejects.toMatchObject({ statusCode: 404 });
  expect(db.revisionSchedule.create).not.toHaveBeenCalled();
});

test.each([
  ['STUDENT', 's', { studentId: 's' }],
  ['TEACHER', 't', { studentId: { in: ['s'] } }],
  ['ADMIN', 'admin', {}],
] as const)('active flags are scoped to the %s view', async (role, id, where) => {
  db.appointment.findMany.mockResolvedValue([{ studentId: 's' }] as Appointment[]);
  await listWeakAyahFlags(id, role);
  expect(db.weakAyahFlag.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { status: 'ACTIVE', ...where } })
  );
});
test('parents do not receive the admin flag list', async () => {
  await expect(listWeakAyahFlags('p', 'PARENT')).rejects.toMatchObject({ statusCode: 403 });
});
