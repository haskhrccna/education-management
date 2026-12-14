import { prisma } from '../prisma/client';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { AppError } from '../middleware/error.middleware';
import { recordActivity, evaluateMilestones } from './gamification.service';
import { addScoringJob } from '../lib/queue';
import { scoreRecording } from './recitation-scorer.service';
import { isRecordingBlockedByConsent } from './guardian-consent.service';
import * as storageService from './storage.service';
import { isLikelyS3Url, s3UrlToKey } from './file.service';
import { workDir } from '../lib/work-dir';

const UPLOAD_DIR = path.join(workDir(), 'uploads');

export const ensureUploadDir = async () => {
  try {
    await fs.access(UPLOAD_DIR);
  } catch {
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
  }
};

export const uploadRecording = async (
  studentId: string,
  fileName: string,
  fileSizeBytes: number,
  contentType: string,
  tempFilePath?: string,
  page?: number,
  surahId?: number
) => {
  if (await isRecordingBlockedByConsent(studentId)) {
    throw new AppError(403, 'A linked guardian must consent before recitation recordings can be uploaded');
  }

  await ensureUploadDir();
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const uniqueName = `${crypto.randomUUID()}-${safeName}`;
  const finalPath = path.join(UPLOAD_DIR, uniqueName);
  let url = `/uploads/${uniqueName}`;

  if (tempFilePath && storageService.isStorageEnabled()) {
    // Object storage is on: keep the file in the bucket, not on this
    // server's disk (which a serverless host throws away).
    const storageKey = storageService.sanitizeObjectKey(`recordings/${studentId}`, safeName);
    try {
      await storageService.putFile(tempFilePath, storageKey, contentType);
    } catch {
      throw new AppError(500, 'Failed to process uploaded file');
    } finally {
      await fs.unlink(tempFilePath).catch(() => {});
    }
    url = storageKey;
  } else if (tempFilePath) {
    try {
      await fs.copyFile(tempFilePath, finalPath);
      await fs.unlink(tempFilePath);
    } catch (err) {
      // Clean up temp file if final copy failed
      try {
        await fs.unlink(tempFilePath);
      } catch {
        /* ignore */
      }
      throw new AppError(500, 'Failed to process uploaded file');
    }
  }

  const recording = await prisma.recording.create({
    data: {
      studentId,
      url,
      fileName: safeName,
      fileSizeBytes,
      contentType,
      page: page ?? null,
      surahId: surahId ?? null,
    },
  });

  // Phase 5: a successful upload counts as daily activity. Best-effort —
  // a streak-update failure must not break the upload flow.
  try {
    await recordActivity(studentId);
    await evaluateMilestones(studentId);
  } catch {
    /* gamification is best-effort */
  }

  // Roadmap 1.1: trigger automated recitation scoring. Async via the queue
  // when Redis is available, synchronous fallback otherwise — same
  // graceful-degradation pattern as every other job in this app. Best-effort:
  // no scorer is wired in yet (stub only), and a failure here must never
  // break the upload.
  try {
    const queued = await addScoringJob(recording.id);
    if (!queued) await scoreRecording(recording.id);
  } catch {
    /* scoring is best-effort */
  }

  return recording;
};

/**
 * S3 flow: a presigned PUT already landed the blob in the bucket;
 * this verifies the object and writes the Recording row against it.
 */
export const completeRecordingUpload = async (
  studentId: string,
  storageKey: string,
  fileName: string,
  fileSizeBytes: number | undefined,
  contentType: string,
  page?: number,
  surahId?: number
) => {
  if (await isRecordingBlockedByConsent(studentId)) {
    throw new AppError(403, 'A linked guardian must consent before recitation recordings can be uploaded');
  }

  const { url, fileSizeBytes: actualSize } = await storageService.completeUpload(storageKey);

  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const recording = await prisma.recording.create({
    data: {
      studentId,
      // STORAGE_PUBLIC_BASE_URL configured → absolute CDN URL; else the raw
      // object key (the /files/recordings/:id download resolves both shapes).
      url,
      fileName: safeName,
      fileSizeBytes: fileSizeBytes ?? actualSize ?? 0,
      contentType,
      page: page ?? null,
      surahId: surahId ?? null,
    },
  });

  try {
    await recordActivity(studentId);
    await evaluateMilestones(studentId);
  } catch {
    /* gamification is best-effort */
  }

  try {
    const queued = await addScoringJob(recording.id);
    if (!queued) await scoreRecording(recording.id);
  } catch {
    /* scoring is best-effort */
  }

  return recording;
};

export const listRecordings = async (userId: string, userRole?: string) => {
  let where: Record<string, unknown> = userRole === 'ADMIN' ? {} : { studentId: userId };

  if (userRole === 'TEACHER') {
    const appointments = await prisma.appointment.findMany({
      where: { teacherId: userId, status: 'ACCEPTED' },
      select: { studentId: true },
    });
    const studentIds = appointments.map((a) => a.studentId);
    if (studentIds.length === 0) return [];
    where = { studentId: { in: studentIds } };
  }

  const recordings = await prisma.recording.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: { student: { select: { id: true, firstName: true, lastName: true, email: true } } },
  });

  return recordings;
};

export const reviewRecording = async (recordingId: string, reviewerId: string, approved: boolean, notes?: string) => {
  const recording = await prisma.recording.findUnique({ where: { id: recordingId } });
  if (!recording) throw new AppError(404, 'Recording not found');

  // Verify the reviewer has an accepted appointment with the student
  const appt = await prisma.appointment.findFirst({
    where: { teacherId: reviewerId, studentId: recording.studentId, status: 'ACCEPTED' },
    select: { id: true },
  });
  if (!appt) throw new AppError(403, 'No accepted appointment with this student');

  const updateData: Record<string, unknown> = {
    reviewedBy: reviewerId,
    reviewNotes: notes || null,
  };
  if (approved) updateData.approvedAt = new Date();
  else updateData.rejectedAt = new Date();

  return await prisma.recording.update({ where: { id: recordingId }, data: updateData });
};

async function assertTeacherCanAccessStudent(teacherId: string, studentId: string) {
  const [appointment, teacher, student] = await Promise.all([
    prisma.appointment.findFirst({ where: { teacherId, studentId, status: 'ACCEPTED' }, select: { id: true } }),
    prisma.user.findUnique({ where: { id: teacherId }, select: { deletedAt: true } }),
    prisma.user.findUnique({ where: { id: studentId }, select: { deletedAt: true } }),
  ]);
  if (!appointment || teacher?.deletedAt || student?.deletedAt) {
    throw new AppError(403, 'No accepted appointment with this student');
  }
}

export const deleteRecording = async (recordingId: string, userId: string, isTeacherOrAdmin: boolean) => {
  const recording = await prisma.recording.findUnique({ where: { id: recordingId } });
  if (!recording) throw new AppError(404, 'Recording not found');
  if (!isTeacherOrAdmin && recording.studentId !== userId) throw new AppError(403, 'Permission denied');
  if (isTeacherOrAdmin && recording.studentId !== userId) {
    await assertTeacherCanAccessStudent(userId, recording.studentId);
  }

  // S3-stored recordings (created via POST /files/complete) carry a raw
  // object key or CDN URL in `url` — delete from the bucket. Legacy rows
  // point at UPLOAD_DIR.
  if (isLikelyS3Url(recording.url)) {
    await storageService.removeObject(s3UrlToKey(recording.url));
    return await prisma.recording.delete({ where: { id: recordingId } });
  }

  const fileName = recording.url.split('/').pop() || '';
  const filePath = path.join(UPLOAD_DIR, fileName);
  try {
    await fs.unlink(filePath);
  } catch {
    /* already deleted */
  }

  return await prisma.recording.delete({ where: { id: recordingId } });
};
