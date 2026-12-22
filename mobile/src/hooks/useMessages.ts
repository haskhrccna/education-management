import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { messagesApi } from '../api';
import { useSocket } from './useSocket';

const KEY = ['conversations'];

export function useMessages() {
  const qc = useQueryClient();
  const socket = useSocket();
  const [actionError, setActionError] = useState<string | null>(null);

  const q = useQuery({ queryKey: KEY, queryFn: () => messagesApi.getConversations() });
  const messages = q.data ?? [];
  // Each row is a conversation summary ({ partner, lastMessage, unreadCount }),
  // not a message, so the unread total is the sum of the per-partner counts.
  const unreadCount = messages.reduce((total: number, m: any) => total + (m.unreadCount ?? 0), 0);

  // Refresh the conversation list when a new message arrives.
  useEffect(() => {
    if (!socket) return;
    const handleNewMessage = () => qc.invalidateQueries({ queryKey: KEY });
    socket.on('new_message', handleNewMessage);
    return () => {
      socket.off('new_message', handleNewMessage);
    };
  }, [socket, qc]);

  const { refetch } = q;
  const fetchMessages = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const sendMessage = useCallback(
    async (receiverId: string, content: string) => {
      setActionError(null);
      try {
        const sent = await messagesApi.send(receiverId, content);
        await refetch();
        return sent;
      } catch (err: any) {
        setActionError(err.message);
        throw err;
      }
    },
    [refetch]
  );

  return {
    messages,
    isLoading: q.isLoading,
    error: q.error ? (q.error as Error).message : actionError,
    fetchMessages,
    sendMessage,
    unreadCount,
  };
}
