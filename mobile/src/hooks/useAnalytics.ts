import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { analyticsApi, AdminAnalytics } from '../api/analytics';

export function useAnalytics() {
  const q = useQuery<AdminAnalytics>({
    queryKey: ['analytics', 'admin'],
    queryFn: () => analyticsApi.getAdminAnalytics(),
  });
  const { refetch } = q;
  const fetchAnalytics = useCallback(async () => {
    await refetch();
  }, [refetch]);
  return {
    analytics: q.data ?? null,
    isLoading: q.isLoading,
    error: q.error ? (q.error as Error).message : null,
    fetchAnalytics,
  };
}
