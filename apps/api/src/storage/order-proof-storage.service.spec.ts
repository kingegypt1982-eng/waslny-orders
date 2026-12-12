import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PROOF_STORAGE_UNAVAILABLE_MESSAGE } from './object-storage';
import { OrderProofStorageService } from './order-proof-storage.service';

function config(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

describe('OrderProofStorageService configuration', () => {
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
    const dir = mkdtempSync(join(tmpdir(), 'order-proofs-'));
    tempDirs.push(dir);
    return dir;
  }

  it('boots without proof storage and answers 503 with the proof message', async () => {
    const service = new OrderProofStorageService(
      config({ NODE_ENV: 'production', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }),
    );

    expect(service.configured).toBe(false);
    const calls = [
      () => service.put('orders/o1/pickup/a.jpg', Buffer.from('x'), 'image/jpeg'),
      () => service.get('orders/o1/pickup/a.jpg'),
      () => service.exists('orders/o1/pickup/a.jpg'),
      () => service.delete('orders/o1/pickup/a.jpg'),
      () => service.list('orders/o1/'),
    ];
    for (const call of calls) {
      let caught: any;
      try {
        await call();
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ status: 503 });
      expect(caught.getResponse().message).toBe(PROOF_STORAGE_UNAVAILABLE_MESSAGE);
    }

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0][0]);
    expect(message).toContain('SUPABASE_URL');
    expect(message).not.toContain('orders/');
  });

  it('uses an absolute UPLOADS_DIR as the development/test fallback', async () => {
    const dir = tempDir();
    const service = new OrderProofStorageService(
      config({ NODE_ENV: 'test', UPLOADS_DIR: dir, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }),
    );

    expect(service.configured).toBe(true);
    await service.put('orders/o1/pickup/a.png', Buffer.from('png'), 'image/png');

    expect(await service.exists('orders/o1/pickup/a.png')).toBe(true);
    expect(await service.list('orders/o1/')).toEqual(['orders/o1/pickup/a.png']);
    const object = await service.get('orders/o1/pickup/a.png');
    expect(object).not.toBeNull();
    expect(object?.contentType).toBe('image/png');
    expect(await readAll(object!.stream)).toBe('png');

    await service.delete('orders/o1/pickup/a.png');
    expect(await service.exists('orders/o1/pickup/a.png')).toBe(false);
  });

  it('never enables the local fallback in production', () => {
    const service = new OrderProofStorageService(
      config({ NODE_ENV: 'production', UPLOADS_DIR: tempDir() }),
    );

    expect(service.configured).toBe(false);
  });

  it('normalizes adapter failures without leaking keys', async () => {
    const service = new OrderProofStorageService(
      config({ NODE_ENV: 'test', UPLOADS_DIR: tempDir() }),
    );

    let caught: any;
    try {
      await service.put('../escape.jpg', Buffer.from('x'), 'image/jpeg');
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ status: 503 });
    expect(warn).toHaveBeenCalledWith('Order proof storage upload failed');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('escape.jpg');
  });
});
