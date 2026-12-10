import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAbsolute } from 'path';
import { LocalObjectStorage } from './local-object-storage';
import { ObjectStorage, STORAGE_UNAVAILABLE_MESSAGE, StoredObject } from './object-storage';
import { SupabaseObjectStorage } from './supabase-object-storage';

export const DEFAULT_STORAGE_BUCKET = 'captain-documents';

/**
 * Single entry point for captain-document storage.
 *
 * Production uses the private Supabase Storage bucket configured through
 * `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`. Development and tests may use
 * an absolute `UPLOADS_DIR` instead, but the local adapter is never selected
 * in production. When neither source is configured the API still boots; every
 * storage call answers 503 with a user-facing message so a missing environment
 * variable can never be confused with a lost document.
 *
 * Provider failures are normalized here: no provider body, key, path or
 * credential ever reaches the caller or the logs (only the operation name).
 */
@Injectable()
export class StorageService implements ObjectStorage {
  private readonly logger = new Logger(StorageService.name);
  private readonly adapter: ObjectStorage | null;

  constructor(config: ConfigService) {
    const supabaseUrl = config.get<string>('SUPABASE_URL')?.trim();
    const serviceRoleKey = config.get<string>('SUPABASE_SERVICE_ROLE_KEY')?.trim();
    const bucket = config.get<string>('SUPABASE_STORAGE_BUCKET')?.trim() || DEFAULT_STORAGE_BUCKET;
    const uploadsDir = config.get<string>('UPLOADS_DIR')?.trim();
    const isProduction = config.get<string>('NODE_ENV') === 'production';

    if (supabaseUrl && serviceRoleKey) {
      this.adapter = new SupabaseObjectStorage(supabaseUrl, serviceRoleKey, bucket);
    } else if (!isProduction && uploadsDir && isAbsolute(uploadsDir)) {
      this.adapter = new LocalObjectStorage(uploadsDir);
    } else {
      this.adapter = null;
      // Logged once at boot. Only variable names are mentioned, never values.
      this.logger.warn(
        'Captain document storage is not configured (SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY). '
          + 'Uploads and downloads will answer 503 until it is.',
      );
    }
  }

  /** False when neither Supabase nor the local development adapter is usable. */
  get configured(): boolean {
    return this.adapter !== null;
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    await this.run('upload', (adapter) => adapter.put(key, data, contentType));
  }

  async get(key: string): Promise<StoredObject | null> {
    return this.run('download', (adapter) => adapter.get(key));
  }

  async exists(key: string): Promise<boolean> {
    return this.run('existence check', (adapter) => adapter.exists(key));
  }

  async delete(key: string): Promise<void> {
    await this.run('delete', (adapter) => adapter.delete(key));
  }

  async list(prefix: string): Promise<string[]> {
    return this.run('listing', (adapter) => adapter.list(prefix));
  }

  private requireAdapter(): ObjectStorage {
    if (!this.adapter) throw new ServiceUnavailableException(STORAGE_UNAVAILABLE_MESSAGE);
    return this.adapter;
  }

  /**
   * Runs one adapter operation. Adapter errors carry provider bodies and keys,
   * so they are never forwarded; the caller only receives a generic 503.
   */
  private async run<T>(operation: string, action: (adapter: ObjectStorage) => Promise<T>): Promise<T> {
    const adapter = this.requireAdapter();
    try {
      return await action(adapter);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // No key, path or provider message: only the operation name.
      this.logger.warn(`Captain document storage ${operation} failed`);
      throw new ServiceUnavailableException(STORAGE_UNAVAILABLE_MESSAGE);
    }
  }
}
