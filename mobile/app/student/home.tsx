import React, { useCallback, useEffect } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { RADIUS, SHADOWS, SPACING } from '@/constants/theme';
import { useAuthStore } from '@/src/auth/store';
import { useAppointments } from '@/src/hooks/useAppointments';
import { useGrades } from '@/src/hooks/useGrades';
import { useMemorization } from '@/src/hooks/useMemorization';
import { useMushafPages } from '@/src/hooks/useMushafPages';
import { useRevisionQueue } from '@/src/hooks/useRevisionQueue';
import type { RevisionBand } from '@/src/api/revisionQueue';
import { useMessages } from '@/src/hooks/useMessages';
import {
  AppCard,
  Avatar,
  IconButton,
  MetricTile,
  ProgressBar,
  SectionHeader,
  StatusPill,
} from '@/src/components/design';
import { RoleShell } from '@/src/components/RoleShell';
import type { Appointment, Grade } from '@/src/api';
import { useTheme, type ThemeColors } from '@/src/hooks/useTheme';

function gradeNumeric(grade: string): number {
  const n = parseFloat(grade);
  return Number.isNaN(n) ? 0 : n;
}

function getStatusTone(status?: string): 'success' | 'warning' | 'error' | 'neutral' {
  const normalized = status?.toUpperCase();
  if (normalized === 'ACCEPTED' || normalized === 'APPROVED') return 'success';
  if (normalized === 'REJECTED') return 'error';
  if (normalized === 'PENDING' || normalized === 'REQUESTED') return 'warning';
  return 'neutral';
}

function localizedStatus(status: string | undefined, isAr: boolean): string {
  const normalized = status?.toUpperCase();
  if (normalized === 'ACCEPTED') return isAr ? 'مقبول' : 'Accepted';
  if (normalized === 'REJECTED') return isAr ? 'مرفوض' : 'Rejected';
  if (normalized === 'PENDING' || normalized === 'REQUESTED') return isAr ? 'بانتظار' : 'Pending';
  return status ?? '';
}

function formatDate(dateStr: string | undefined, lang: string): string {
  if (!dateStr) return '';
  try {
    return new Date(dateStr).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function sortAppointments(a: Appointment, b: Appointment): number {
  const aDate = `${a.requestedDate ?? ''}T${a.requestedTime ?? '00:00'}`;
  const bDate = `${b.requestedDate ?? ''}T${b.requestedTime ?? '00:00'}`;
  return new Date(aDate).getTime() - new Date(bDate).getTime();
}

export default function StudentHomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { colors: COLORS } = useTheme();
  const styles = createStyles(COLORS);

  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const { progress, surahs, isLoading: isLoadingProgress, fetchProgress } = useMemorization();
  // Pages-memorized is THE hifz headline number (F1 / AC1.3) — one source of truth.
  const { progress: pagesProgress } = useMushafPages();
  // Today's Sabaq/Sabqi/Manzil queue (F3) — computed server-side, zero manual scheduling.
  const { items: revisionItems, markReviewed } = useRevisionQueue();
  const bandLabel = (band: RevisionBand) =>
    band === 'SABAQ'
      ? t('bandSabaq')
      : band === 'SABQI'
        ? t('bandSabqi')
        : band === 'MANZIL'
          ? t('bandManzil')
          : t('bandOverride');
  const { unreadCount, fetchMessages } = useMessages();
  const { appointments, isLoading: isLoadingAppointments, fetchAppointments } = useAppointments();
  const { grades, isLoading: isLoadingGrades, fetchGrades } = useGrades();

  useEffect(() => {
    fetchProgress();
    fetchAppointments();
    fetchGrades();
    fetchMessages();
  }, [fetchProgress, fetchAppointments, fetchGrades, fetchMessages]);

  // Refreshes the data only. loadSession() re-runs the app-start restore, which
  // signs a signed-in user out: it clears the user while biometrics are enabled,
  // and it throws the session away when the request fails.
  const onRefresh = useCallback(() => {
    fetchProgress();
    fetchAppointments();
    fetchGrades();
    fetchMessages();
  }, [fetchProgress, fetchAppointments, fetchGrades, fetchMessages]);

  const handleLogout = async () => {
    await logout();
    router.replace('/');
  };

  const activeEntry = progress.find((entry) => {
    const surah = surahs.find((candidate) => candidate.id === entry.surahId);
    return surah && entry.memorizedAyahs > 0 && entry.memorizedAyahs < surah.ayahCount;
  });
  const activeSurah = activeEntry ? surahs.find((candidate) => candidate.id === activeEntry.surahId) : surahs[0];
  const activePercent =
    activeSurah && activeEntry ? Math.round((activeEntry.memorizedAyahs / activeSurah.ayahCount) * 100) : 0;
  const activeLabel = activeSurah
    ? isAr
      ? activeSurah.nameAr
      : activeSurah.nameEn
    : isAr
      ? 'ابدأ الحفظ'
      : 'Start memorizing';

  const acceptedAppointments = appointments.filter((item) => item.status?.toUpperCase() === 'ACCEPTED');
  const nextSession = [...acceptedAppointments].sort(sortAppointments)[0];
  const pendingAppointments = appointments.filter((item) => {
    const status = item.status?.toUpperCase();
    return status === 'PENDING' || status === 'REQUESTED';
  });
  const teacher = user?.assignedTeacher ?? nextSession?.teacher ?? acceptedAppointments[0]?.teacher ?? null;
  const teacherName = teacher ? `${teacher.firstName} ${teacher.lastName}`.trim() : '';
  const recentGrades: Grade[] = [...grades]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 2);
  const averageGrade =
    grades.length > 0
      ? Math.round(grades.reduce((sum, grade) => sum + gradeNumeric(grade.grade), 0) / grades.length)
      : null;

  const isRefreshing = isLoadingProgress || isLoadingAppointments || isLoadingGrades;

  const quickActions = [
    {
      id: 'session',
      icon: 'calendar-outline' as const,
      title: isAr ? 'حجز موعد' : 'Book session',
      subtitle: isAr ? 'تقويم المعلم' : 'Teacher calendar',
      route: '/student/appointments',
      tone: 'primary',
    },
    {
      id: 'record',
      icon: 'mic-outline' as const,
      title: isAr ? 'تسجيل' : 'Record',
      subtitle: isAr ? 'إرسال تلاوة' : 'Submit recitation',
      route: '/student/recordings',
      tone: 'gold',
    },
    {
      id: 'grades',
      icon: 'bar-chart-outline' as const,
      title: isAr ? 'الدرجات' : 'Grades',
      subtitle: isAr ? 'آخر الملاحظات' : 'Latest feedback',
      route: '/student/grades',
      tone: 'info',
    },
    {
      id: 'reports',
      icon: 'document-text-outline' as const,
      title: isAr ? 'التقارير' : 'Reports',
      subtitle: isAr ? 'تقارير المعلم' : 'Teacher reports',
      route: '/student/reports',
      tone: 'danger',
    },
    {
      id: 'revisions',
      icon: 'book-outline' as const,
      title: isAr ? 'المراجعات' : 'Revisions',
      subtitle: isAr ? 'جدول المراجعة' : 'Revision schedule',
      route: '/student/revisions',
      tone: 'info',
    },
    {
      id: 'plans',
      icon: 'map-outline' as const,
      title: isAr ? 'خطط الحفظ' : 'Plans',
      subtitle: isAr ? 'وتيرة التقدم' : 'Pace & progress',
      route: '/student/plans',
      tone: 'primary',
    },
    {
      id: 'ijazahs',
      icon: 'ribbon-outline' as const,
      title: isAr ? 'الإجازات' : 'Ijazahs',
      subtitle: isAr ? 'سندك الموثق' : 'Your certified sanad',
      route: '/student/ijazahs',
      tone: 'gold',
    },
  ];

  return (
    <RoleShell role="student" active="home">
      <View style={[styles.screen, { backgroundColor: COLORS.background }]} testID="student-home.screen">
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, { paddingTop: insets.top + SPACING.lg }]}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={COLORS.primary} />}
        >
          <View style={styles.topRow}>
            <View>
              <Text style={styles.eyebrow}>{isAr ? 'لوحة الطالب' : 'Student dashboard'}</Text>
              <Text style={styles.title}>
                {user?.firstName ? t('salamGreeting', { name: user.firstName }) : t('adminHomeWelcome')}
              </Text>
            </View>
            <View style={styles.headerActions}>
              <View>
                <TouchableOpacity
                  onPress={() => router.push('/notifications')}
                  style={{ marginEnd: SPACING.md }}
                  testID="student-home.notifications"
                >
                  <Ionicons name="notifications-outline" size={22} color="#FFFFFF" />
                </TouchableOpacity>
                <IconButton
                  colors={COLORS}
                  icon="chatbubble-outline"
                  accessibilityLabel={isAr ? 'الرسائل' : 'Messages'}
                  onPress={() => router.push('/messages')}
                  testID="student-home.messages"
                />
                {unreadCount > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                  </View>
                ) : null}
              </View>
              <IconButton
                colors={COLORS}
                icon="shield-checkmark-outline"
                tone="ghost"
                accessibilityLabel={isAr ? 'الحساب والخصوصية' : 'Account & Privacy'}
                onPress={() => router.push('/account')}
                style={styles.logoutButton}
                testID="student-home.account"
              />
              <IconButton
                colors={COLORS}
                icon="log-out-outline"
                tone="ghost"
                accessibilityLabel={isAr ? 'تسجيل الخروج' : 'Log out'}
                onPress={handleLogout}
                style={styles.logoutButton}
                testID="student-home.logout"
              />
            </View>
          </View>

          <View style={styles.hero}>
            <View style={styles.heroText}>
              <Text style={styles.heroKicker}>{isAr ? 'اليوم' : 'Today'}</Text>
              <Text style={styles.heroTitle}>
                {nextSession
                  ? isAr
                    ? `جلسة المراجعة ${nextSession.requestedTime ?? ''}`
                    : `Review at ${nextSession.requestedTime ?? ''}`
                  : isAr
                    ? 'لا توجد جلسة اليوم'
                    : 'No session booked'}
              </Text>
              <Text style={styles.heroSubtitle}>
                {nextSession
                  ? `${formatDate(nextSession.requestedDate, i18n.language)} - ${nextSession.durationMinutes ?? 30} ${
                      isAr ? 'دقيقة' : 'min'
                    }`
                  : isAr
                    ? 'ابدأ بتسجيل تلاوتك أو احجز موعداً'
                    : 'Record your recitation or book a session'}
              </Text>
            </View>
            <View style={styles.progressRing}>
              <Text style={styles.progressValue}>{pagesProgress.pct}%</Text>
            </View>
          </View>

          <AppCard colors={COLORS} style={styles.currentCard}>
            <View style={styles.currentIcon}>
              <Ionicons name="book-outline" size={24} color={COLORS.primary} />
            </View>
            <View style={styles.currentInfo}>
              <Text style={styles.cardLabel}>{isAr ? 'الحفظ الحالي' : 'Current memorization'}</Text>
              <Text style={styles.currentTitle}>{activeLabel}</Text>
              <Text style={styles.currentMeta}>
                {activeEntry && activeSurah
                  ? `${activeEntry.memorizedAyahs} / ${activeSurah.ayahCount} ${isAr ? 'آية' : 'ayahs'}`
                  : isAr
                    ? 'ابدأ أول سورة'
                    : 'Start your first surah'}
              </Text>
              <ProgressBar colors={COLORS} percent={activePercent} />
            </View>
          </AppCard>

          {/* F3: today's self-running revision queue */}
          <AppCard colors={COLORS} style={{ gap: SPACING.sm }}>
            <Text style={styles.cardLabel}>{t('todaysRevision')}</Text>
            {revisionItems.length === 0 ? (
              <Text style={styles.rowMeta}>{t('revisionAllDone')}</Text>
            ) : (
              revisionItems.slice(0, 5).map((item, idx) => (
                <View
                  key={`${item.page ?? 's' + item.surahId}-${idx}`}
                  style={{ flexDirection: isAr ? 'row-reverse' : 'row', alignItems: 'center', gap: SPACING.sm }}
                >
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={
                      item.page != null ? `${t('pageNumber')} ${item.page}` : `${t('surah')} ${item.surahId}`
                    }
                    style={{ flex: 1 }}
                    onPress={() =>
                      item.page != null &&
                      router.push({ pathname: '/student/mushaf', params: { page: String(item.page) } })
                    }
                    testID={`student-home.revision-item.${idx}`}
                  >
                    <Text style={styles.rowTitle}>
                      {item.page != null ? `${t('pageNumber')} ${item.page}` : `${t('surah')} ${item.surahId}`}
                      {'  '}
                      <Text style={[styles.rowMeta, { color: COLORS.primary }]}>{bandLabel(item.band)}</Text>
                    </Text>
                  </TouchableOpacity>
                  {item.page != null && (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t('markReviewed')}
                      onPress={() => markReviewed(item.page!)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      testID={`student-home.revision-mark.${idx}`}
                    >
                      <Ionicons name="checkmark-circle-outline" size={24} color={COLORS.primary} />
                    </TouchableOpacity>
                  )}
                </View>
              ))
            )}
          </AppCard>

          <View style={styles.metricsRow}>
            <MetricTile
              colors={COLORS}
              value={`${pagesProgress.memorized}/604`}
              label={isAr ? 'صفحة محفوظة' : 'Pages memorized'}
            />
            <MetricTile colors={COLORS} value={averageGrade ?? '-'} label={isAr ? 'المتوسط' : 'Average'} tone="gold" />
            <MetricTile
              colors={COLORS}
              value={pendingAppointments.length}
              label={isAr ? 'بانتظار' : 'Pending'}
              tone="warning"
            />
          </View>

          <View style={styles.quickGrid}>
            {quickActions.map((action, index) => (
              <TouchableOpacity
                key={action.id}
                activeOpacity={0.85}
                style={styles.actionTile}
                onPress={() => router.push(action.route as any)}
                testID={`student-home.quick-action.${index}`}
              >
                <View
                  style={[
                    styles.actionIcon,
                    action.tone === 'gold' && styles.actionIconGold,
                    action.tone === 'info' && styles.actionIconInfo,
                    action.tone === 'danger' && styles.actionIconDanger,
                  ]}
                >
                  <Ionicons
                    name={action.icon}
                    size={23}
                    color={
                      action.tone === 'gold'
                        ? COLORS.warning
                        : action.tone === 'info'
                          ? COLORS.info
                          : action.tone === 'danger'
                            ? COLORS.error
                            : COLORS.primary
                    }
                  />
                </View>
                <Text style={styles.actionTitle}>{action.title}</Text>
                <Text style={styles.actionSubtitle}>{action.subtitle}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <SectionHeader title={isAr ? 'معلمك' : 'Your teacher'} colors={COLORS} />
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.push(teacherName ? '/messages' : '/student/teacher-change')}
            testID="student-home.teacher-card"
          >
            <AppCard colors={COLORS} style={styles.teacherCard}>
              {teacherName ? <Avatar colors={COLORS} label={teacherName} /> : <View style={styles.emptyAvatar} />}
              <View style={styles.teacherInfo}>
                <Text style={styles.teacherName}>
                  {teacherName || (isAr ? 'لم يتم تعيين معلم' : 'No teacher assigned')}
                </Text>
                <Text style={styles.teacherMeta}>
                  {teacherName
                    ? unreadCount > 0
                      ? isAr
                        ? `${unreadCount} رسائل غير مقروءة`
                        : `${unreadCount} unread messages`
                      : isAr
                        ? 'جاهز للمراسلة'
                        : 'Ready to message'
                    : isAr
                      ? 'اطلب تعيين معلم'
                      : 'Request teacher assignment'}
                </Text>
              </View>
              <IconButton
                colors={COLORS}
                icon={teacherName ? 'arrow-forward-outline' : 'person-add-outline'}
                tone="primary"
                accessibilityLabel={
                  teacherName ? (isAr ? 'فتح الرسائل' : 'Open messages') : isAr ? 'طلب معلم' : 'Request teacher'
                }
                onPress={() => router.push(teacherName ? '/messages' : '/student/teacher-change')}
                size={38}
                testID="student-home.teacher-action"
              />
            </AppCard>
          </TouchableOpacity>

          <SectionHeader
            title={isAr ? 'الدرجات الأخيرة' : 'Recent grades'}
            actionLabel={isAr ? 'عرض الكل' : 'View all'}
            onActionPress={() => router.push('/student/grades')}
            colors={COLORS}
            testID="student-home.grades-view-all"
          />
          {recentGrades.length > 0 ? (
            <View style={styles.listStack}>
              {recentGrades.map((grade) => (
                <AppCard key={grade.id} colors={COLORS} style={styles.gradeRow}>
                  <View style={styles.gradeInfo}>
                    <Text style={styles.rowTitle}>
                      {grade.surah
                        ? isAr
                          ? grade.surah.nameAr
                          : grade.surah.nameEn
                        : isAr
                          ? 'تلاوة عامة'
                          : 'Overall Recital'}
                    </Text>
                    <Text style={styles.rowMeta}>{formatDate(grade.createdAt, i18n.language)}</Text>
                  </View>
                  <StatusPill
                    colors={COLORS}
                    label={grade.grade}
                    status={gradeNumeric(grade.grade) >= 75 ? 'success' : 'warning'}
                  />
                </AppCard>
              ))}
            </View>
          ) : (
            <AppCard colors={COLORS}>
              <Text style={styles.emptyLine}>{isAr ? 'لا توجد درجات بعد' : 'No grades yet'}</Text>
            </AppCard>
          )}

          <SectionHeader title={isAr ? 'المواعيد القادمة' : 'Upcoming sessions'} colors={COLORS} />
          <AppCard colors={COLORS} style={styles.sessionCard}>
            <View style={styles.sessionIcon}>
              <Ionicons name="calendar-outline" size={24} color={COLORS.primary} />
            </View>
            <View style={styles.sessionInfo}>
              <Text style={styles.rowTitle}>
                {nextSession ? (isAr ? 'جلسة مراجعة' : 'Review session') : isAr ? 'لا توجد جلسات' : 'No sessions'}
              </Text>
              <Text style={styles.rowMeta}>
                {nextSession
                  ? `${formatDate(nextSession.requestedDate, i18n.language)} - ${nextSession.requestedTime ?? ''}`
                  : isAr
                    ? 'احجز موعدك القادم'
                    : 'Book your next appointment'}
              </Text>
            </View>
            {nextSession ? (
              <StatusPill
                colors={COLORS}
                label={localizedStatus(nextSession.status, isAr)}
                status={getStatusTone(nextSession.status)}
              />
            ) : null}
          </AppCard>
          <SectionHeader colors={COLORS} title={isAr ? 'المصحف' : 'Mushaf'} />
          <TouchableOpacity
            style={[styles.quickCard, { backgroundColor: COLORS.surface, alignItems: 'center' }]}
            onPress={() => router.push('/student/mushaf')}
            testID="student-home.mushaf-cta"
          >
            <Ionicons name="book-outline" size={28} color={COLORS.primary} />
            <Text style={[styles.rowTitle, { marginTop: SPACING.xs }]}>{isAr ? 'قارئ المصحف' : 'Mushaf reader'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    </RoleShell>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    screen: {
      flex: 1,
    },
    quickCard: {
      borderRadius: RADIUS.md,
      padding: SPACING.md,
      marginBottom: SPACING.md,
      borderWidth: 1,
      borderColor: COLORS.borderSubtle,
    },

    content: {
      paddingHorizontal: SPACING.lg,
      paddingBottom: SPACING['3xl'],
      gap: SPACING.lg,
    },
    topRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.md,
    },
    eyebrow: {
      color: COLORS.primary,
      fontSize: 12,
      fontWeight: '800',
      marginBottom: 3,
    },
    title: {
      color: COLORS.textPrimary,
      fontSize: 26,
      fontWeight: '800',
      lineHeight: 32,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
    },
    logoutButton: {
      backgroundColor: COLORS.primary,
    },
    badge: {
      position: 'absolute',
      top: -4,
      right: -4,
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: COLORS.error,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    badgeText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '800',
    },
    hero: {
      backgroundColor: COLORS.primary,
      borderRadius: RADIUS['2xl'],
      padding: SPACING.xl,
      minHeight: 128,
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.lg,
      ...SHADOWS.md,
    },
    heroText: {
      flex: 1,
    },
    heroKicker: {
      color: 'rgba(255,255,255,0.78)',
      fontSize: 12,
      fontWeight: '700',
      marginBottom: SPACING.xs,
    },
    heroTitle: {
      color: '#FFFFFF',
      fontSize: 21,
      fontWeight: '800',
      lineHeight: 27,
    },
    heroSubtitle: {
      color: 'rgba(255,255,255,0.78)',
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 18,
      marginTop: SPACING.xs,
    },
    progressRing: {
      width: 64,
      height: 64,
      borderRadius: 32,
      borderWidth: 8,
      borderColor: COLORS.gold,
      backgroundColor: 'rgba(255,255,255,0.14)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    progressValue: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '800',
    },
    currentCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
    },
    currentIcon: {
      width: 48,
      height: 48,
      borderRadius: RADIUS.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: COLORS.primaryMuted,
    },
    currentInfo: {
      flex: 1,
      gap: 3,
    },
    cardLabel: {
      color: COLORS.textSecondary,
      fontSize: 11,
      fontWeight: '800',
    },
    currentTitle: {
      color: COLORS.textPrimary,
      fontSize: 18,
      fontWeight: '800',
    },
    currentMeta: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
      marginBottom: SPACING.xs,
    },
    metricsRow: {
      flexDirection: 'row',
      gap: SPACING.md,
    },
    quickGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: SPACING.md,
    },
    actionTile: {
      width: '47.8%',
      minHeight: 106,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.borderSubtle,
      padding: SPACING.lg,
      justifyContent: 'center',
      ...SHADOWS.sm,
    },
    actionIcon: {
      width: 36,
      height: 36,
      borderRadius: RADIUS.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: COLORS.primaryMuted,
      marginBottom: SPACING.sm,
    },
    actionIconGold: {
      backgroundColor: COLORS.goldMuted,
    },
    actionIconInfo: {
      backgroundColor: COLORS.infoLight,
    },
    actionIconDanger: {
      backgroundColor: COLORS.errorLight,
    },
    actionTitle: {
      color: COLORS.textPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    actionSubtitle: {
      color: COLORS.textSecondary,
      fontSize: 11,
      fontWeight: '600',
      marginTop: 2,
    },
    teacherCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
    },
    emptyAvatar: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: COLORS.primaryMuted,
    },
    teacherInfo: {
      flex: 1,
    },
    teacherName: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '800',
    },
    teacherMeta: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 2,
    },
    listStack: {
      gap: SPACING.md,
    },
    gradeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
    },
    gradeInfo: {
      flex: 1,
    },
    rowTitle: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '800',
    },
    rowMeta: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 3,
    },
    emptyLine: {
      color: COLORS.textSecondary,
      fontSize: 13,
      fontWeight: '600',
      textAlign: 'center',
    },
    sessionCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
    },
    sessionIcon: {
      width: 44,
      height: 44,
      borderRadius: RADIUS.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: COLORS.primaryMuted,
    },
    sessionInfo: {
      flex: 1,
    },
  });
