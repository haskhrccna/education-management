import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { PrismaClient } from '@prisma/client';

jest.mock('../../prisma/client', () => ({
  __esModule: true,
  prisma: mockDeep<PrismaClient>(),
}));

import { prisma } from '../../prisma/client';
import { assertTeacherCanAccessStudent } from '../teacher-access';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;

const accepted = { where: { teacherId: 'teacher-1', studentId: 'student-1', status: 'ACCEPTED' }, select: { id: true } };
const alive = { deletedAt: null };

beforeEach(() => {
  db.appointment.findFirst.mockResolvedValue({ id: 'appt-1' } as any);
  db.user.findUnique.mockResolvedValue(alive as any);
});

describe('assertTeacherCanAccessStudent — the one teacher→student guard', () => {
  it('allows a teacher with an ACCEPTED appointment when both accounts are live', async () => {
    await expect(assertTeacherCanAccessStudent('teacher-1', 'student-1')).resolves.toBeUndefined();
    expect(db.appointment.findFirst).toHaveBeenCalledWith(accepted);
  });

  it('denies a teacher with no ACCEPTED appointment', async () => {
    db.appointment.findFirst.mockResolvedValue(null);
    await expect(assertTeacherCanAccessStudent('teacher-1', 'student-1')).rejects.toMatchObject({
      statusCode: 403,
      message: 'No accepted appointment with this student',
    });
  });

  it('denies a soft-deleted student, who keeps their appointments', async () => {
    db.user.findUnique.mockResolvedValue({ deletedAt: new Date() } as any);
    await expect(assertTeacherCanAccessStudent('teacher-1', 'student-1')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('denies a soft-deleted teacher', async () => {
    // First lookup is the teacher, second is the student.
    db.user.findUnique.mockResolvedValueOnce({ deletedAt: new Date() } as any).mockResolvedValueOnce(alive as any);
    await expect(assertTeacherCanAccessStudent('teacher-1', 'student-1')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('gives the same 403 for every refusal, so the reason is not revealed', async () => {
    db.appointment.findFirst.mockResolvedValue(null);
    const noAppointment = await assertTeacherCanAccessStudent('teacher-1', 'student-1').catch((e) => e);
    db.appointment.findFirst.mockResolvedValue({ id: 'appt-1' } as any);
    db.user.findUnique.mockResolvedValue({ deletedAt: new Date() } as any);
    const deletedStudent = await assertTeacherCanAccessStudent('teacher-1', 'student-1').catch((e) => e);
    expect(noAppointment.message).toBe(deletedStudent.message);
  });
});
