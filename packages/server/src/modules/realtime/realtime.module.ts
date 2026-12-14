import { Router, type Request, type Response, type NextFunction } from 'express';
import { prisma } from '../../prisma/client';
import { AppError } from '../../middleware/error.middleware';
import { recordJoin, recordLeave } from '../../services/halaqa.service';
import { getClientSession, halaqaChannel, isRealtimeEnabled } from '../../services/realtime.service';

/**
 * Supabase Realtime set-up for signed-in clients (see realtime.service.ts).
 * Mounted behind `authenticate`, so req.userId is always set.
 */
export const realtimeRouter = Router();

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

// Which live-update service to use, and the caller's own channel.
realtimeRouter.get(
  '/session',
  wrap(async (req, res) => {
    res.json({ success: true, data: await getClientSession(req.userId!) });
  })
);

// Same membership check Socket.IO's 'halaqa:join' ran; on success the client
// gets the room's channel name and announces itself there.
realtimeRouter.post(
  '/halaqa/:roomId/join',
  wrap(async (req, res) => {
    if (!isRealtimeEnabled()) throw new AppError(404, 'Realtime is not configured on this server');
    const roomId = String(req.params.roomId);
    await recordJoin(roomId, req.userId!, String(req.userRole));
    const room = await prisma.halaqaRoom.findUnique({ where: { id: roomId }, select: { id: true, startedAt: true } });
    if (!room) throw new AppError(404, 'Room not found');
    res.json({ success: true, data: { roomId, channel: halaqaChannel(room) } });
  })
);

realtimeRouter.post(
  '/halaqa/:roomId/leave',
  wrap(async (req, res) => {
    await recordLeave(String(req.params.roomId), req.userId!);
    res.status(204).end();
  })
);
