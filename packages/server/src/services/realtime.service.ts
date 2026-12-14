import { createHmac } from 'crypto';
import { config } from '../config';
import { logger } from '../lib/logger';
import { prisma } from '../prisma/client';

/**
 * Live updates through Supabase Realtime (Broadcast).
 *
 * The app signs its own tokens, so Realtime's own row-level checks can't see
 * who a user is. Instead every user and every halaqa room gets a channel
 * name that only the server can work out (an HMAC of the id under the JWT
 * secret). A client learns its own channel name only from an authenticated
 * request, and learns a room's only after the same membership check the
 * Socket.IO path used. The server sends through Realtime's REST endpoint.
 *
 * A user's channel name also covers their status and last password change,
 * so a ban, deletion or password change moves them to a new channel and the
 * old one stops receiving anything (the Socket.IO path disconnected them).
 *
 * Off unless SUPABASE_URL and keys are set. Supabase Edge Functions set
 * SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEYS and
 * SUPABASE_ANON_KEY / SUPABASE_PUBLISHABLE_KEYS on their own.
 */

function keyFromJsonList(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed.default ?? Object.values(parsed)[0];
  } catch {
    return undefined;
  }
}

const supabaseUrl = () => process.env.SUPABASE_URL?.replace(/\/+$/, '');
const serverKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || keyFromJsonList(process.env.SUPABASE_SECRET_KEYS);
const clientKey = () => process.env.SUPABASE_ANON_KEY || keyFromJsonList(process.env.SUPABASE_PUBLISHABLE_KEYS);

export const isRealtimeEnabled = (): boolean => Boolean(supabaseUrl() && serverKey() && clientKey());

const channelName = (kind: string, seed: string) =>
  `${kind}:${createHmac('sha256', config.jwtSecret).update(`realtime:${kind}:${seed}`).digest('hex').slice(0, 40)}`;

export const userChannel = (user: { id: string; status: string; passwordChangedAt: Date | null }) =>
  channelName('user', `${user.id}:${user.status}:${user.passwordChangedAt?.getTime() ?? 0}`);

export const halaqaChannel = (room: { id: string; startedAt: Date | null }) =>
  channelName('halaqa', `${room.id}:${room.startedAt?.getTime() ?? 0}`);

/** What a signed-in client needs to listen for its own live updates. */
export async function getClientSession(userId: string) {
  if (!isRealtimeEnabled()) return { provider: 'socket.io' as const };
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true, passwordChangedAt: true },
  });
  if (!user) return { provider: 'socket.io' as const };
  return {
    provider: 'supabase' as const,
    url: supabaseUrl()!,
    key: clientKey()!,
    channel: userChannel(user),
  };
}

export async function broadcast(topic: string, event: string, payload: unknown): Promise<void> {
  const url = supabaseUrl();
  const key = serverKey();
  if (!url || !key) return;
  try {
    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic, event, payload, private: false }] }),
    });
    if (!res.ok) logger.warn({ status: res.status, event }, 'Realtime broadcast refused');
  } catch (err) {
    logger.warn({ err, event }, 'Realtime broadcast failed');
  }
}

/** Send one live event to one user. Best effort, like the Socket.IO path. */
export async function broadcastToUser(userId: string, event: string, data: unknown): Promise<void> {
  if (!isRealtimeEnabled()) return;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true, passwordChangedAt: true, deletedAt: true },
  });
  if (!user || user.deletedAt || user.status !== 'ACTIVE') return;
  await broadcast(userChannel(user), event, data);
}
