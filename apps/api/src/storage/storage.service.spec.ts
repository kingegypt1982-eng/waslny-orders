import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { STORAGE_UNAVAILABLE_MESSAGE } from './object-storage';
import { StorageService } from './storage.service';

function config(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

describe('StorageService configuration', () => {
  const tempDirs: string[] = [];
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'captain-storage-'));
    tempDirs.push(dir);
    return dir;
  }

  it('boots without storage and answers 503 everywhere, warning once without values', async () => {
    const service = new StorageService(
      config({ NODE_ENV: 'production', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }),
    );

    expect(service.configured).toBe(false);
    const calls = [
      () => service.put('captains/u1/identity/a.jpg', Buffer.from('x'), 'image/jpeg'),
      () => service.get('captains/u1/identity/a.jpg'),
      () => service.exists('captains/u1/identity/a.jpg'),
      () => service.delete('captains/u1/identity/a.jpg'),
      () => service.list('captains/u1/'),
    ];
    for (const call of calls) {
      let caught: any;
      try {
        await call();
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ status: 503 });
      expect(caught.getResponse().message).toBe(STORAGE_UNAVAILABLE_MESSAGE);
    }

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0][0]);
    expect(message).toContain('SUPABASE_URL');
    expect(message).not.toContain('captains/');
  });

  it('uses an absolute UPLOADS_DIR as the development/test fallback', async () => {
    const dir = tempDir();
    const service = new StorageService(
      config({ NODE_ENV: 'test', UPLOADS_DIR: dir, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }),
    );

    expect(service.configured).toBe(true);
    await service.put('captains/u1/identity/a.jpg', Buffer.from('jpeg'), 'image/jpeg');

    expect(await service.exists('captains/u1/identity/a.jpg')).toBe(true);
    expect(await service.list('captains/u1/')).toEqual(['captains/u1/identity/a.jpg']);
    const object = await service.get('captains/u1/identity/a.jpg');
    expect(object).not.toBeNull();
    expect(object?.contentType).toBe('image/jpeg');
    expect(await readAll(object!.stream)).toBe('jpeg');

    await service.delete('captains/u1/identity/a.jpg');
    expect(await service.exists('captains/u1/identity/a.jpg')).toBe(false);
  });

  it('never enables the local fallback in production', () => {
    const service = new StorageService(
      config({ NODE_ENV: 'production', UPLOADS_DIR: tempDir() }),
    );

    expect(service.configured).toBe(false);
  });

  it('requires an absolute local directory', () => {
    const service = new StorageService(
      config({ NODE_ENV: 'test', UPLOADS_DIR: 'relative/uploads' }),
    );

    expect(service.configured).toBe(false);
  });

  it('enables the Supabase adapter when both values are present', () => {
    const service = new StorageService(
      config({
        NODE_ENV: 'production',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'fake-service-role-key',
      }),
    );

    expect(service.configured).toBe(true);
  });

  it('normalizes adapter failures without leaking keys', async () => {
    const service = new StorageService(
      config({ NODE_ENV: 'test', UPLOADS_DIR: tempDir() }),
    );

    let caught: any;
    try {
      await service.put('../escape.jpg', Buffer.from('x'), 'image/jpeg');
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ status: 503 });
    expect(warn).toHaveBeenCalledWith('Captain document storage upload failed');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('escape.jpg');
  });
});
