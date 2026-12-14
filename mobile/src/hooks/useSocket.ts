import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Platform } from 'react-native';
import { useAuthStore } from '../auth/store';
import { secureStorage } from '../storage/secureStorage';
import { resolveSocketOrigin } from '../api/apiBase';
import { SupabaseSocket, fetchRealtimeSession } from '../realtime/supabaseSocket';

/**
 * The part of a live connection the app uses. It is a Socket.IO client when
 * the API runs as a Node server, and Supabase Realtime when the API runs as
 * a Supabase Edge Function (the server says which in GET /realtime/session).
 */
export interface LiveSocket {
  connected: boolean;
  on(event: string, handler: (...args: any[]) => void): unknown;
  off(event: string, handler: (...args: any[]) => void): unknown;
  emit(event: string, ...args: any[]): unknown;
  disconnect(): unknown;
}

const SOCKET_URL = resolveSocketOrigin({
  os: Platform.OS,
  hostname: typeof window !== 'undefined' ? window.location?.hostname : undefined,
});
const subscribers = new Set<(socket: LiveSocket | null) => void>();

let sharedSocket: LiveSocket | null = null;
let sharedUserId: string | null = null;
let connectPromise: Promise<LiveSocket | null> | null = null;
let consumerCount = 0;
let connectionGeneration = 0;

function publishSocket(socket: LiveSocket | null) {
  subscribers.forEach((subscriber) => subscriber(socket));
}

function disconnectSocket() {
  connectionGeneration += 1;
  connectPromise = null;
  sharedUserId = null;
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
  publishSocket(null);
}

async function ensureSocket(userId: string): Promise<LiveSocket | null> {
  if (sharedSocket && sharedUserId === userId) return sharedSocket;

  if (sharedUserId && sharedUserId !== userId) {
    disconnectSocket();
  }
  sharedUserId = userId;

  if (connectPromise) return connectPromise;

  const generation = connectionGeneration;
  connectPromise = (async () => {
    const token = await secureStorage.getItem('auth_token');
    if (!token || generation !== connectionGeneration || sharedUserId !== userId) return null;

    const realtime = await fetchRealtimeSession();
    if (generation !== connectionGeneration || sharedUserId !== userId) return null;
    if (realtime) {
      const live = new SupabaseSocket(realtime, userId);
      live.on('connect_error', (error: Error) => {
        console.error('[Realtime] Connection error:', error?.message);
      });
      sharedSocket = live;
      publishSocket(live);
      return live;
    }

    const socket: Socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket'],
    });

    socket.on('connect_error', (error) => {
      console.error('[Socket] Connection error:', error.message);
    });

    // The server ends a connection when its token expires or the password
    // changes. Reconnect once with the latest stored token. If that token is
    // no longer valid (e.g. a ban), the handshake refuses it via connect_error
    // and nothing loops.
    socket.on('disconnect', async (reason) => {
      if (reason !== 'io server disconnect' || generation !== connectionGeneration) return;
      const latest = await secureStorage.getItem('auth_token');
      if (!latest || generation !== connectionGeneration) return;
      socket.auth = { token: latest };
      socket.connect();
    });

    sharedSocket = socket;
    publishSocket(socket);
    return socket;
  })().finally(() => {
    connectPromise = null;
  });

  return connectPromise;
}

export function useSocket() {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const [socket, setSocket] = useState<LiveSocket | null>(() =>
    userId && sharedUserId === userId ? sharedSocket : null
  );

  useEffect(() => {
    subscribers.add(setSocket);
    return () => {
      subscribers.delete(setSocket);
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      disconnectSocket();
      setSocket(null);
      return;
    }

    consumerCount += 1;
    let mounted = true;
    ensureSocket(userId)
      .then((connectedSocket) => {
        if (mounted) setSocket(connectedSocket);
      })
      .catch((err) => {
        // Socket is best-effort (realtime is an enhancement, not required) —
        // swallow connect failures so they never surface as an unhandled
        // rejection. connect_error is already logged inside ensureSocket.
        console.warn('[Socket] connect failed:', err instanceof Error ? err.message : err);
        if (mounted) setSocket(null);
      });

    return () => {
      mounted = false;
      consumerCount = Math.max(0, consumerCount - 1);
      if (consumerCount === 0) disconnectSocket();
    };
  }, [userId]);

  return socket;
}
