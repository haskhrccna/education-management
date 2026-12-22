import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { mediaContracts } from '@quran-review/shared';
import { apiClient } from './client';
import { contractClient, expectStatus, API_ORIGIN } from './contract';
import { secureStorage } from '../storage/secureStorage';

export type RecordingStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface Recording {
  id: string;
  studentId: string;
  url: string;
  fileName: string;
  fileSizeBytes: number;
  contentType: string;
  reviewNotes?: string | null;
  reviewedBy?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  createdAt: string;
  accuracyScore?: number | null;
  scoreStatus?: 'PENDING' | 'SCORED' | 'UNAVAILABLE';
  // Recite-from-the-page (F2): mushaf page / surah the recitation covers.
  page?: number | null;
  surahId?: number | null;
  student?: { id: string; firstName: string; lastName: string; email: string };
}

export interface RecordingListParams {
  page?: number;
  pageSize?: number;
}

export interface ReviewRecordingBody {
  approved: boolean;
  notes?: string;
}

export const getRecordingStatus = (recording: Recording): RecordingStatus => {
  if (recording.approvedAt) return 'APPROVED';
  if (recording.rejectedAt) return 'REJECTED';
  return 'PENDING';
};

// ─── Audio file parts (web vs native) ────────────────────────────────────────
// On iOS/Android a multipart file part is the RN-specific `{ uri, name, type }`
// object. A browser's FormData accepts only a Blob: given that object it sends
// the string "[object Object]", the server sees no file, and every upload from
// the web site failed with "Audio file is required". On the web, a recording
// or a picked file is a `blob:` URL with no extension, so the name and type
// the screens derive from the URI are wrong too (the browser records
// audio/webm or audio/mp4). These helpers read the real Blob on the web and
// name the file after its actual type.

const WEB_AUDIO_EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};

export interface AudioUpload {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  /** Web only: the file's bytes, typed without codec parameters. */
  blob?: Blob;
}

export async function resolveAudioUpload(
  uri: string,
  fileName: string,
  contentType: string,
  sizeBytes: number
): Promise<AudioUpload> {
  if (Platform.OS !== 'web') return { fileName, contentType, sizeBytes };
  const raw = await (await fetch(uri)).blob();
  // "audio/webm;codecs=opus" → "audio/webm" (the server matches exact types)
  const type = (raw.type || contentType).split(';')[0].trim().toLowerCase();
  const ext = WEB_AUDIO_EXT[type];
  const stem = fileName.replace(/\.[^.]*$/, '').replace(/[\\/]/g, '-') || 'recording';
  return {
    fileName: ext ? `${stem}.${ext}` : fileName.replace(/[\\/]/g, '-'),
    contentType: ext ? type : contentType,
    sizeBytes: raw.size || sizeBytes,
    blob: new Blob([raw], { type: ext ? type : contentType }),
  };
}

export function appendAudioFile(formData: FormData, uri: string, file: AudioUpload): void {
  if (file.blob) formData.append('file', file.blob, file.fileName);
  else formData.append('file', { uri, name: file.fileName, type: file.contentType } as unknown as Blob);
}

export const recordingsApi = {
  list: async (params?: RecordingListParams): Promise<Recording[]> => {
    const res = expectStatus(
      await contractClient.call(mediaContracts.listRecordings, {
        query: params ? (params as never) : undefined,
      }),
      200
    );
    return res.body as unknown as Recording[];
  },

  // Alias matching task naming
  getRecordings: async (params?: RecordingListParams): Promise<Recording[]> => {
    return recordingsApi.list(params);
  },

  // HOLDOUT: multipart upload — the contract client is JSON-only; multer parses
  // this on the server before validation (pinned ordering).
  uploadRecording: async (formData: FormData): Promise<Recording> => {
    const res = await apiClient.post('/recordings', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      transformRequest: (data) => data,
    });
    return res.data;
  },

  /**
   * S3 flow: presign the blob, PUT it straight to S3/MinIO, then call
   * /files/complete to create the Recording row. Falls back to the legacy
   * multipart POST when the server has STORAGE_ENABLED off (503 response).
   */
  upload: async (
    fileUri: string,
    fileName: string,
    fileSize: number,
    contentType: string,
    page?: number,
    surahId?: number
  ): Promise<Recording> => {
    const file = await resolveAudioUpload(fileUri, fileName, contentType, fileSize);
    try {
      return await recordingsApi.uploadViaS3(
        fileUri,
        file.fileName,
        file.sizeBytes,
        file.contentType,
        page,
        surahId,
        file.blob
      );
    } catch (err: unknown) {
      const status =
        (err as { response?: { status?: number } })?.response?.status ?? (err as { status?: number })?.status;
      const message = (err as Error)?.message ?? '';
      // Only fall back on "server has storage disabled" — not on network/S3 errors.
      if (status === 503 || message.includes('Object storage is not enabled')) {
        const formData = new FormData();
        appendAudioFile(formData, fileUri, file);
        formData.append('fileName', file.fileName);
        formData.append('fileSizeBytes', String(file.sizeBytes));
        formData.append('contentType', file.contentType);
        if (page != null) formData.append('page', String(page));
        if (surahId != null) formData.append('surahId', String(surahId));
        return recordingsApi.uploadRecording(formData);
      }
      throw err;
    }
  },

  uploadViaS3: async (
    fileUri: string,
    fileName: string,
    fileSize: number,
    contentType: string,
    page?: number,
    surahId?: number,
    preloaded?: Blob
  ): Promise<Recording> => {
    // 1) Presign
    const presign = expectStatus(
      await contractClient.call(mediaContracts.presignUpload, {
        body: { fileName, contentType, fileSizeBytes: fileSize, kind: 'recording' } as never,
      }),
      201
    );
    const { storageKey, uploadUrl } = presign.body as { storageKey: string; uploadUrl: string };

    // 2) PUT the blob (fetch handles file:// URIs in RN; web callers pass a blob URL)
    const blob = preloaded ?? (await (await fetch(fileUri)).blob());
    const put = await fetch(uploadUrl, { method: 'PUT', body: blob, headers: { 'Content-Type': contentType } });
    if (!put.ok) throw new Error(`S3 upload failed (${put.status})`);

    // 3) Complete → create the Recording row
    const complete = expectStatus(
      await contractClient.call(mediaContracts.completeUpload, {
        body: {
          storageKey,
          recording: {
            fileName,
            fileSizeBytes: fileSize,
            contentType,
            ...(page != null ? { page } : {}),
            ...(surahId != null ? { surahId } : {}),
          },
        } as never,
      }),
      200
    );
    return (complete.body as { recording: Recording }).recording;
  },

  reviewRecording: async (id: string, body: ReviewRecordingBody): Promise<Recording> => {
    const res = expectStatus(
      await contractClient.call(mediaContracts.reviewRecording, {
        params: { id },
        body: body as never, // contract pins NO validation; body passes through untyped
      }),
      200
    );
    return res.body as unknown as Recording;
  },

  deleteRecording: async (id: string): Promise<{ message: string }> => {
    const res = expectStatus(await contractClient.call(mediaContracts.deleteRecording, { params: { id } }), 200);
    return res.body as unknown as { message: string };
  },

  /**
   * Where a stored recording can actually be fetched. `recording.url` is a
   * storage key (`/uploads/…` or `recordings/…`) that no server route serves;
   * the only route that returns the audio is the download route, which also
   * accepts the token as a query parameter. Returns null when no CDN URL
   * applies and there is no token to authenticate with.
   */
  recordingStreamUrl: async (recording: Pick<Recording, 'id' | 'url'>): Promise<string | null> => {
    if (/^https?:\/\//i.test(recording.url ?? '')) return recording.url;
    const token = await secureStorage.getItem('auth_token');
    if (!token) return null;
    return `${API_ORIGIN}/api/v1/files/recordings/${recording.id}?token=${encodeURIComponent(token)}`;
  },

  // HOLDOUT: browser download — the audio file opens in the system browser
  // with the pinned ?token= auth; no JSON transport involved. Mirrors
  // reportsApi.downloadReport exactly.
  downloadRecording: async (id: string): Promise<void> => {
    const token = (await secureStorage.getItem('auth_token')) ?? '';
    const url = `${API_ORIGIN}/api/v1/files/recordings/${id}?token=${encodeURIComponent(token)}`;
    await WebBrowser.openBrowserAsync(url);
  },
};
