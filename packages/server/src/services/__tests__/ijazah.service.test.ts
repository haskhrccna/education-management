import type { Appointment, Ijazah, MemorizationProgress, PrismaClient, Surah, User } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import { getIjazah, issueIjazah, listIjazahs } from '../ijazah.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const award = { teacherId: 't', studentId: 's', id: 'award' } as Ijazah;
beforeEach(() => {
  mockReset(db);
  db.appointment.findFirst.mockResolvedValue({ id: 'appointment' } as Appointment);
  db.user.findUnique.mockResolvedValue({ deletedAt: null } as User);
  db.ijazah.findUnique.mockResolvedValue(award);
  db.ijazah.create.mockResolvedValue(award);
});

test.each([
  ['missing appointment', null, false, false],
  ['deleted teacher', { id: 'a' }, true, false],
  ['deleted student', { id: 'a' }, false, true],
] as const)('%s prevents endorsement even with progress', async (_, appointment, teacher, student) => {
  db.appointment.findFirst.mockResolvedValue(appointment as Appointment | null);
  db.user.findUnique
    .mockResolvedValueOnce({ deletedAt: teacher ? new Date() : null } as User)
    .mockResolvedValueOnce({ deletedAt: student ? new Date() : null } as User);
  await expect(issueIjazah('t', 's', 'SURAH', { surahId: 1 })).rejects.toMatchObject({ statusCode: 403 });
  expect(db.ijazah.create).not.toHaveBeenCalled();
});

test.each([
  ['SURAH', {}, 0, 0, 400],
  ['SURAH', { surahId: 1 }, 0, 1, 409],
  ['JUZ', {}, 0, 0, 400],
  ['JUZ', { juzNumber: 1 }, 0, 0, 404],
  ['JUZ', { juzNumber: 1 }, 1, 2, 409],
  ['FULL_QURAN', {}, 0, 0, 409],
  ['FULL_QURAN', {}, 113, 114, 409],
] as const)('%s refuses incomplete or empty scopes: %j, %i of %i', async (scope, opts, complete, total, statusCode) => {
  db.memorizationProgress.findUnique.mockResolvedValue(null);
  db.memorizationProgress.count.mockResolvedValue(complete);
  db.surah.count.mockResolvedValue(total);
  db.surah.findMany.mockResolvedValue(Array.from({ length: total }, (_, id) => ({ id }) as Surah));
  await expect(issueIjazah('t', 's', scope, opts)).rejects.toMatchObject({ statusCode });
  expect(db.ijazah.create).not.toHaveBeenCalled();
});

test.each([
  ['FULL_QURAN', {}, null, null],
  ['JUZ', { juzNumber: 1, surahId: 9 }, null, 1],
  ['SURAH', { surahId: 1, juzNumber: 9, chainIjazahId: 'award' }, 1, null],
] as const)('%s stores only the identifiers for its own scope', async (scope, opts, surahId, juzNumber) => {
  db.memorizationProgress.findUnique.mockResolvedValue({ status: 'COMPLETE' } as MemorizationProgress);
  db.surah.findMany.mockResolvedValue([{ id: 1 }] as Surah[]);
  db.memorizationProgress.count.mockResolvedValue(1);
  db.surah.count.mockResolvedValue(1);
  db.streak.findUnique.mockRejectedValue(new Error('optional activity unavailable'));
  await expect(issueIjazah('t', 's', scope, opts)).resolves.toEqual(award);
  expect(db.ijazah.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ scope, surahId, juzNumber, teacherId: 't', studentId: 's' }),
    })
  );
});

test.each([null, { ...award, teacherId: 'someone' }])(
  'rejects a missing or unrelated chain source %j',
  async (source) => {
    db.ijazah.findUnique.mockResolvedValue(source);
    db.memorizationProgress.findUnique.mockResolvedValue({ status: 'COMPLETE' } as MemorizationProgress);
    await expect(issueIjazah('t', 's', 'SURAH', { surahId: 1, chainIjazahId: 'source' })).rejects.toMatchObject({
      statusCode: 400,
    });
  }
);

test.each([
  ['STUDENT', 's'],
  ['TEACHER', 't'],
  ['ADMIN', 'a'],
])('%s can access its own endorsement', async (role, id) => {
  db.ijazah.findMany.mockResolvedValue([award]);
  await expect(listIjazahs(id, role)).resolves.toEqual([award]);
  await expect(getIjazah('award', id, role)).resolves.toEqual(award);
  if (role !== 'ADMIN') await expect(getIjazah('award', 'other', role)).rejects.toMatchObject({ statusCode: 404 });
});

test('parents must use the linked dashboard for endorsements', async () => {
  await expect(listIjazahs('p', 'PARENT')).rejects.toMatchObject({ statusCode: 403 });
  await expect(getIjazah('award', 'p', 'PARENT')).rejects.toMatchObject({ statusCode: 403 });
});
