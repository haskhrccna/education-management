/**
 * Supabase Storage backend of the storage service (STORAGE_PROVIDER=supabase).
 * Global fetch is mocked, so this checks the REST calls the service makes.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

type StorageService = typeof import('../services/storage.service');

const ENV = {
  STORAGE_PROVIDER: 'supabase',
  STORAGE_BUCKET: 'unit-bucket',
  SUPABASE_URL: 'https://example-ref.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJ.service.key',
};

let saved: NodeJS.ProcessEnv;
let fetchMock: jest.Mock;
const realFetch = global.fetch;

const load = (): StorageService => {
  let mod!: StorageService;
  jest.isolateModules(() => {
    mod = require('../services/storage.service');
  });
  return mod;
};

const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(status === 204 || (status === 200 && body === null) ? null : JSON.stringify(body), { status, headers });

beforeEach(() => {
  saved = { ...process.env };
  for (const key of Object.keys(process.env))
    if (key.startsWith('STORAGE_') || key.startsWith('SUPABASE_')) delete process.env[key];
  Object.assign(process.env, ENV);
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  process.env = saved;
  global.fetch = realFetch;
});

describe('storage.service on Supabase Storage', () => {
  it('is on with the Supabase URL and key alone, and off without them', () => {
    expect(load().isStorageEnabled()).toBe(true);
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(load().isStorageEnabled()).toBe(false);
  });

  it('returns a signed upload URL the app can PUT to', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { name: 'unit-bucket' })) // bucket create
      .mockResolvedValueOnce(reply(200, { url: '/object/upload/sign/unit-bucket/recordings/u1/x.m4a?token=abc' }));
    const result = await load().presignUpload('recordings/u1', 'a b.m4a', 'audio/mp4');

    expect(result.storageKey).toMatch(/^recordings\/u1\/[0-9a-f-]{36}-a_b\.m4a$/);
    expect(result.uploadUrl).toBe(
      'https://example-ref.supabase.co/storage/v1/object/upload/sign/unit-bucket/recordings/u1/x.m4a?token=abc'
    );
    const [bucketUrl, bucketInit] = fetchMock.mock.calls[0];
    expect(bucketUrl).toBe('https://example-ref.supabase.co/storage/v1/bucket');
    expect(JSON.parse(bucketInit.body)).toEqual({ id: 'unit-bucket', name: 'unit-bucket', public: false });
    expect(bucketInit.headers).toMatchObject({ apikey: 'eyJ.service.key', Authorization: 'Bearer eyJ.service.key' });
    const [signUrl, signInit] = fetchMock.mock.calls[1];
    expect(signUrl).toBe(
      `https://example-ref.supabase.co/storage/v1/object/upload/sign/unit-bucket/${result.storageKey}`
    );
    expect(signInit.method).toBe('POST');
  });

  it('treats an existing bucket as fine', async () => {
    fetchMock
      .mockResolvedValueOnce(
        reply(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
      )
      .mockResolvedValueOnce(reply(200, { url: '/object/upload/sign/unit-bucket/k?token=t' }));
    await expect(load().presignUpload('recordings/u1', 'a.m4a', 'audio/mp4')).resolves.toBeDefined();
  });

  it('confirms an upload by its size and 404s when it never landed', async () => {
    const svc = load();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'content-length': '1234' } }));
    await expect(svc.completeUpload('recordings/u1/k.m4a')).resolves.toEqual({
      url: 'recordings/u1/k.m4a',
      fileSizeBytes: 1234,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://example-ref.supabase.co/storage/v1/object/unit-bucket/recordings/u1/k.m4a'
    );
    expect(fetchMock.mock.calls[0][1].method).toBe('HEAD');

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 400 }));
    await expect(svc.completeUpload('recordings/u1/missing.m4a')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('uploads a generated PDF and deletes objects by prefix', async () => {
    const svc = load();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-')), 'r.pdf');
    fs.writeFileSync(file, 'pdf-bytes');
    fetchMock.mockResolvedValueOnce(reply(200, {})).mockResolvedValueOnce(reply(200, { Key: 'x' }));
    await svc.putFile(file, 'reports/r.pdf', 'application/pdf');
    const [putUrl, putInit] = fetchMock.mock.calls[1];
    expect(putUrl).toBe('https://example-ref.supabase.co/storage/v1/object/unit-bucket/reports/r.pdf');
    expect(putInit.method).toBe('POST');
    expect(putInit.headers).toMatchObject({ 'Content-Type': 'application/pdf', 'x-upsert': 'true' });
    expect(Buffer.from(putInit.body).toString()).toBe('pdf-bytes');

    fetchMock.mockResolvedValueOnce(reply(200, []));
    await svc.removeObject('reports/r.pdf');
    const [delUrl, delInit] = fetchMock.mock.calls[2];
    expect(delUrl).toBe('https://example-ref.supabase.co/storage/v1/object/unit-bucket');
    expect(delInit.method).toBe('DELETE');
    expect(JSON.parse(delInit.body)).toEqual({ prefixes: ['reports/r.pdf'] });
  });

  it('sends a new-style secret key in apikey only', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_SECRET_KEYS = JSON.stringify({ default: 'sb_secret_abc' });
    const svc = load();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await svc.assertObjectExists('recordings/u1/k.m4a');
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ apikey: 'sb_secret_abc' });
  });
});
