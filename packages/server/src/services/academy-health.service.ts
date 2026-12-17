import { prisma } from '../prisma/client';
import { cacheGet, cacheSet } from '../lib/redis';
import { CONSECUTIVE_MISSED_THRESHOLD, STREAK_BROKEN_WINDOW_DAYS, GRADE_GAP_THRESHOLD_DAYS } from './roster.service';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
// v2: adds trends and milestonesThisWeek, so pre-v2 cached results aren't served.
const CACHE_KEY = 'academy-health:v2';
const CACHE_TTL_SECONDS = 3600; // 1h, per spec

export interface AcademyHealthMetrics {
  totalStudents: number;
  activeThisWeek: number;
  activeRatePct: number;
  pagesMemorizedThisWeek: number;
  revisionAdherencePct: number;
  atRiskCount: number;
  teacherLoad: { teacherId: string; firstName: string; lastName: string; activeStudents: number }[];
  completionRatePct: number;
  /** Eight weekly points, oldest first, the last one ending now. */
  trends: {
    /** Students on the books at the end of each week. */
    studentsByWeek: number[];
    /** Teachers on the books at the end of each week. */
    teachersByWeek: number[];
    /** Pages reaching MEMORIZED or SOLID during each week. */
    pagesByWeek: number[];
  };
  /** Badges students earned in the last 7 days. */
  milestonesThisWeek: { students: number; badges: number };
  generatedAt: string;
}

export const TREND_WEEKS = 8;

function pct(numerator: number, denominator: number): number {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
}

/** Academy-wide at-risk count — same 3 signals and same thresholds (imported
 *  from roster.service.ts, the source of truth) as that module's per-teacher
 *  getRosterHealth, computed directly here since that function is scoped to
 *  one teacher's roster and re-querying per teacher would be N+1.
 *
 *  Only students with at least one ACCEPTED appointment are considered
 *  "enrolled" — matching what "actively taught" means everywhere else in
 *  this codebase (see getRosterHealth). Without this scoping, a student who
 *  was never approved/assigned a teacher and has zero activity gets flagged
 *  at-risk purely because they have no history to compare against. */
async function countAtRiskStudents(): Promise<number> {
  const acceptedAppointments = await prisma.appointment.findMany({
    where: { status: 'ACCEPTED' },
    select: { studentId: true },
    distinct: ['studentId'],
  });
  if (acceptedAppointments.length === 0) return 0;
  const enrolledStudentIds = acceptedAppointments.map((a) => a.studentId);

  // Safety net: deleteUser() soft-deletes (anonymizes) a User row without
  // touching their appointments, so an ACCEPTED appointment row can outlive
  // its student. Re-scope to currently-active STUDENT rows before counting.
  const students = await prisma.user.findMany({
    where: { id: { in: enrolledStudentIds }, role: 'STUDENT', deletedAt: null },
    select: { id: true },
  });
  if (students.length === 0) return 0;
  const studentIds = students.map((s) => s.id);

  const now = Date.now();
  const streakWindowStart = new Date(now - STREAK_BROKEN_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const gradeGapStart = new Date(now - GRADE_GAP_THRESHOLD_DAYS * 24 * 60 * 60 * 1000);

  const [streaks, latestGrades, recentSessions] = await Promise.all([
    prisma.streak.findMany({ where: { userId: { in: studentIds } } }),
    prisma.grade.groupBy({ by: ['studentId'], where: { studentId: { in: studentIds } }, _max: { createdAt: true } }),
    prisma.sessionRecord.findMany({
      where: { studentId: { in: studentIds } },
      orderBy: { recordedAt: 'desc' },
      select: { studentId: true, status: true },
    }),
  ]);

  const streakByStudent = new Map(streaks.map((s) => [s.userId, s]));
  const latestGradeByStudent = new Map(latestGrades.map((g) => [g.studentId, g._max.createdAt]));
  const recentByStudent = new Map<string, string[]>();
  for (const rec of recentSessions) {
    const list = recentByStudent.get(rec.studentId) ?? [];
    if (list.length < CONSECUTIVE_MISSED_THRESHOLD) list.push(rec.status);
    recentByStudent.set(rec.studentId, list);
  }

  let atRisk = 0;
  for (const id of studentIds) {
    const recent = recentByStudent.get(id) ?? [];
    const missedSessions = recent.length === CONSECUTIVE_MISSED_THRESHOLD && recent.every((s) => s === 'ABSENT');
    const streak = streakByStudent.get(id);
    const streakBroken =
      !!streak && streak.currentStreak === 0 && streak.longestStreak > 0 && streak.lastActiveDate >= streakWindowStart;
    const lastGradeAt = latestGradeByStudent.get(id);
    const gradeGap = !lastGradeAt || lastGradeAt < gradeGapStart;
    if (missedSessions || streakBroken || gradeGap) atRisk++;
  }
  return atRisk;
}

/** Weekly series for the admin home's small trend charts. One query per
 *  source over the 8-week window, bucketed here, rather than 8 counts each. */
async function computeWeeklyTrends(
  now: Date,
  totals: { students: number; teachers: number }
): Promise<AcademyHealthMetrics['trends']> {
  const windowStart = new Date(now.getTime() - TREND_WEEKS * SEVEN_DAYS_MS);
  const [pageRows, newUsers] = await Promise.all([
    prisma.pageMemorization.findMany({
      where: { status: { in: ['MEMORIZED', 'SOLID'] }, updatedAt: { gte: windowStart } },
      select: { updatedAt: true },
    }),
    prisma.user.findMany({
      where: { role: { in: ['STUDENT', 'TEACHER'] }, deletedAt: null, createdAt: { gt: windowStart } },
      select: { role: true, createdAt: true },
    }),
  ]);

  const weekIndex = (at: Date) => TREND_WEEKS - 1 - Math.floor((now.getTime() - at.getTime()) / SEVEN_DAYS_MS);
  const pagesByWeek = new Array<number>(TREND_WEEKS).fill(0);
  for (const row of pageRows ?? []) {
    const i = weekIndex(new Date(row.updatedAt));
    if (i >= 0 && i < TREND_WEEKS) pagesByWeek[i]++;
  }

  // Head count at the end of week i = today's total minus everyone who
  // joined after that week ended.
  const headCount = (role: string, total: number) =>
    Array.from({ length: TREND_WEEKS }, (_, i) => {
      const weekEnd = now.getTime() - (TREND_WEEKS - 1 - i) * SEVEN_DAYS_MS;
      const joinedLater = (newUsers ?? []).filter(
        (u) => u.role === role && new Date(u.createdAt).getTime() > weekEnd
      ).length;
      return Math.max(0, total - joinedLater);
    });

  return {
    studentsByWeek: headCount('STUDENT', totals.students),
    teachersByWeek: headCount('TEACHER', totals.teachers),
    pagesByWeek,
  };
}

async function countMilestonesThisWeek(since7d: Date): Promise<AcademyHealthMetrics['milestonesThisWeek']> {
  const rows = await prisma.userBadge.findMany({
    where: { earnedAt: { gte: since7d }, user: { role: 'STUDENT', deletedAt: null } },
    select: { userId: true },
  });
  return { students: new Set((rows ?? []).map((r) => r.userId)).size, badges: (rows ?? []).length };
}

export async function computeAcademyHealth(): Promise<AcademyHealthMetrics> {
  const now = new Date();
  const since7d = new Date(now.getTime() - SEVEN_DAYS_MS);

  const [
    totalStudents,
    activeThisWeek,
    pagesMemorizedThisWeek,
    completedRevisions,
    missedRevisions,
    atRiskCount,
    teachers,
    weekSessionRecords,
  ] = await Promise.all([
    prisma.user.count({ where: { role: 'STUDENT', deletedAt: null } }),
    prisma.user.count({
      where: {
        role: 'STUDENT',
        deletedAt: null,
        OR: [
          { revisionSchedules: { some: { notedAt: { gte: since7d } } } },
          { gradesReceived: { some: { createdAt: { gte: since7d } } } },
          { sessionRecordsAsStudent: { some: { recordedAt: { gte: since7d } } } },
        ],
      },
    }),
    prisma.pageMemorization.count({ where: { status: { in: ['MEMORIZED', 'SOLID'] }, updatedAt: { gte: since7d } } }),
    prisma.revisionSchedule.count({ where: { status: 'COMPLETED', notedAt: { gte: since7d } } }),
    prisma.revisionSchedule.count({ where: { status: 'MISSED', notedAt: { gte: since7d } } }),
    countAtRiskStudents(),
    prisma.user.findMany({
      where: { role: 'TEACHER', deletedAt: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        appointmentsAsTeacher: { where: { status: 'ACCEPTED' }, select: { studentId: true } },
      },
    }),
    prisma.sessionRecord.findMany({ where: { recordedAt: { gte: since7d } }, select: { status: true } }),
  ]);

  const [trends, milestonesThisWeek] = await Promise.all([
    computeWeeklyTrends(now, { students: totalStudents, teachers: teachers.length }),
    countMilestonesThisWeek(since7d),
  ]);

  const presentOrLate = weekSessionRecords.filter((s) => s.status === 'PRESENT' || s.status === 'LATE').length;

  return {
    totalStudents,
    activeThisWeek,
    activeRatePct: pct(activeThisWeek, totalStudents),
    pagesMemorizedThisWeek,
    revisionAdherencePct: pct(completedRevisions, completedRevisions + missedRevisions),
    atRiskCount,
    teacherLoad: teachers.map((t) => ({
      teacherId: t.id,
      firstName: t.firstName,
      lastName: t.lastName,
      activeStudents: t.appointmentsAsTeacher.length,
    })),
    completionRatePct: pct(presentOrLate, weekSessionRecords.length),
    trends,
    milestonesThisWeek,
    generatedAt: now.toISOString(),
  };
}

export async function getAcademyHealth(): Promise<AcademyHealthMetrics> {
  const cached = await cacheGet<AcademyHealthMetrics>(CACHE_KEY);
  if (cached) return cached;
  const fresh = await computeAcademyHealth();
  await cacheSet(CACHE_KEY, fresh, CACHE_TTL_SECONDS);
  return fresh;
}
