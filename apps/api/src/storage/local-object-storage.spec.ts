import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { LocalObjectStorage } from './local-object-storage';
import { StorageRequestError } from './object-storage';

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

describe('LocalObjectStorage', () => {
  let dir: string;
  let storage: LocalObjectStorage;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'captain-local-storage-'));
    storage = new LocalObjectStorage(dir);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('stores, lists, reads and deletes nested keys', async () => {
    await storage.put('captains/u1/identity/a.jpg', Buffer.from('jpeg'), 'image/jpeg');
    await storage.put('captains/u1/vehicle/b.pdf', Buffer.from('%PDF-'), 'application/pdf');

    expect(await storage.exists('captains/u1/identity/a.jpg')).toBe(true);
    expect(await storage.list('captains/u1/')).toEqual([
      'captains/u1/identity/a.jpg',
      'captains/u1/vehicle/b.pdf',
    ]);
    const object = await storage.get('captains/u1/vehicle/b.pdf');
    expect(object?.contentType).toBe('application/pdf');
    expect(object?.key).toBe('captains/u1/vehicle/b.pdf');
    expect(await readAll(object!.stream)).toBe('%PDF-');

    await storage.delete('captains/u1/identity/a.jpg');
    expect(await storage.exists('captains/u1/identity/a.jpg')).toBe(false);
  });

  it('mirrors the bucket upsert:false contract', async () => {
    await storage.put('captains/u1/identity/a.jpg', Buffer.from('jpeg'), 'image/jpeg');

    await expect(
      storage.put('captains/u1/identity/a.jpg', Buffer.from('jpeg'), 'image/jpeg'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('returns null for a missing object and tolerates deleting it', async () => {
    expect(await storage.get('captains/u1/missing.jpg')).toBeNull();
    await expect(storage.delete('captains/u1/missing.jpg')).resolves.toBeUndefined();
  });

  it.each(['../escape.jpg', '/absolute.jpg', 'captains/../../escape.jpg'])(
    'rejects traversal key %s',
    async (key) => {
      await expect(storage.get(key)).rejects.toBeInstanceOf(StorageRequestError);
      await expect(storage.put(key, Buffer.from('x'), 'image/jpeg')).rejects.toMatchObject({
        status: 400,
      });
    },
  );
});
