import type { PrismaClient, Recording, Report, Certificate, ParentLink, Appointment } from '@prisma/client';
import { DeepMockProxy, mockReset } from 'jest-mock-extended';
import { prisma } from '../../prisma/client';
import { uploadStorage, reportStorage, certificateStorage } from '../../lib/storage';
import * as files from '../file.service';

const db = prisma as unknown as DeepMockProxy<PrismaClient>;
const studentId = 'child';
const recording = { studentId, url: 'recordings/child/one.m4a', fileName: 'lesson.m4a' };
const report = { studentId, pdfUrl: 'reports/one.pdf' };
const certificate = { studentId, pdfUrl: 'certificates/one.pdf' };

beforeEach(() => {
  mockReset(db);
  db.recording.findUnique.mockResolvedValue(recording as Recording);
  db.report.findUnique.mockResolvedValue(report as Report);
  db.certificate.findUnique.mockResolvedValue(certificate as Certificate);
  for (const storage of [uploadStorage, reportStorage, certificateStorage]) {
    jest.spyOn(storage, 'exists').mockResolvedValue(true);
  }
});
afterEach(() => jest.restoreAllMocks());

describe.each([
  ['recording', files.resolveRecordingDownload, files.resolveRecordingStorageBlob],
  ['report', files.resolveReportDownload, files.resolveReportStorageBlob],
] as const)('%s download', (_, local, remote) => {
  test.each([
    ['STUDENT', 'other', false],
    ['TEACHER', 'unassigned', false],
    ['PARENT', 'revoked', false],
    ['STUDENT', studentId, true],
    ['ADMIN', 'admin', true],
    ['TEACHER', 'assigned', true],
    ['PARENT', 'guardian', true],
  ] as const)(
    'applies the same access decision for %s %s on disk and object storage',
    async (role, caller, allowed) => {
      db.appointment.findFirst.mockResolvedValue(caller === 'assigned' ? ({ id: 'accepted' } as Appointment) : null);
      db.parentLink.findUnique.mockResolvedValue({
        status: caller === 'guardian' ? 'APPROVED' : 'REVOKED',
      } as ParentLink);
      for (const resolve of [local, remote]) {
        const download = resolve(caller, role, 'one');
        if (allowed) await expect(download).resolves.toHaveProperty('fileName');
        else await expect(download).rejects.toMatchObject({ statusCode: 403 });
      }
    }
  );
});

test.each([files.resolveRecordingDownload, files.resolveRecordingStorageBlob])(
  'an assigned teacher cannot download a soft-deleted student\'s recording: %p',
  async (resolve) => {
    db.appointment.findFirst.mockResolvedValue({ id: 'accepted' } as Appointment);
    // The appointment survives deletion; the student must still be refused.
    db.user.findUnique.mockResolvedValue({ deletedAt: new Date() } as any);
    await expect(resolve('assigned', 'TEACHER', 'one')).rejects.toMatchObject({ statusCode: 403 });
  }
);

test.each([files.resolveCertificateDownload, files.resolveCertificateStorageBlob])(
  'certificates are private even for assigned teachers: %p',
  async (resolve) => {
    await expect(resolve('assigned', 'TEACHER', 'one')).rejects.toMatchObject({ statusCode: 403 });
    await expect(resolve(studentId, 'STUDENT', 'one')).resolves.toMatchObject({ fileName: 'one.pdf' });
    await expect(resolve('admin', 'ADMIN', 'one')).resolves.toMatchObject({ fileName: 'one.pdf' });
  }
);

test.each([
  [files.resolveRecordingDownload, files.resolveRecordingStorageBlob, uploadStorage],
  [files.resolveReportDownload, files.resolveReportStorageBlob, reportStorage],
  [files.resolveCertificateDownload, files.resolveCertificateStorageBlob, certificateStorage],
] as const)('legacy local paths fall back to disk and missing files return 404: %p', async (local, remote, storage) => {
  db.recording.findUnique.mockResolvedValue({ ...recording, url: 'uploads/one.m4a' } as Recording);
  db.report.findUnique.mockResolvedValue({ ...report, pdfUrl: '/reports/one.pdf' } as Report);
  db.certificate.findUnique.mockResolvedValue({ ...certificate, pdfUrl: '/certificates/one.pdf' } as Certificate);
  await expect(remote(studentId, 'STUDENT', 'one')).resolves.toBeNull();
  jest.mocked(storage.exists).mockResolvedValue(false);
  await expect(local(studentId, 'STUDENT', 'one')).rejects.toMatchObject({ statusCode: 404 });
});

test('CDN recording without a display name uses the basename and strips the bucket', async () => {
  const bucket = process.env.STORAGE_BUCKET || 'quran-review-media';
  db.recording.findUnique.mockResolvedValue({
    studentId,
    url: `https://media.example/${bucket}/recordings/child/voice.m4a`,
  } as Recording);
  await expect(files.resolveRecordingStorageBlob(studentId, 'STUDENT', 'one')).resolves.toEqual({
    storageKey: 'recordings/child/voice.m4a',
    fileName: 'voice.m4a',
  });
});
