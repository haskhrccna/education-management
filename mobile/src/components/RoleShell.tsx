import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { RADIUS, SPACING } from '@/constants/theme';
import { AppText } from '@/src/components/AppText';
import { BottomNav } from '@/src/components/BottomNav';
import { useAuthStore } from '@/src/auth/store';
import { useNotifications } from '@/src/hooks/useNotifications';
import { useResponsive } from '@/src/hooks/useResponsive';

type IconName = keyof typeof Ionicons.glyphMap;

export type ShellRole = 'admin' | 'student' | 'teacher';

interface NavItem {
  /** Lines up with BottomNav's tab ids where a tab exists. */
  id: string;
  icon: IconName;
  labelKey: string;
  route: string;
}

const NAV_ITEMS: Record<ShellRole, NavItem[]> = {
  admin: [
    { id: 'home', icon: 'home-outline', labelKey: 'home', route: '/admin/home' },
    { id: 'requests', icon: 'checkmark-done-outline', labelKey: 'approvalsTitle', route: '/admin/change-requests' },
    { id: 'analytics', icon: 'bar-chart-outline', labelKey: 'analytics', route: '/admin/analytics' },
    { id: 'halaqa', icon: 'book-outline', labelKey: 'halaqa', route: '/halaqa' },
    { id: 'messages', icon: 'chatbubble-outline', labelKey: 'messages', route: '/messages' },
    { id: 'academy-health', icon: 'stats-chart-outline', labelKey: 'academyHealth', route: '/admin/academy-health' },
    { id: 'academy-profile', icon: 'business-outline', labelKey: 'academyProfile', route: '/admin/academy-profile' },
    { id: 'milestones', icon: 'trophy-outline', labelKey: 'adminHomeMilestones', route: '/admin/milestones' },
    { id: 'broadcast', icon: 'megaphone-outline', labelKey: 'broadcast', route: '/admin/broadcast' },
    { id: 'audit-logs', icon: 'document-text-outline', labelKey: 'auditLog', route: '/admin/audit-logs' },
    { id: 'settings', icon: 'settings-outline', labelKey: 'settings', route: '/admin/settings' },
  ],
  student: [
    { id: 'home', icon: 'home-outline', labelKey: 'home', route: '/student/home' },
    { id: 'sessions', icon: 'calendar-outline', labelKey: 'appointments', route: '/student/appointments' },
    { id: 'recordings', icon: 'mic-outline', labelKey: 'recordings', route: '/student/recordings' },
    { id: 'halaqa', icon: 'book-outline', labelKey: 'halaqa', route: '/halaqa' },
    { id: 'grades', icon: 'ribbon-outline', labelKey: 'myGrades', route: '/student/grades' },
    { id: 'revisions', icon: 'refresh-outline', labelKey: 'navRevisions', route: '/student/revisions' },
    { id: 'plans', icon: 'map-outline', labelKey: 'navPlans', route: '/student/plans' },
    { id: 'ijazahs', icon: 'medal-outline', labelKey: 'navIjazahs', route: '/student/ijazahs' },
    { id: 'messages', icon: 'chatbubble-outline', labelKey: 'messages', route: '/messages' },
    { id: 'profile', icon: 'person-circle-outline', labelKey: 'navAccount', route: '/account' },
  ],
  teacher: [
    { id: 'home', icon: 'home-outline', labelKey: 'home', route: '/teacher/home' },
    { id: 'sessions', icon: 'calendar-outline', labelKey: 'appointments', route: '/teacher/appointments' },
    { id: 'reviews', icon: 'mic-outline', labelKey: 'recordings', route: '/teacher/recordings' },
    { id: 'halaqa', icon: 'book-outline', labelKey: 'halaqa', route: '/halaqa' },
    { id: 'reports', icon: 'document-text-outline', labelKey: 'reports', route: '/teacher/reports' },
    { id: 'revisions', icon: 'refresh-outline', labelKey: 'navRevisions', route: '/teacher/revisions' },
    { id: 'plans', icon: 'map-outline', labelKey: 'navPlans', route: '/teacher/plans' },
    { id: 'ijazahs', icon: 'medal-outline', labelKey: 'navIjazahs', route: '/teacher/ijazahs' },
    { id: 'messages', icon: 'chatbubble-outline', labelKey: 'messages', route: '/messages' },
    { id: 'profile', icon: 'settings-outline', labelKey: 'settings', route: '/admin/settings' },
  ],
};

const SUBTITLE_KEY: Record<ShellRole, string> = {
  admin: 'adminNavSubtitle',
  student: 'navStudentSubtitle',
  teacher: 'navTeacherSubtitle',
};

const ROLE_KEY: Record<ShellRole, string> = {
  admin: 'adminNavRole',
  student: 'navRoleStudent',
  teacher: 'navRoleTeacher',
};

// Fixed brand colours for the side menu, as in the approved design: a deep
// green panel that reads the same in light and dark mode.
const NAV_BG = '#0E2A12';
const NAV_TEXT = '#D7E6D8';
const NAV_MUTED = '#A9C4AB';
const NAV_ACTIVE = '#1B5E20';

interface RoleShellProps {
  role: ShellRole;
  /** Menu item to highlight; 'none' highlights nothing. */
  active: string;
  children: React.ReactNode;
  /** False renders the children alone (for screens shared with other roles). */
  enabled?: boolean;
  /** False keeps phones without the bottom tab bar, for screens that never had one. */
  showBottomNav?: boolean;
}

/**
 * Page frame for admins, students and teachers. On a desktop browser the
 * role's menu sits in a side panel beside the page; on phones and tablets
 * the page keeps the bottom tab bar.
 */
export function RoleShell({ role, active, children, enabled = true, showBottomNav = true }: RoleShellProps) {
  const { isDesktopWeb } = useResponsive();
  if (!enabled) return <>{children}</>;
  if (!isDesktopWeb) {
    if (!showBottomNav) return <>{children}</>;
    return (
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>{children}</View>
        <BottomNav role={role} active={active} />
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <SideNav role={role} active={active} />
      <View style={styles.page}>{children}</View>
    </View>
  );
}

function SideNav({ role, active }: { role: ShellRole; active: string }) {
  const router = useRouter();
  const { t } = useTranslation();
  const me = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const { unreadCount } = useNotifications();
  const name = `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim();
  const initial = (me?.firstName?.trim()?.[0] ?? 'A').toUpperCase();

  const handleLogout = async () => {
    await logout();
    router.replace('/');
  };

  return (
    <View style={styles.nav} accessibilityRole="menu" testID="side-nav">
      <View style={styles.brand}>
        <View style={styles.brandIcon}>
          <Ionicons name="book-outline" size={22} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText variant="titleMedium" style={styles.brandTitle} numberOfLines={1}>
            {t('appName')}
          </AppText>
          <AppText variant="bodySmall" style={{ color: NAV_MUTED }} numberOfLines={1}>
            {t(SUBTITLE_KEY[role])}
          </AppText>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 4 }} showsVerticalScrollIndicator={false}>
        {NAV_ITEMS[role].map((item) => {
          const isActive = item.id === active;
          return (
            <TouchableOpacity
              key={item.id}
              accessibilityRole="menuitem"
              accessibilityState={{ selected: isActive }}
              activeOpacity={0.85}
              style={[styles.item, isActive && styles.itemActive]}
              onPress={() => router.push(item.route as never)}
              testID={`side-nav.${item.id}`}
            >
              <Ionicons name={item.icon} size={20} color={isActive ? '#FFFFFF' : NAV_TEXT} />
              <AppText
                variant="labelLarge"
                style={[styles.itemLabel, isActive && { color: '#FFFFFF' }]}
                numberOfLines={1}
              >
                {t(item.labelKey)}
              </AppText>
              {item.id === 'messages' && unreadCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={styles.userCard}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={t('adminHomeAccount')}
          style={styles.userLink}
          onPress={() => router.push('/account')}
          testID="side-nav.account"
        >
          <View style={styles.userAvatar}>
            <Text style={styles.userAvatarText}>{initial}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="labelLarge" style={{ color: '#FFFFFF', fontWeight: '700' }} numberOfLines={1}>
              {name || t(ROLE_KEY[role])}
            </AppText>
            <AppText variant="bodySmall" style={{ color: NAV_MUTED }} numberOfLines={1}>
              {t(ROLE_KEY[role])}
            </AppText>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={t('logout')}
          style={styles.logout}
          onPress={handleLogout}
          testID="side-nav.logout"
        >
          <Ionicons name="log-out-outline" size={20} color={NAV_TEXT} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flex: 1,
    flexDirection: 'row',
  },
  page: {
    flex: 1,
    minWidth: 0,
  },
  nav: {
    width: 248,
    backgroundColor: NAV_BG,
    paddingVertical: SPACING.lg,
    paddingHorizontal: SPACING.md,
    gap: SPACING.lg,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.sm,
  },
  brandIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: NAV_ACTIVE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: 10,
  },
  itemActive: {
    backgroundColor: NAV_ACTIVE,
  },
  itemLabel: {
    flex: 1,
    color: NAV_TEXT,
    fontWeight: '600',
  },
  badge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: NAV_BG,
    fontSize: 12,
    fontWeight: '800',
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: RADIUS.lg,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  userLink: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  userAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#2E7D32',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userAvatarText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  logout: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
