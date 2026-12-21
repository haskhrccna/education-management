import type { Grade, ParentLink, PrismaClient, SessionRecord, Streak, User } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import { sendWeeklyDigests, setDigestOptOut } from '../digest.service';

jest.mock('../socket.service', () => ({ sendToUser: jest.fn() }));
jest.mock('../fcm.service', () => ({ sendPushToUser: jest.fn() }));
const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const link = { parentId: 'parent', studentId: 'student', id: 'link' } as ParentLink;
beforeEach(() => {
  mockReset(db);
  db.parentLink.findMany.mockResolvedValue([link]);
  db.user.findUnique.mockResolvedValue({ firstName: 'Ali', lastName: 'Ahmad' } as User);
  db.pageMemorization.findMany.mockResolvedValue([]);
  db.weakAyahFlag.findMany.mockResolvedValue([]);
  db.revisionSchedule.findMany.mockResolvedValue([]);
  db.streak.findUnique.mockResolvedValue(null);
});

test.each([
  { sessions: [], grades: [], pages: 0, summary: 'No recorded activity for Ali Ahmad this week.' },
  { sessions: [], grades: [], pages: 2, summary: '0 session(s) attended, 2 page(s) memorized.' },
  { sessions: [], grades: ['A'], pages: 0, summary: '0 session(s) attended, 1 new grade(s).' },
  {
    sessions: ['PRESENT', 'LATE', 'ABSENT'],
    grades: ['A'],
    pages: 1,
    summary: '2 session(s) attended, 1 missed, current streak: 3 day(s), 1 new grade(s), 1 page(s) memorized.',
  },
])('parent digest reflects the weekly activity: $summary', async ({ sessions, grades, pages, summary }) => {
  db.sessionRecord.findMany.mockResolvedValue(sessions.map((status) => ({ status }) as SessionRecord));
  db.grade.findMany.mockResolvedValue(grades.map((grade) => ({ grade }) as Grade));
  db.pageMemorization.count.mockResolvedValue(pages);
  if (sessions.length) db.streak.findUnique.mockResolvedValue({ currentStreak: 3 } as Streak);
  expect(await sendWeeklyDigests()).toBe(1);
  expect(db.parentLink.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { status: 'APPROVED', digestOptOut: false } })
  );
  expect(db.notification.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ userId: 'parent', body: summary }),
  });
});

test.each([null, { ...link, parentId: 'someone' }])(
  'non-owners cannot change the digest preference: %j',
  async (found) => {
    db.parentLink.findUnique.mockResolvedValue(found);
    await expect(setDigestOptOut('parent', 'link', true)).rejects.toMatchObject({ statusCode: 404 });
    expect(db.parentLink.update).not.toHaveBeenCalled();
  }
);
