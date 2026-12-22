import request from 'supertest';
import { Role } from '@prisma/client';
import app from '../app';
import { prisma } from '../prisma/client';
import { createUser } from './factory';
import { truncateAll, disconnect } from './db';

beforeEach(truncateAll);
afterAll(disconnect);

/**
 * Unit tests mock the database, so they cannot show that a conditional
 * update really lets only one of two simultaneous requests through. These
 * do, against the real database.
 */
describe('concurrent writes — only one request may win', () => {
  it('closing the same revision twice yields one success, one 409 and a single successor', async () => {
    const student = await createUser({ role: Role.STUDENT });
    const surah = await prisma.surah.create({
      data: { number: 114, nameAr: 'الناس', nameEn: 'An-Nas', ayahCount: 6, juz: 30 },
    });
    const card = await prisma.revisionSchedule.create({
      data: { userId: student.id, surahId: surah.id, scheduledFor: new Date(), status: 'PENDING' },
    });

    const close = () =>
      request(app)
        .put(`/api/v1/revisions/${card.id}`)
        .set('Authorization', `Bearer ${student.token}`)
        .send({ status: 'COMPLETED' });

    const results = await Promise.all([close(), close(), close()]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const closed = await prisma.revisionSchedule.findUniqueOrThrow({ where: { id: card.id } });
    expect(closed.status).toBe('COMPLETED');

    // One successor, not one per request: the card does not spawn three chains.
    expect(await prisma.revisionSchedule.count({ where: { userId: student.id, status: 'PENDING' } })).toBe(1);
    expect(await prisma.revisionSchedule.count({ where: { userId: student.id } })).toBe(2);

    // A later retry on the finished card changes nothing.
    const retry = await close();
    expect(retry.status).toBe(409);
    expect(retry.body.error).toBe('This revision has already been closed');
    expect(await prisma.revisionSchedule.count({ where: { userId: student.id } })).toBe(2);
  });

  it('two admins approving the same request leaves the student with exactly one teacher', async () => {
    const student = await createUser({ role: Role.STUDENT });
    const first = await createUser({ role: Role.TEACHER, email: 'race-t1@example.com' });
    const second = await createUser({ role: Role.TEACHER, email: 'race-t2@example.com' });
    const admin = await createUser({ role: Role.ADMIN });

    const created = await request(app)
      .post('/api/v1/teacher-changes')
      .set('Authorization', `Bearer ${student.token}`)
      .send({ reason: 'moving to a new teacher' });
    expect(created.status).toBe(201);

    const decide = (teacherId: string) =>
      request(app)
        .patch(`/api/v1/teacher-changes/${created.body.id}`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ action: 'APPROVE', newTeacherId: teacherId });

    const results = await Promise.all([decide(first.id), decide(second.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error).toBe('Request already decided');

    const requestRow = await prisma.teacherChangeRequest.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(requestRow.status).toBe('APPROVED');

    // The winner's assignment stands, and the loser added nothing on top.
    const row = await prisma.user.findUniqueOrThrow({ where: { id: student.id } });
    expect([first.id, second.id]).toContain(row.assignedTeacherId);
    expect(await prisma.appointment.count({ where: { studentId: student.id } })).toBe(1);
    const only = await prisma.appointment.findFirstOrThrow({ where: { studentId: student.id } });
    expect(only.teacherId).toBe(row.assignedTeacherId);
    expect(only.status).toBe('ACCEPTED');
  });

  it('a soft-deleted teacher cannot be assigned to a student', async () => {
    const student = await createUser({ role: Role.STUDENT });
    const gone = await createUser({ role: Role.TEACHER, email: 'gone-t@example.com' });
    const admin = await createUser({ role: Role.ADMIN });
    // deleteUser keeps the row, the role and any appointments, and only stamps deletedAt.
    await prisma.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const created = await request(app)
      .post('/api/v1/teacher-changes')
      .set('Authorization', `Bearer ${student.token}`)
      .send({ reason: 'please assign this teacher' });

    const decided = await request(app)
      .patch(`/api/v1/teacher-changes/${created.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ action: 'APPROVE', newTeacherId: gone.id });

    expect(decided.status).toBe(400);
    expect(decided.body.error).toBe('Invalid teacher');
    const row = await prisma.user.findUniqueOrThrow({ where: { id: student.id } });
    expect(row.assignedTeacherId).toBeNull();
  });
});
