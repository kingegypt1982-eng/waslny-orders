import { createReadStream, Dirent } from 'fs';
import { mkdir, readdir, stat, unlink, writeFile } from 'fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'path';
import { contentTypeFromKey } from './document-content';
import { StorageRequestError, StoredObject, ObjectStorage } from './object-storage';

const MAX_LIST_DEPTH = 8;

/**
 * Development/test fallback. Production never selects this adapter: the shared
 * service requires an explicit absolute UPLOADS_DIR and a non-production env.
 */
export class LocalObjectStorage implements ObjectStorage {
  private readonly root: string;

  constructor(root: string) {
    if (!isAbsolute(root)) throw new Error('Local storage root must be absolute');
    this.root = resolve(root);
  }

  async put(key: string, data: Buffer, _contentType: string): Promise<void> {
    const path = this.resolveKey(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      // `wx` mirrors the bucket's upsert:false contract.
      await writeFile(path, data, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new StorageRequestError(409);
      throw error;
    }
  }

  async get(key: string): Promise<StoredObject | null> {
    const path = this.resolveKey(key);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return {
        stream: createReadStream(path),
        contentType: contentTypeFromKey(key),
        size: info.size,
        key,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    const path = this.resolveKey(key);
    try {
      return (await stat(path)).isFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    const path = this.resolveKey(key);
    try {
      await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = this.normalizePrefix(prefix);
    const folder = this.resolveKey(normalized.replace(/\/+$/, '') || '.');
    const keys: string[] = [];
    await this.walk(folder, normalized === '/' ? '' : normalized, 0, keys);
    return keys;
  }

  private async walk(folder: string, keyPrefix: string, depth: number, out: string[]): Promise<void> {
    if (depth > MAX_LIST_DEPTH) return;
    let entries: Dirent[];
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const childKey = `${keyPrefix}${entry.name}`;
      if (entry.isDirectory()) {
        await this.walk(resolve(folder, entry.name), `${childKey}/`, depth + 1, out);
      } else if (entry.isFile()) {
        out.push(childKey);
      }
    }
  }

  private normalizePrefix(prefix: string): string {
    const normalized = prefix.replace(/\\/g, '/').replace(/^\/+/, '');
    return normalized.endsWith('/') ? normalized : `${normalized}/`;
  }

  /** Rejects traversal regardless of what the caller passed. */
  private resolveKey(key: string): string {
    const normalized = key.replace(/\\/g, '/');
    if (!normalized || normalized.startsWith('/') || normalized.includes('\0')) {
      throw new StorageRequestError(400);
    }
    const path = resolve(this.root, normalized);
    const rel = relative(this.root, path);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new StorageRequestError(400);
    }
    return path;
  }
}
