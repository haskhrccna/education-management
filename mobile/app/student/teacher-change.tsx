import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { SPACING, RADIUS } from '@/constants/theme';
import { useTeacherChange } from '@/src/hooks/useTeacherChange';
import { useAppointments } from '@/src/hooks/useAppointments';
import { useIsRTL } from '@/src/i18n/useIsRTL';
import { RoleShell } from '@/src/components/RoleShell';
import { useTheme } from '@/src/hooks/useTheme';

export default function TeacherChangeScreen() {
  const { t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const isRTL = useIsRTL();
  const { requests, isLoading, fetchRequests, submitRequest } = useTeacherChange();
  const { appointments } = useAppointments();
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isAssignmentRequest = !appointments?.some((a: any) => a.status === 'ACCEPTED');

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  const pendingRequest = requests.find((r: any) => r.status === 'PENDING');
  const decidedRequest = requests.find((r: any) => r.status === 'APPROVED' || r.status === 'DENIED');

  const handleSubmit = async () => {
    if (reason.trim().length < 10) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await submitRequest(reason.trim());
      Alert.alert(t('requestSubmitted'), '', [{ text: 'OK', onPress: () => router.back() }]);
    } catch (err: any) {
      setSubmitError(err?.response?.data?.message || t('failedToSubmitRequest'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: COLORS.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: SPACING.md,
      paddingVertical: SPACING.sm,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.borderSubtle,
    },
    backBtn: { marginEnd: SPACING.sm, padding: 4 },
    backText: { fontSize: 20, color: COLORS.primary },
    headerTitle: { fontSize: 18, fontWeight: '700', color: COLORS.textPrimary },
    body: { padding: SPACING.md, gap: SPACING.md },
    statusCard: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.md,
      padding: SPACING.md,
    },
    statusTitle: { fontSize: 16, fontWeight: '700', color: COLORS.textPrimary, marginBottom: SPACING.xs },
    statusDesc: { fontSize: 14, color: COLORS.textSecondary },
    adminNote: { fontSize: 13, color: COLORS.textSecondary, fontStyle: 'italic', marginTop: SPACING.xs },
    label: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary, marginBottom: SPACING.xs },
    textInput: {
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.borderSubtle,
      borderRadius: RADIUS.sm,
      padding: SPACING.md,
      fontSize: 14,
      minHeight: 120,
      textAlignVertical: 'top',
      color: COLORS.textPrimary,
      textAlign: isRTL ? 'right' : 'left',
      writingDirection: isRTL ? 'rtl' : 'ltr',
    },
    errorText: { color: COLORS.error, fontSize: 13 },
    submitBtn: {
      backgroundColor: COLORS.primary,
      borderRadius: RADIUS.md,
      padding: SPACING.sm,
      alignItems: 'center',
    },
    submitText: { color: '#fff', fontWeight: '700', fontSize: 16 },
    charCount: { fontSize: 11, color: COLORS.textSecondary, textAlign: isRTL ? 'left' : 'right', marginTop: 4 },
  });

  return (
    <RoleShell role="student" active="none">
      <SafeAreaView style={styles.container} edges={['top']} testID="student-teacher-change.screen">
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()} testID="student-teacher-change.back">
            <Ionicons name={isRTL ? 'arrow-forward-outline' : 'arrow-back-outline'} size={22} color={COLORS.primary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            {isAssignmentRequest ? t('requestTeacherAssignment') : t('requestTeacherChange')}
          </Text>
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {isLoading ? (
            <ActivityIndicator color={COLORS.primary} />
          ) : pendingRequest ? (
            <View style={styles.statusCard}>
              <Text style={styles.statusTitle}>{t('pendingRequest')}</Text>
              <Text style={styles.statusDesc}>{pendingRequest.reason}</Text>
            </View>
          ) : decidedRequest ? (
            <View style={styles.statusCard}>
              <Text style={styles.statusTitle}>
                {decidedRequest.status === 'APPROVED' ? t('requestApproved') : t('requestDenied')}
              </Text>
              <Text style={styles.statusDesc}>{decidedRequest.reason}</Text>
              {decidedRequest.adminNote && <Text style={styles.adminNote}>{decidedRequest.adminNote}</Text>}
            </View>
          ) : (
            <>
              <View>
                <Text style={styles.label}>{t('changeReason')}</Text>
                <TextInput
                  style={styles.textInput}
                  value={reason}
                  onChangeText={setReason}
                  placeholder={isAssignmentRequest ? t('assignmentReasonPlaceholder') : t('changeReasonPlaceholder')}
                  placeholderTextColor={COLORS.textSecondary}
                  multiline
                  testID="student-teacher-change.reason"
                />
                <Text style={styles.charCount}>{reason.trim().length}/500</Text>
              </View>
              {submitError && <Text style={styles.errorText}>{submitError}</Text>}
              <TouchableOpacity
                style={[styles.submitBtn, { opacity: reason.trim().length >= 10 && !isSubmitting ? 1 : 0.5 }]}
                onPress={handleSubmit}
                disabled={reason.trim().length < 10 || isSubmitting}
                testID="student-teacher-change.submit"
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.submitText}>
                    {isAssignmentRequest ? t('requestTeacherAssignment') : t('requestTeacherChange')}
                  </Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </RoleShell>
  );
}
