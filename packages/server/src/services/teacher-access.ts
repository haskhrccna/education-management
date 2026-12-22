import { prisma } from '../prisma/client';
import { AppError } from '../middleware/error.middleware';

/**
 * The one guard behind every teacher→student write and teacher download.
 *
 * Requires an ACCEPTED appointment between the two users, and refuses when
 * either account is soft-deleted: a deleted student keeps their appointments,
 * so the appointment alone is not proof of an active relationship.
 *
 * Call it before a teacher reads or writes a student's data. Do not inline a
 * copy of the query — earlier copies drifted from each other, and some were
 * missing the deleted-student check.
 *
 * Throws AppError(403) otherwise.
 */
export async function assertTeacherCanAccessStudent(teacherId: string, studentId: string): Promise<void> {
  const [appointment, teacher, student] = await Promise.all([
    prisma.appointment.findFirst({ where: { teacherId, studentId, status: 'ACCEPTED' }, select: { id: true } }),
    prisma.user.findUnique({ where: { id: teacherId }, select: { deletedAt: true } }),
    prisma.user.findUnique({ where: { id: studentId }, select: { deletedAt: true } }),
  ]);
  if (!appointment || teacher?.deletedAt || student?.deletedAt) {
    throw new AppError(403, 'No accepted appointment with this student');
  }
}
