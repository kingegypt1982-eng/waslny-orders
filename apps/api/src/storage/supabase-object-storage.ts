import { Readable } from 'stream';
import { contentTypeFromKey } from './document-content';
import { ObjectStorage, StorageRequestError, StoredObject } from './object-storage';

interface StorageListEntry {
  name?: unknown;
  id?: unknown;
}

const PAGE_SIZE = 1000;
const MAX_LIST_DEPTH = 8;
const REQUEST_TIMEOUT_MS = 20_000;
/** Listing/existence checks sit on profile and approval paths, so fail fast. */
export const LIST_TIMEOUT_MS = 4_000;

/**
 * Thin Supabase Storage REST client. We use `fetch` rather than
 * `@supabase/supabase-js` because the API only needs five object operations,
 * and `fetch` lets us stream downloads without buffering the whole file. It
 * also keeps the production dependency surface (and the lockfile) unchanged.
 */
export class SupabaseObjectStorage implements ObjectStorage {
  private readonly storageBase: string;
  private readonly bucket: string;
  private readonly serviceRoleKey: string;

  constructor(supabaseUrl: string, serviceRoleKey: string, bucket: string) {
    const base = supabaseUrl.trim().replace(/\/+$/, '');
    this.storageBase = base.endsWith('/storage/v1') ? base : `${base}/storage/v1`;
    this.bucket = bucket;
    this.serviceRoleKey = serviceRoleKey;
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    const response = await this.request(this.objectUrl(key), {
      method: 'POST',
      headers: {
        ...this.authHeaders(),
        'content-type': contentType,
        // Never overwrite: generated keys are unique and a duplicate must fail.
        'x-upsert': 'false',
      },
      // A Uint8Array view satisfies the DOM BodyInit type; Buffer is accepted at
      // runtime but not by the TypeScript lib used for this workspace.
      body: new Uint8Array(data),
    });
    if (!response.ok) throw new StorageRequestError(response.status);
  }

  async get(key: string): Promise<StoredObject | null> {
    const response = await this.request(this.objectUrl(key), {
      method: 'GET',
      headers: this.authHeaders(),
    });
    if (await this.looksMissing(response)) return null;
    if (!response.ok) throw new StorageRequestError(response.status);
    if (!response.body) return null;

    const header = response.headers.get('content-type')?.split(';')[0]?.trim();
    const contentType = header && /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(header)
      ? header
      : contentTypeFromKey(key);
    const length = Number(response.headers.get('content-length') ?? '');
    return {
      stream: Readable.fromWeb(response.body as never),
      contentType,
      key,
      ...(Number.isFinite(length) && length > 0 ? { size: length } : {}),
    };
  }

  async exists(key: string): Promise<boolean> {
    const slash = key.lastIndexOf('/');
    const folder = slash >= 0 ? key.slice(0, slash + 1) : '';
    const name = key.slice(slash + 1);
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await this.listPage(folder, offset);
      if (page.some((entry) => entry.name === name && entry.id)) return true;
      if (page.length < PAGE_SIZE) return false;
    }
  }

  async delete(key: string): Promise<void> {
    const response = await this.request(`${this.storageBase}/object/${encodeURIComponent(this.bucket)}`, {
      method: 'DELETE',
      headers: { ...this.authHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ prefixes: [key] }),
    });
    if (response.ok) return;
    // Deleting a key that is already gone (e.g. a legacy local path) is not an
    // error for the replacement flow.
    if (await this.looksMissing(response)) return;
    throw new StorageRequestError(response.status);
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = prefix.replace(/\\/g, '/').replace(/^\/+/, '');
    const folder = normalized.endsWith('/') ? normalized : `${normalized}/`;
    const keys: string[] = [];
    await this.walk(folder, 0, keys);
    return keys;
  }

  private async walk(folder: string, depth: number, out: string[]): Promise<void> {
    if (depth > MAX_LIST_DEPTH) return;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await this.listPage(folder, offset);
      for (const entry of page) {
        const name = typeof entry.name === 'string' ? entry.name : '';
        if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) continue;
        const key = `${folder}${name}`;
        // File entries carry an id; folder entries have `id: null`.
        if (entry.id) out.push(key);
        else await this.walk(`${key}/`, depth + 1, out);
      }
      if (page.length < PAGE_SIZE) return;
    }
  }

  private async listPage(prefix: string, offset: number): Promise<StorageListEntry[]> {
    const response = await this.request(
      `${this.storageBase}/object/list/${encodeURIComponent(this.bucket)}`,
      {
        method: 'POST',
        headers: { ...this.authHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          prefix,
          limit: PAGE_SIZE,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        }),
      },
      LIST_TIMEOUT_MS,
    );
    if (!response.ok) throw new StorageRequestError(response.status);
    const data: unknown = await response.json().catch(() => null);
    return Array.isArray(data) ? (data as StorageListEntry[]) : [];
  }

  private objectUrl(key: string): string {
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    return `${this.storageBase}/object/${encodeURIComponent(this.bucket)}/${encodedKey}`;
  }

  private authHeaders(): Record<string, string> {
    return {
      authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
    };
  }

  private request(
    url: string,
    init: RequestInit,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  }

  private async looksMissing(response: Response): Promise<boolean> {
    if (response.status === 404) return true;
    if (response.status !== 400) return false;
    // Storage deployments differ between 400/not_found and 404/NoSuchKey.
    const body = await response.text().catch(() => '');
    return /not.?found|nosuchkey/i.test(body);
  }
}
