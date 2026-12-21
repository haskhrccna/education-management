import type { Appointment, PrismaClient, SessionRecord, Streak, User } from '@prisma/client';
import { DeepMockProxy } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import { getRosterHealth } from '../roster.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const now = new Date('2026-06-30T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000);
beforeEach(() => {
  jest.useFakeTimers({ now });
});
afterEach(() => {
  jest.useRealTimers();
});

test.each([
  {
    sessions: ['ABSENT', 'ABSENT', 'PRESENT'],
    streak: 7,
    grade: 15,
    reasons: ['MISSED_SESSIONS', 'STREAK_BROKEN', 'GRADE_GAP'],
  },
  { sessions: ['PRESENT', 'ABSENT', 'ABSENT'], streak: 8, grade: 14, reasons: [] },
  { sessions: ['ABSENT'], streak: null, grade: null, reasons: ['GRADE_GAP'] },
  { sessions: [], streak: null, grade: 0, reasons: [] },
])(
  'roster thresholds with newest-first attendance: $sessions, grade age $grade, streak age $streak',
  async ({ sessions, streak, grade, reasons }) => {
    const studentId = 's';
    db.appointment.findMany.mockResolvedValue([{ studentId }, { studentId }] as Appointment[]);
    db.user.findMany.mockResolvedValue([{ id: studentId }] as User[]);
    db.sessionRecord.findMany.mockResolvedValue(sessions.map((status) => ({ studentId, status }) as SessionRecord));
    db.streak.findMany.mockResolvedValue(
      streak === null
        ? []
        : [{ userId: studentId, currentStreak: 0, longestStreak: 3, lastActiveDate: daysAgo(streak) } as Streak]
    );
    (db.grade.groupBy as jest.Mock).mockResolvedValue(
      grade === null ? [] : [{ studentId, _max: { createdAt: daysAgo(grade) } }]
    );
    expect(await getRosterHealth('teacher')).toMatchObject([{ studentId, atRisk: reasons.length > 0, reasons }]);
  }
);

test('an empty roster has no at-risk learners', async () => {
  db.appointment.findMany.mockResolvedValue([]);
  expect(await getRosterHealth('teacher')).toEqual([]);
});
