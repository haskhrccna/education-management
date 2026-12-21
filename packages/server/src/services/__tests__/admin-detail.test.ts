import type { PrismaClient, User } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import { getUserById, listAuditLogs, updateUser } from '../admin.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
beforeEach(() => mockReset(db));

test.each([
  ['STUDENT', 75, 1, 0],
  ['TEACHER', 90, 0, 1],
  ['ADMIN', 0, 0, 0],
] as const)(
  '%s analytics deduplicate contacts and use the correct side of grades',
  async (role, averageGrade, teachers, students) => {
    const appointments = ['ACCEPTED', 'REQUESTED'].map((status) => ({
      status,
      student: { id: 'student' },
      teacher: { id: 'teacher' },
      createdAt: new Date(),
    }));
    db.user.findUnique.mockResolvedValue({
      role,
      appointmentsAsTeacher: appointments,
      appointmentsAsStudent: appointments,
      gradesReceived: [{ grade: '70' }, { grade: '80' }],
      gradesGiven: [{ grade: '90' }, { grade: 'A' }],
      messagesSent: [{}],
      messagesReceived: [{}],
    } as unknown as User);
    const { analytics } = await getUserById('user');
    expect(analytics).toMatchObject({
      totalAppointments: role === 'ADMIN' ? 0 : 2,
      acceptedAppointments: role === 'ADMIN' ? 0 : 1,
      totalGrades: role === 'ADMIN' ? 0 : 2,
      averageGrade,
      totalMessages: 2,
    });
    expect(analytics.teachers).toHaveLength(teachers);
    expect(analytics.students).toHaveLength(students);
  }
);

test.each([
  [{ dateFrom: '2026-06-01' }, { createdAt: { gte: new Date('2026-06-01T00:00:00Z') } }],
  [{ dateTo: '2026-06-01' }, { createdAt: { lte: new Date('2026-06-01T23:59:59.999Z') } }],
  [{ dateTo: '2026-06-01T08:30:00Z' }, { createdAt: { lte: new Date('2026-06-01T08:30:00Z') } }],
  [{ dateFrom: '', dateTo: '' }, {}],
  [
    { userId: 'u', resourceType: 'Grade', action: 'CREATE' },
    { userId: 'u', resourceType: 'Grade', action: 'CREATE' },
  ],
])('audit rows and count share inclusive filters: %j', async (filters, where) => {
  await listAuditLogs(filters);
  expect(db.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  expect(db.auditLog.count).toHaveBeenCalledWith({ where });
});

test('bad audit date returns 400 instead of silently dropping the filter', async () => {
  await expect(listAuditLogs({ dateFrom: 'invalid' })).rejects.toMatchObject({ statusCode: 400 });
});

test.each([
  [null, {}, 404],
  [{ id: 'me' }, { role: 'unknown' }, 400],
  [{ id: 'me' }, { email: 'taken@example.org' }, 409],
] as const)('invalid account edits are rejected before writes: %j %j', async (user, patch, statusCode) => {
  db.user.findUnique.mockResolvedValueOnce(user as User | null).mockResolvedValueOnce({ id: 'other' } as User);
  await expect(updateUser('me', patch)).rejects.toMatchObject({ statusCode });
  expect(db.user.update).not.toHaveBeenCalled();
});

test('an unchanged email does not prevent other account edits', async () => {
  db.user.findUnique.mockResolvedValue({ id: 'me' } as User);
  const patch = { email: 'same@example.org', firstName: 'First', lastName: 'Last', role: 'TEACHER', status: 'ACTIVE' };
  await updateUser('me', patch);
  expect(db.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'me' }, data: patch }));
});
