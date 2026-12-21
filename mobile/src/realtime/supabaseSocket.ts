import { RealtimeClient, type RealtimeChannel } from '@supabase/realtime-js';
import { apiClient } from '../api/client';

/**
 * Supabase Realtime behind the small part of the Socket.IO client API that
 * the app's hooks use (on / off / emit / connected / disconnect), so
 * useMessages, useAppointments, useConversation, useWebRTC and the halaqa
 * room screen work the same whichever server they talk to.
 *
 * The server gives this user a private channel name (GET /realtime/session)
 * and sends events there. A halaqa room's channel comes from
 * POST /realtime/halaqa/:id/join after the server checks membership. Peers
 * then exchange WebRTC offers, answers and ICE candidates directly in that
 * channel, each addressed to one user.
 */

export interface RealtimeSession {
  provider: 'supabase';
  url: string;
  key: string;
  channel: string;
}

type Handler = (payload: any) => void;

const SIGNALS = ['halaqa:offer', 'halaqa:answer', 'halaqa:ice-candidate'] as const;
type Signal = (typeof SIGNALS)[number];
const isSignal = (event: string): event is Signal => (SIGNALS as readonly string[]).includes(event);

export class SupabaseSocket {
  connected = false;
  private readonly handlers = new Map<string, Set<Handler>>();
  private readonly client: RealtimeClient;
  private readonly userChannel: RealtimeChannel;
  private readonly rooms = new Map<string, RealtimeChannel>();
  private closed = false;

  constructor(
    session: RealtimeSession,
    private readonly userId: string
  ) {
    const endpoint = `${session.url.replace(/^http/, 'ws')}/realtime/v1`;
    this.client = new RealtimeClient(endpoint, { params: { apikey: session.key } });
    this.userChannel = this.client
      .channel(session.channel, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: '*' }, ({ event, payload }) => this.dispatch(event, payload))
      .subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          this.connected = true;
          this.dispatch('connect', undefined);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.connected = false;
          this.dispatch('connect_error', err ?? new Error(String(status)));
        } else if (status === 'CLOSED' && !this.closed) {
          this.connected = false;
          this.dispatch('disconnect', 'transport close');
        }
      });
  }

  on(event: string, handler: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
    return this;
  }

  off(event: string, handler: Handler) {
    this.handlers.get(event)?.delete(handler);
    return this;
  }

  emit(event: string, payload: any) {
    if (event === 'halaqa:join') void this.joinRoom(payload?.roomId);
    else if (event === 'halaqa:leave') void this.leaveRoom(payload?.roomId);
    else if (isSignal(event)) this.signal(event, payload);
    return this;
  }

  disconnect() {
    this.closed = true;
    for (const roomId of [...this.rooms.keys()]) void this.leaveRoom(roomId);
    void this.client.removeAllChannels();
    this.client.disconnect();
    if (this.connected) {
      this.connected = false;
      this.dispatch('disconnect', 'io client disconnect');
    }
    return this;
  }

  private dispatch(event: string, payload: unknown) {
    this.handlers.get(event)?.forEach((handler) => {
      try {
        handler(payload);
      } catch (err) {
        console.error(`[Realtime] ${event} handler failed:`, err);
      }
    });
  }

  private async joinRoom(roomId: unknown) {
    if (typeof roomId !== 'string' || this.rooms.has(roomId)) return;
    try {
      const res = await apiClient.post(`/realtime/halaqa/${encodeURIComponent(roomId)}/join`);
      const channelName: string = res.data?.data?.channel;
      if (!channelName || this.closed) return;
      const channel = this.client
        .channel(channelName, { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'joined' }, ({ payload }) =>
          this.dispatch('halaqa:participant-joined', { roomId, userId: payload?.userId })
        )
        .on('broadcast', { event: 'left' }, ({ payload }) =>
          this.dispatch('halaqa:participant-left', { roomId, userId: payload?.userId })
        )
        .on('broadcast', { event: 'signal' }, ({ payload }) => {
          // Addressed to one peer; everyone else in the room ignores it.
          if (!payload || payload.targetUserId !== this.userId || !isSignal(payload.kind)) return;
          const { kind, targetUserId: _target, ...body } = payload;
          this.dispatch(kind, { ...body, roomId });
        });
      this.rooms.set(roomId, channel);
      channel.subscribe((status) => {
        // Announce only once subscribed, so offers sent in reply reach us.
        if (status === 'SUBSCRIBED') {
          void channel.send({ type: 'broadcast', event: 'joined', payload: { userId: this.userId } });
        }
      });
    } catch (err: any) {
      const message = err?.response?.data?.error || err?.message || 'Could not join the room';
      this.dispatch('halaqa:error', { message });
    }
  }

  private async leaveRoom(roomId: unknown) {
    if (typeof roomId !== 'string') return;
    const channel = this.rooms.get(roomId);
    this.rooms.delete(roomId);
    if (channel) {
      await channel.send({ type: 'broadcast', event: 'left', payload: { userId: this.userId } }).catch(() => {});
      await this.client.removeChannel(channel).catch(() => {});
    }
    await apiClient.post(`/realtime/halaqa/${encodeURIComponent(roomId)}/leave`).catch(() => {
      /* best-effort, like the Socket.IO path */
    });
  }

  private signal(kind: Signal, payload: any) {
    const roomId = payload?.roomId;
    const channel = typeof roomId === 'string' ? this.rooms.get(roomId) : undefined;
    if (!channel || typeof payload?.targetUserId !== 'string') return;
    const { roomId: _room, ...body } = payload;
    void channel.send({ type: 'broadcast', event: 'signal', payload: { ...body, kind, fromUserId: this.userId } });
  }
}

/** Ask the server which live-update service to use. Null means Socket.IO. */
export async function fetchRealtimeSession(): Promise<RealtimeSession | null> {
  try {
    const res = await apiClient.get('/realtime/session');
    const data = res.data?.data;
    if (data?.provider === 'supabase' && data.url && data.key && data.channel) return data as RealtimeSession;
  } catch {
    /* older servers have no such route: use Socket.IO */
  }
  return null;
}
