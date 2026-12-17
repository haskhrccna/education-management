import { prisma } from '../../prisma/client';
import { computeAcademyHealth } from '../academy-health.service';

jest.mock('../../prisma/client', () => ({
  prisma: {
    user: { count: jest.fn(), findMany: jest.fn() },
    appointment: { findMany: jest.fn() },
    streak: { findMany: jest.fn() },
    grade: { groupBy: jest.fn() },
    sessionRecord: { findMany: jest.fn() },
    pageMemorization: { count: jest.fn(), findMany: jest.fn() },
    revisionSchedule: { count: jest.fn() },
    userBadge: { findMany: jest.fn() },
  },
}));

const mockPrisma = prisma as unknown as {
  user: { count: jest.Mock; findMany: jest.Mock };
  appointment: { findMany: jest.Mock };
  streak: { findMany: jest.Mock };
  grade: { groupBy: jest.Mock };
  sessionRecord: { findMany: jest.Mock };
  pageMemorization: { count: jest.Mock; findMany: jest.Mock };
  revisionSchedule: { count: jest.Mock };
  userBadge: { findMany: jest.Mock };
};

describe('computeAcademyHealth', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Two students total, one active this week (via a session record fallback below).
    mockPrisma.user.count.mockImplementation(({ where }: any) => {
      if (where.role === 'STUDENT' && !where.OR) return Promise.resolve(2);
      if (where.role === 'STUDENT' && where.OR) return Promise.resolve(1);
      return Promise.resolve(0);
    });
    mockPrisma.user.findMany.mockResolvedValue([]); // no teachers -> empty load
    mockPrisma.appointment.findMany.mockResolvedValue([]);
    mockPrisma.streak.findMany.mockResolvedValue([]);
    mockPrisma.grade.groupBy.mockResolvedValue([]);
    mockPrisma.sessionRecord.findMany.mockResolvedValue([
      { status: 'PRESENT' },
      { status: 'ABSENT' },
      { status: 'LATE' },
    ]);
    mockPrisma.pageMemorization.count.mockResolvedValue(7);
    mockPrisma.pageMemorization.findMany.mockResolvedValue([]);
    mockPrisma.userBadge.findMany.mockResolvedValue([]);
    mockPrisma.revisionSchedule.count.mockImplementation(({ where }: any) => {
      if (where.status === 'COMPLETED') return Promise.resolve(9);
      if (where.status === 'MISSED') return Promise.resolve(1);
      return Promise.resolve(0);
    });
  });

  it('returns all seven required metrics (AC9.1)', async () => {
    const result = await computeAcademyHealth();
    expect(result).toMatchObject({
      totalStudents: 2,
      activeThisWeek: 1,
      activeRatePct: 50,
      pagesMemorizedThisWeek: 7,
      revisionAdherencePct: 90, // 9 / (9+1) * 100
      atRiskCount: 0,
      completionRatePct: 67, // 2 of 3 session records PRESENT/LATE, rounded
    });
    expect(Array.isArray(result.teacherLoad)).toBe(true);
    expect(typeof result.generatedAt).toBe('string');
  });

  it('returns eight weekly points per trend, oldest first, with this week last', async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    mockPrisma.pageMemorization.findMany.mockResolvedValue([
      { updatedAt: new Date(now - 1 * day) }, // this week
      { updatedAt: new Date(now - 2 * day) }, // this week
      { updatedAt: new Date(now - 10 * day) }, // last week
    ]);
    mockPrisma.user.findMany.mockImplementation(({ where }: any) => {
      // The new-joiners query is the one filtered by createdAt.
      if (where.createdAt) return Promise.resolve([{ role: 'STUDENT', createdAt: new Date(now - 3 * day) }]);
      return Promise.resolve([]);
    });
    const result = await computeAcademyHealth();
    expect(result.trends.pagesByWeek).toHaveLength(8);
    expect(result.trends.pagesByWeek[7]).toBe(2);
    expect(result.trends.pagesByWeek[6]).toBe(1);
    // 2 students today; one joined 3 days ago, so last week ended with 1.
    expect(result.trends.studentsByWeek[7]).toBe(2);
    expect(result.trends.studentsByWeek[6]).toBe(1);
    expect(result.trends.teachersByWeek).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('counts distinct students and badges earned in the last 7 days', async () => {
    mockPrisma.userBadge.findMany.mockResolvedValue([{ userId: 'a' }, { userId: 'a' }, { userId: 'b' }]);
    const result = await computeAcademyHealth();
    expect(result.milestonesThisWeek).toEqual({ students: 2, badges: 3 });
  });

  it('is 0% adherence, not NaN, when there is no revision history yet', async () => {
    mockPrisma.revisionSchedule.count.mockResolvedValue(0);
    const result = await computeAcademyHealth();
    expect(result.revisionAdherencePct).toBe(0);
  });

  it('is 0% completion, not NaN, when there are no session records yet', async () => {
    mockPrisma.sessionRecord.findMany.mockResolvedValue([]);
    const result = await computeAcademyHealth();
    expect(result.completionRatePct).toBe(0);
  });

  it('does not count a student with zero grades and no ACCEPTED appointment as at-risk (regression: 1 student, 0 grades used to → 100% at-risk)', async () => {
    // totalStudents includes a never-approved/never-assigned student who has
    // zero grades — but with no ACCEPTED appointments anywhere, nobody is
    // "enrolled", so atRiskCount must stay 0.
    mockPrisma.user.count.mockResolvedValue(1);
    mockPrisma.appointment.findMany.mockResolvedValue([]);
    // Guards against regressing to the old, unscoped query shape: the buggy
    // implementation queried `{ role: 'STUDENT', deletedAt: null }` with no
    // id filter and would have picked up this student directly.
    mockPrisma.user.findMany.mockImplementation(({ where }: any) => {
      if (where.role === 'TEACHER') return Promise.resolve([]);
      if (where.role === 'STUDENT' && !where.id) {
        return Promise.resolve([{ id: 'unenrolled-student' }]);
      }
      return Promise.resolve([]);
    });

    const result = await computeAcademyHealth();
    expect(result.totalStudents).toBe(1);
    expect(result.atRiskCount).toBe(0);
  });

  it('counts an enrolled student with a grade gap as at-risk, but not an enrolled student with a recent grade (positive scoping path)', async () => {
    mockPrisma.user.count.mockResolvedValue(2);
    mockPrisma.appointment.findMany.mockResolvedValue([
      { studentId: 'at-risk-student' },
      { studentId: 'safe-student' },
    ]);
    mockPrisma.user.findMany.mockImplementation(({ where }: any) => {
      if (where.role === 'TEACHER') return Promise.resolve([]);
      if (where.role === 'STUDENT' && where.id) {
        return Promise.resolve([{ id: 'at-risk-student' }, { id: 'safe-student' }]);
      }
      return Promise.resolve([]);
    });
    const recentGradeDate = new Date();
    mockPrisma.grade.groupBy.mockResolvedValue([{ studentId: 'safe-student', _max: { createdAt: recentGradeDate } }]);
    mockPrisma.sessionRecord.findMany.mockImplementation(({ where }: any) => {
      if (where.studentId) return Promise.resolve([]); // no session history for either student
      return Promise.resolve([]); // computeAcademyHealth's own weekly completion-rate query
    });

    const result = await computeAcademyHealth();
    expect(result.atRiskCount).toBe(1);
  });
});

jest.mock('../../lib/redis', () => ({ cacheGet: jest.fn(), cacheSet: jest.fn() }));
import { cacheGet, cacheSet } from '../../lib/redis';
import { getAcademyHealth } from '../academy-health.service';

const mockCacheGet = cacheGet as jest.Mock;
const mockCacheSet = cacheSet as jest.Mock;

describe('getAcademyHealth (cache-aside)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.sessionRecord.findMany.mockResolvedValue([]);
    mockPrisma.pageMemorization.count.mockResolvedValue(0);
    mockPrisma.revisionSchedule.count.mockResolvedValue(0);
    mockPrisma.streak.findMany.mockResolvedValue([]);
    mockPrisma.grade.groupBy.mockResolvedValue([]);
  });

  it('returns the cached value without touching Prisma on a cache hit', async () => {
    const cached = { totalStudents: 99, generatedAt: 'cached' } as any;
    mockCacheGet.mockResolvedValue(cached);
    const result = await getAcademyHealth();
    expect(result).toBe(cached);
    expect(mockPrisma.user.count).not.toHaveBeenCalled();
  });

  it('computes fresh and writes the cache on a cache miss (AC9.2)', async () => {
    mockCacheGet.mockResolvedValue(null);
    const result = await getAcademyHealth();
    expect(result.totalStudents).toBe(0);
    expect(mockCacheSet).toHaveBeenCalledWith('academy-health:v2', expect.any(Object), 3600);
  });
});
