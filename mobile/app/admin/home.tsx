import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { RADIUS, SPACING } from '@/constants/theme';
import { apiClient } from '@/src/api';
import { parentsApi, type ParentLink } from '@/src/api/parents';
import { academyHealthApi, type AcademyHealthMetrics } from '@/src/api/academyHealth';
import { useAuthStore } from '@/src/auth/store';
import { useMessages } from '@/src/hooks/useMessages';
import { useTeacherChange } from '@/src/hooks/useTeacherChange';
import { Avatar, IconButton, ProgressBar } from '@/src/components/design';
import { AppText } from '@/src/components/AppText';
import { SkeletonCard } from '@/src/components/SkeletonCard';
import { RoleShell } from '@/src/components/RoleShell';
import { useIsRTL } from '@/src/i18n/useIsRTL';
import { useTheme, type ThemeColors } from '@/src/hooks/useTheme';
import { useResponsive, DESKTOP_CONTENT_MAX_WIDTH } from '@/src/hooks/useResponsive';

interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
}

type QueueKind = 'STUDENT_ACCOUNT' | 'PARENT_LINK' | 'TEACHER_CHANGE';

interface QueueRow {
  key: string;
  id: string;
  kind: QueueKind;
  name: string;
  detail: string;
}

/** How many approval rows the home page shows before "See all". */
const QUEUE_PREVIEW = 5;

export default function AdminHomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation();
  const isRTL = useIsRTL();
  const logout = useAuthStore((s) => s.logout);
  const me = useAuthStore((s) => s.user);
  const { colors: COLORS } = useTheme();
  const styles = createStyles(COLORS);
  const { isDesktopWeb, isTabletUp } = useResponsive();
  // Tablet and desktop get the wide layout (greeting in the header row, KPIs
  // four across, queue beside health and shortcuts); phones get one column.
  const wide = isDesktopWeb || isTabletUp;

  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [links, setLinks] = useState<ParentLink[]>([]);
  const [health, setHealth] = useState<AcademyHealthMetrics | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [pendingLinkFailed, setPendingLinkFailed] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);
  const { unreadCount, fetchMessages } = useMessages();
  const { requests: changeRequests, fetchRequests } = useTeacherChange();

  const pendingChanges = useMemo(
    () => changeRequests.filter((request: any) => request.status === 'PENDING'),
    [changeRequests]
  );
  const stats = useMemo(
    () => ({
      students: allUsers.filter((user) => user.role === 'STUDENT').length,
      teachers: allUsers.filter((user) => user.role === 'TEACHER').length,
      pendingTeachers: allUsers.filter((user) => user.role === 'TEACHER' && user.status === 'PENDING').length,
      pending: allUsers.filter((user) => user.status === 'PENDING').length,
    }),
    [allUsers]
  );

  const loadUsers = useCallback(async () => {
    setFetchError(null);
    try {
      // /admin/users defaults to 20 per page and has no status filter, so the
      // default would silently hide pending/students/teachers past the first
      // 20 users. 100 is the server's ceiling (paginate(20, 100)); beyond that
      // this needs real paging or a server-side status filter.
      const res = await apiClient.get('/admin/users?limit=100');
      // paginatedResponse shape is { data: User[], meta } — res.data IS that
      // envelope, so the rows are res.data.data (one level, not two).
      setAllUsers(res.data?.data ?? []);
    } catch (err: any) {
      console.error('Failed to load users:', err.message);
      setFetchError(t('loadFailed'));
    }
  }, [t]);

  const loadPendingLinks = useCallback(async () => {
    // listLinks has no server-side status filter, so PENDING is selected here.
    try {
      const all = await parentsApi.listLinks();
      setPendingLinkFailed(false);
      setLinks(all.filter((l) => l.status === 'PENDING'));
    } catch {
      // A failed fetch is indistinguishable from "genuinely zero pending
      // links" unless tracked explicitly — surface it via the error banner
      // instead of silently reporting 0 and deflating the pending total.
      setPendingLinkFailed(true);
    }
  }, []);

  const loadHealth = useCallback(async () => {
    // Health figures are extra on this page: if they fail, the cards that
    // need them don't render, rather than showing invented zeros.
    try {
      setHealth(await academyHealthApi.get());
    } catch {
      setHealth(null);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([loadUsers(), fetchMessages(), fetchRequests(), loadPendingLinks(), loadHealth()]);
    setIsLoading(false);
  }, [loadUsers, fetchMessages, fetchRequests, loadPendingLinks, loadHealth]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const totalPending = stats.pending + pendingChanges.length + links.length;

  // Same three kinds, same wording, as the full Approvals screen — home only
  // previews the first few and links through for the rest.
  const queue: QueueRow[] = useMemo(() => {
    const userRows: QueueRow[] = allUsers
      .filter((u) => u.status === 'PENDING' && u.role === 'STUDENT')
      .map((u) => ({
        key: `STUDENT_ACCOUNT:${u.id}`,
        id: u.id,
        kind: 'STUDENT_ACCOUNT' as const,
        name: `${u.firstName} ${u.lastName}`.trim() || u.email,
        detail: t('approvalsStudentAccountSub'),
      }));
    const linkRows: QueueRow[] = links.map((l) => ({
      key: `PARENT_LINK:${l.id}`,
      id: l.id,
      kind: 'PARENT_LINK' as const,
      name: `${l.parent?.firstName ?? ''} ${l.parent?.lastName ?? ''}`.trim() || l.parentId,
      detail: `${t('approvalsParentLinkSub')} ${`${l.student?.firstName ?? ''} ${l.student?.lastName ?? ''}`.trim()}`,
    }));
    const changeRows: QueueRow[] = pendingChanges.map((r: any) => ({
      key: `TEACHER_CHANGE:${r.id}`,
      id: r.id,
      kind: 'TEACHER_CHANGE' as const,
      name: `${r.student?.firstName ?? ''} ${r.student?.lastName ?? ''}`.trim(),
      detail: t('adminHomeTeacherChangeSub'),
    }));
    return [...userRows, ...linkRows, ...changeRows];
  }, [allUsers, links, pendingChanges, t]);

  const kindLabel = (kind: QueueKind) =>
    kind === 'STUDENT_ACCOUNT'
      ? t('adminHomeKindStudent')
      : kind === 'PARENT_LINK'
        ? t('approvalsFilterParentLink')
        : t('approvalsFilterTeacherChange');

  const decide = async (row: QueueRow, action: 'APPROVE' | 'DENY') => {
    setBusyKey(row.key);
    setDecideError(null);
    try {
      if (row.kind === 'STUDENT_ACCOUNT') {
        await apiClient.put(`/admin/users/${row.id}/approve`);
        await loadUsers();
      } else {
        await parentsApi.decideLink(row.id, action);
        await loadPendingLinks();
      }
    } catch {
      // Alert.alert is a no-op on react-native-web, so failures show inline.
      setDecideError(t('approvalsDecideFailed'));
    } finally {
      setBusyKey(null);
    }
  };

  // Order matters: the e2e flow taps academy-card.2/3/4 by index.
  const quickActions: { route: string; icon: keyof typeof Ionicons.glyphMap; title: string }[] = [
    { route: '/admin/academy-health', icon: 'stats-chart-outline', title: t('academyHealth') },
    { route: '/admin/academy-profile', icon: 'business-outline', title: t('academyProfile') },
    { route: '/admin/milestones', icon: 'trophy-outline', title: t('adminHomeMilestones') },
    { route: '/admin/broadcast', icon: 'megaphone-outline', title: t('broadcast') },
    { route: '/admin/audit-logs', icon: 'document-text-outline', title: t('auditLog') },
  ];

  const kpis: { label: string; value: string; sub?: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    {
      label: t('adminHomeStudents'),
      value: String(health?.totalStudents ?? stats.students),
      sub: health ? t('adminHomeActiveThisWeek', { n: health.activeThisWeek }) : undefined,
      icon: 'school-outline',
    },
    {
      label: t('adminHomeTeachers'),
      value: String(stats.teachers),
      sub: stats.pendingTeachers > 0 ? t('adminHomeAwaitingApproval', { n: stats.pendingTeachers }) : undefined,
      icon: 'people-outline',
    },
  ];
  if (health) {
    kpis.push(
      {
        label: t('pagesMemorizedThisWeek'),
        value: String(health.pagesMemorizedThisWeek),
        sub: t('adminHomeRevisionAdherence', { n: Math.round(health.revisionAdherencePct) }),
        icon: 'book-outline',
      },
      {
        label: t('atRiskStudents'),
        value: String(health.atRiskCount),
        sub: t('adminHomeCompletion', { n: Math.round(health.completionRatePct) }),
        icon: 'alert-circle-outline',
      }
    );
  }

  // The academy greets with Salam Alikom at every hour of the day.
  const firstName = me?.firstName?.trim() ?? '';
  const greeting = firstName ? t('salamGreeting', { name: firstName }) : t('adminHomeWelcome');
  let today = '';
  try {
    today = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar' : 'en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
  } catch {
    today = new Date().toDateString();
  }

  const handleLogout = async () => {
    await logout();
    router.replace('/');
  };

  const chevron = isRTL ? 'chevron-back' : 'chevron-forward';

  const greetingBlock = (
    <View style={styles.greetingBlock}>
      <AppText variant="bodySmall" style={{ color: COLORS.textSecondary }}>
        {today}
      </AppText>
      <AppText variant={wide ? 'headlineMedium' : 'headlineSmall'} style={styles.greeting} numberOfLines={1}>
        {greeting}
      </AppText>
    </View>
  );

  const queueCard = (
    <View style={styles.card} testID="admin-home.queue">
      <View style={styles.cardHeader}>
        <AppText variant="titleLarge" style={styles.cardTitle}>
          {t('adminHomeQueueTitle')}
        </AppText>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => router.push('/admin/change-requests')}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          testID="admin-home.queue-see-all"
        >
          <AppText variant="labelLarge" style={styles.link}>
            {t('adminHomeSeeAll')}
          </AppText>
        </TouchableOpacity>
      </View>
      {isLoading && queue.length === 0 ? (
        <View style={{ padding: SPACING.lg }}>
          <SkeletonCard lines={2} />
        </View>
      ) : queue.length === 0 ? (
        <View style={styles.emptyQueue}>
          <Ionicons name="checkmark-circle-outline" size={28} color={COLORS.primary} />
          <AppText variant="bodyMedium" style={{ color: COLORS.textSecondary }}>
            {t('approvalsEmpty')}
          </AppText>
        </View>
      ) : (
        queue.slice(0, QUEUE_PREVIEW).map((row, index) => {
          const busy = busyKey === row.key;
          return (
            <View key={row.key} style={styles.queueRow}>
              <Avatar colors={COLORS} label={row.name || '?'} size={40} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <AppText variant="titleMedium" style={styles.rowName} numberOfLines={1}>
                  {row.name}
                </AppText>
                <AppText variant="bodySmall" style={{ color: COLORS.textSecondary }} numberOfLines={1}>
                  {wide ? row.detail : kindLabel(row.kind)}
                </AppText>
              </View>
              {wide ? (
                <View style={styles.kindPill}>
                  <AppText variant="bodySmall" style={styles.kindPillText}>
                    {kindLabel(row.kind)}
                  </AppText>
                </View>
              ) : null}
              {row.kind === 'TEACHER_CHANGE' ? (
                // Approving a teacher change needs a new teacher picked, so
                // that decision stays on the full Approvals screen.
                <TouchableOpacity
                  accessibilityRole="button"
                  style={styles.secondaryBtn}
                  onPress={() => router.push('/admin/change-requests')}
                  testID={`admin-home.queue-review.${index}`}
                >
                  <AppText variant="labelLarge" style={{ color: COLORS.textPrimary }}>
                    {t('adminHomeReview')}
                  </AppText>
                </TouchableOpacity>
              ) : (
                <View style={styles.rowActions}>
                  {row.kind === 'PARENT_LINK' ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`${t('approvalsDeny')} ${row.name}`}
                      disabled={busy}
                      style={[styles.secondaryBtn, busy && styles.dim]}
                      onPress={() => decide(row, 'DENY')}
                      testID={`admin-home.queue-deny.${index}`}
                    >
                      <AppText variant="labelLarge" style={{ color: COLORS.textPrimary }}>
                        {t('approvalsDeny')}
                      </AppText>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`${t('approvalsApprove')} ${row.name}`}
                    disabled={busy}
                    style={[styles.primaryBtn, busy && styles.dim]}
                    onPress={() => decide(row, 'APPROVE')}
                    testID={`admin-home.queue-approve.${index}`}
                  >
                    <AppText variant="labelLarge" style={{ color: COLORS.textOnPrimary, fontWeight: '700' }}>
                      {t('approvalsApprove')}
                    </AppText>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })
      )}
    </View>
  );

  const healthCard = health ? (
    <TouchableOpacity
      activeOpacity={0.85}
      accessibilityRole="button"
      style={styles.card}
      onPress={() => router.push('/admin/academy-health')}
      testID="admin-home.health"
    >
      <View style={styles.cardHeader}>
        <AppText variant="titleLarge" style={styles.cardTitle}>
          {t('academyHealth')}
        </AppText>
        <Ionicons name={chevron} size={18} color={COLORS.textMuted} />
      </View>
      <View style={styles.healthBody}>
        <View style={styles.healthRing}>
          <AppText variant="headlineMedium" style={{ color: COLORS.textPrimary, fontWeight: '800' }}>
            {`${Math.round(health.activeRatePct)}%`}
          </AppText>
          <AppText variant="bodySmall" style={{ color: COLORS.textSecondary, textAlign: 'center' }}>
            {t('adminHomeActiveLabel')}
          </AppText>
        </View>
        <View style={{ flex: 1, gap: SPACING.md }}>
          <View style={{ gap: SPACING.xs }}>
            <View style={styles.barLabelRow}>
              <AppText variant="bodySmall" style={{ color: COLORS.textSecondary }}>
                {t('adminHomeRevisionLabel')}
              </AppText>
              <AppText variant="bodySmall" style={styles.barValue}>
                {`${Math.round(health.revisionAdherencePct)}%`}
              </AppText>
            </View>
            <ProgressBar colors={COLORS} percent={health.revisionAdherencePct} />
          </View>
          <View style={{ gap: SPACING.xs }}>
            <View style={styles.barLabelRow}>
              <AppText variant="bodySmall" style={{ color: COLORS.textSecondary }}>
                {t('completionRate')}
              </AppText>
              <AppText variant="bodySmall" style={styles.barValue}>
                {`${Math.round(health.completionRatePct)}%`}
              </AppText>
            </View>
            <ProgressBar colors={COLORS} percent={health.completionRatePct} />
          </View>
        </View>
      </View>
    </TouchableOpacity>
  ) : null;

  const actionsCard = (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <AppText variant="titleLarge" style={styles.cardTitle}>
          {t('adminHomeQuickActions')}
        </AppText>
      </View>
      <View style={styles.actionsGrid}>
        {quickActions.map((card, index) => (
          <TouchableOpacity
            key={card.route}
            activeOpacity={0.85}
            accessibilityRole="button"
            style={styles.actionTile}
            onPress={() => router.push(card.route as never)}
            testID={`admin-home.academy-card.${index}`}
          >
            <View style={styles.actionIcon}>
              <Ionicons name={card.icon} size={20} color={COLORS.primary} />
            </View>
            <AppText variant="labelLarge" style={styles.actionLabel} numberOfLines={2}>
              {card.title}
            </AppText>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );

  const errorText = decideError ?? fetchError ?? (pendingLinkFailed ? t('loadFailed') : null);

  return (
    <RoleShell role="admin" active="home">
      <View style={[styles.screen, { backgroundColor: COLORS.background }]} testID="admin-home.screen">
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + SPACING.lg },
            isDesktopWeb && {
              maxWidth: DESKTOP_CONTENT_MAX_WIDTH,
              alignSelf: 'center' as const,
              width: '100%' as const,
            },
          ]}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refreshAll} tintColor={COLORS.primary} />}
        >
          {/* Header: avatar opens the account page; tools sit in one row. */}
          <View style={styles.header}>
            {isDesktopWeb ? null : (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t('adminHomeAccount')}
                onPress={() => router.push('/account')}
                testID="admin-home.account"
              >
                <Avatar
                  colors={COLORS}
                  label={`${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim() || 'A'}
                  size={44}
                  tone={COLORS.primary}
                />
              </TouchableOpacity>
            )}
            {wide ? greetingBlock : <View style={{ flex: 1 }} />}
            <View style={styles.headerActions}>
              {isDesktopWeb ? null : (
                <View>
                  <IconButton
                    colors={COLORS}
                    icon="chatbubble-outline"
                    accessibilityLabel={t('messages')}
                    onPress={() => router.push('/messages')}
                    testID="admin-home.messages"
                  />
                  {unreadCount > 0 ? (
                    <View style={styles.badge} pointerEvents="none">
                      <AppText variant="bodySmall" style={styles.badgeText}>
                        {unreadCount > 9 ? '9+' : String(unreadCount)}
                      </AppText>
                    </View>
                  ) : null}
                </View>
              )}
              <IconButton
                colors={COLORS}
                icon="notifications-outline"
                accessibilityLabel={t('notifications')}
                onPress={() => router.push('/notifications')}
                testID="admin-home.notifications"
              />
              <IconButton
                colors={COLORS}
                icon="settings-outline"
                accessibilityLabel={t('settings')}
                onPress={() => router.push('/admin/settings')}
                testID="admin-home.settings"
              />
              {isDesktopWeb ? null : (
                <IconButton
                  colors={COLORS}
                  icon="log-out-outline"
                  accessibilityLabel={t('logout')}
                  onPress={handleLogout}
                  testID="admin-home.logout"
                />
              )}
            </View>
          </View>
          {!wide ? greetingBlock : null}

          {errorText && !isLoading ? (
            <TouchableOpacity
              activeOpacity={0.85}
              accessibilityRole="button"
              onPress={refreshAll}
              style={styles.errorBanner}
              testID="admin-home.retry"
            >
              <AppText variant="bodyMedium" style={styles.errorText}>
                {errorText}
              </AppText>
            </TouchableOpacity>
          ) : null}

          {/* The one thing that needs the admin: pending approvals. */}
          <TouchableOpacity
            activeOpacity={0.9}
            accessibilityRole="button"
            style={[styles.hero, wide && styles.heroWide]}
            onPress={() => router.push('/admin/change-requests')}
            testID="admin-home.approvals"
          >
            {wide ? (
              <View style={styles.heroIcon}>
                <Ionicons name="checkmark-done-outline" size={26} color={COLORS.textOnPrimary} />
              </View>
            ) : null}
            <View style={{ flex: 1, gap: SPACING.sm }}>
              <AppText variant={wide ? 'headlineSmall' : 'titleLarge'} style={styles.heroTitle}>
                {t('approvalsPendingCount', { count: totalPending })}
              </AppText>
              {totalPending > 0 ? (
                <View style={styles.chipRow}>
                  {stats.pending > 0 ? (
                    <View style={styles.heroChip}>
                      <AppText variant="bodySmall" style={styles.heroChipText}>
                        {t('adminHomeChipAccounts', { n: stats.pending })}
                      </AppText>
                    </View>
                  ) : null}
                  {pendingChanges.length > 0 ? (
                    <View style={styles.heroChip}>
                      <AppText variant="bodySmall" style={styles.heroChipText}>
                        {t('adminHomeChipTeacherChanges', { n: pendingChanges.length })}
                      </AppText>
                    </View>
                  ) : null}
                  {links.length > 0 ? (
                    <View style={styles.heroChip}>
                      <AppText variant="bodySmall" style={styles.heroChipText}>
                        {t('adminHomeChipParentLinks', { n: links.length })}
                      </AppText>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <View style={styles.heroButton}>
              <AppText variant="labelLarge" style={{ color: COLORS.primary, fontWeight: '800' }}>
                {t('approvalsReview')}
              </AppText>
              {wide ? <Ionicons name={chevron} size={16} color={COLORS.primary} /> : null}
            </View>
          </TouchableOpacity>

          {/* Key figures: four across on wide screens, 2 × 2 on a phone. */}
          <View style={styles.kpiGrid}>
            {kpis.map((kpi, index) => (
              <View
                key={kpi.label}
                style={[styles.kpiCard, { flexBasis: wide ? '22%' : '46%' }]}
                testID={`admin-home.kpi.${index}`}
              >
                <View style={styles.kpiTop}>
                  <AppText variant="bodySmall" style={styles.kpiLabel} numberOfLines={1}>
                    {kpi.label}
                  </AppText>
                  {wide ? (
                    <View style={styles.kpiIcon}>
                      <Ionicons name={kpi.icon} size={18} color={COLORS.primary} />
                    </View>
                  ) : null}
                </View>
                <AppText variant="headlineLarge" style={styles.kpiValue}>
                  {isLoading && allUsers.length === 0 ? '–' : kpi.value}
                </AppText>
                {kpi.sub ? (
                  <AppText variant="bodySmall" style={{ color: COLORS.textSecondary }} numberOfLines={1}>
                    {kpi.sub}
                  </AppText>
                ) : null}
              </View>
            ))}
          </View>

          {wide ? (
            <View style={styles.columns}>
              <View style={styles.mainColumn}>{queueCard}</View>
              <View style={styles.sideColumn}>
                {healthCard}
                {actionsCard}
              </View>
            </View>
          ) : (
            <>
              {queueCard}
              {healthCard}
              {actionsCard}
            </>
          )}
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
    content: {
      paddingHorizontal: SPACING.lg,
      paddingBottom: SPACING['3xl'],
      gap: SPACING.lg,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
    },
    greetingBlock: {
      flex: 1,
      minWidth: 0,
    },
    greeting: {
      color: COLORS.textPrimary,
      fontWeight: '800',
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.xs,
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
      color: COLORS.textOnPrimary,
      fontSize: 10,
      lineHeight: 14,
      fontWeight: '800',
    },
    errorBanner: {
      backgroundColor: COLORS.errorLight,
      borderRadius: RADIUS.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.error,
      padding: SPACING.md,
    },
    errorText: {
      color: COLORS.error,
      fontWeight: '700',
      textAlign: 'center',
    },
    hero: {
      backgroundColor: COLORS.primary,
      borderRadius: RADIUS.xl,
      padding: SPACING.lg,
      gap: SPACING.md,
    },
    heroWide: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: SPACING.xl,
      gap: SPACING.lg,
    },
    heroIcon: {
      width: 56,
      height: 56,
      borderRadius: RADIUS.lg,
      backgroundColor: 'rgba(255,255,255,0.14)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    heroTitle: {
      color: COLORS.textOnPrimary,
      fontWeight: '800',
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: SPACING.xs,
    },
    heroChip: {
      paddingHorizontal: SPACING.md,
      paddingVertical: 3,
      borderRadius: RADIUS.full,
      backgroundColor: 'rgba(255,255,255,0.16)',
    },
    heroChipText: {
      color: COLORS.textOnPrimary,
      fontWeight: '600',
    },
    heroButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: SPACING.xs,
      minHeight: 46,
      paddingHorizontal: SPACING.lg,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.surface,
    },
    kpiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: SPACING.md,
    },
    kpiCard: {
      flexGrow: 1,
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.borderSubtle,
      padding: SPACING.lg,
      gap: 2,
    },
    kpiTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    kpiLabel: {
      color: COLORS.textSecondary,
      fontWeight: '600',
      flexShrink: 1,
    },
    kpiIcon: {
      width: 34,
      height: 34,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.primaryMuted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    kpiValue: {
      color: COLORS.textPrimary,
      fontWeight: '800',
    },
    columns: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: SPACING.lg,
    },
    mainColumn: {
      flex: 2,
      minWidth: 0,
      gap: SPACING.lg,
    },
    sideColumn: {
      flex: 1,
      minWidth: 0,
      gap: SPACING.lg,
    },
    card: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.borderSubtle,
      overflow: 'hidden',
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: SPACING.lg,
      paddingVertical: SPACING.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: COLORS.borderSubtle,
    },
    cardTitle: {
      color: COLORS.textPrimary,
      fontWeight: '700',
    },
    link: {
      color: COLORS.primary,
      fontWeight: '700',
    },
    emptyQueue: {
      alignItems: 'center',
      gap: SPACING.sm,
      padding: SPACING.xl,
    },
    queueRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
      paddingHorizontal: SPACING.lg,
      paddingVertical: SPACING.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: COLORS.borderSubtle,
    },
    rowName: {
      color: COLORS.textPrimary,
      fontWeight: '700',
    },
    kindPill: {
      paddingHorizontal: SPACING.sm,
      paddingVertical: 2,
      borderRadius: RADIUS.full,
      backgroundColor: COLORS.warningLight,
    },
    kindPillText: {
      color: COLORS.textPrimary,
      fontWeight: '700',
    },
    rowActions: {
      flexDirection: 'row',
      gap: SPACING.sm,
    },
    primaryBtn: {
      minHeight: 44,
      paddingHorizontal: SPACING.lg,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtn: {
      minHeight: 44,
      paddingHorizontal: SPACING.md,
      borderRadius: RADIUS.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dim: {
      opacity: 0.5,
    },
    healthBody: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.lg,
      padding: SPACING.lg,
    },
    healthRing: {
      width: 96,
      height: 96,
      borderRadius: 48,
      borderWidth: 8,
      borderColor: COLORS.primaryMuted,
      alignItems: 'center',
      justifyContent: 'center',
      padding: SPACING.xs,
    },
    barLabelRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: SPACING.sm,
    },
    barValue: {
      color: COLORS.textPrimary,
      fontWeight: '700',
    },
    actionsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: SPACING.sm,
      padding: SPACING.lg,
    },
    actionTile: {
      flexGrow: 1,
      flexBasis: '46%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
      minHeight: 52,
      padding: SPACING.sm,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.background,
    },
    actionIcon: {
      width: 36,
      height: 36,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.primaryMuted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actionLabel: {
      flex: 1,
      color: COLORS.textPrimary,
      fontWeight: '700',
    },
  });
