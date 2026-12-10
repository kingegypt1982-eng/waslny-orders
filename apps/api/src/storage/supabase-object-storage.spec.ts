import { LIST_TIMEOUT_MS, SupabaseObjectStorage } from './supabase-object-storage';
import { StorageRequestError } from './object-storage';

const BASE = 'https://example.supabase.co/storage/v1';
const BUCKET = 'captain-documents';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

describe('SupabaseObjectStorage', () => {
  const originalFetch = global.fetch;
  let storage: SupabaseObjectStorage;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    storage = new SupabaseObjectStorage('https://example.supabase.co', 'fake-service-role-key', BUCKET);
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('uploads to a generated private bucket key with upsert disabled', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await storage.put(
      'captains/u1/identity/a.jpg',
      Buffer.from('jpeg-bytes'),
      'image/jpeg',
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/object/${BUCKET}/captains/u1/identity/a.jpg`);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      authorization: 'Bearer fake-service-role-key',
      apikey: 'fake-service-role-key',
      'content-type': 'image/jpeg',
      'x-upsert': 'false',
    });
    expect(Buffer.from(init.body as Uint8Array).toString()).toBe('jpeg-bytes');
  });

  it('returns a streaming object with a safe content type', async () => {
    fetchMock.mockResolvedValue(
      new Response('jpeg-bytes', {
        status: 200,
        headers: { 'content-type': 'image/jpeg; charset=binary', 'content-length': '10' },
      }),
    );

    const object = await storage.get('captains/u1/identity/a.jpg');

    expect(object).not.toBeNull();
    expect(object?.key).toBe('captains/u1/identity/a.jpg');
    expect(object?.contentType).toBe('image/jpeg');
    expect(object?.size).toBe(10);
    expect(await readAll(object!.stream)).toBe('jpeg-bytes');
  });

  it('falls back to the key extension when the provider sends an unexpected type', async () => {
    fetchMock.mockResolvedValue(
      new Response('pdf-bytes', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    const object = await storage.get('captains/u1/license/a.pdf');

    expect(object?.contentType).toBe('application/pdf');
  });

  it('returns null when the object is missing', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));

    await expect(storage.get('captains/u1/identity/gone.jpg')).resolves.toBeNull();
  });

  it('deletes by prefix and tolerates an already missing object', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    await storage.delete('captains/u1/identity/a.jpg');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/object/${BUCKET}`);
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(String(init.body))).toEqual({
      prefixes: ['captains/u1/identity/a.jpg'],
    });

    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(storage.delete('captains/u1/identity/gone.jpg')).resolves.toBeUndefined();
  });

  it('recursively lists folders and returns only file keys', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { prefix: string };
      if (body.prefix === 'captains/u1/') {
        return jsonResponse([
          { name: 'identity', id: null },
          { name: 'a.jpg', id: '1' },
        ]);
      }
      if (body.prefix === 'captains/u1/identity/') {
        return jsonResponse([{ name: 'b.jpg', id: '2' }]);
      }
      return jsonResponse([]);
    });

    const keys = await storage.list('captains/u1/');
    expect(keys).toHaveLength(2);
    expect(keys).toEqual(
      expect.arrayContaining(['captains/u1/a.jpg', 'captains/u1/identity/b.jpg']),
    );
  });

  it('uses a short timeout for listing and existence checks', async () => {
    expect(LIST_TIMEOUT_MS).toBeGreaterThanOrEqual(3_000);
    expect(LIST_TIMEOUT_MS).toBeLessThanOrEqual(5_000);

    const timeout = jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => new AbortController().signal);

    fetchMock.mockResolvedValue(jsonResponse([{ name: 'a.jpg', id: '1' }]));
    await storage.list('captains/u1/');
    expect(timeout).toHaveBeenLastCalledWith(4_000);

    await storage.exists('captains/u1/identity/a.jpg');
    expect(timeout).toHaveBeenLastCalledWith(4_000);

    fetchMock.mockResolvedValue(
      new Response('bytes', { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    );
    await storage.get('captains/u1/identity/a.jpg');
    expect(timeout).toHaveBeenLastCalledWith(20_000);

    timeout.mockRestore();
  });

  it('checks existence without downloading the object', async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ name: 'a.jpg', id: '1' }]));

    await expect(storage.exists('captains/u1/identity/a.jpg')).resolves.toBe(true);

    fetchMock.mockResolvedValue(jsonResponse([]));
    await expect(storage.exists('captains/u1/identity/gone.jpg')).resolves.toBe(false);
  });

  it('turns provider failures into a status-only error without the body', async () => {
    fetchMock.mockResolvedValue(
      new Response('secret provider detail for captains/u1/a.jpg', { status: 500 }),
    );

    let caught: any;
    try {
      await storage.put('captains/u1/a.jpg', Buffer.from('x'), 'image/jpeg');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StorageRequestError);
    expect(caught.status).toBe(500);
    expect(caught.message).toBe('Object storage request failed');
    expect(JSON.stringify(caught)).not.toContain('captains/u1');
  });
});
