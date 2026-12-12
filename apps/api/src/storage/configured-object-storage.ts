import { HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAbsolute } from 'path';
import { LocalObjectStorage } from './local-object-storage';
import { ObjectStorage, StoredObject } from './object-storage';
import { SupabaseObjectStorage } from './supabase-object-storage';

export interface ConfiguredObjectStorageOptions {
  /** Private Supabase bucket used when Supabase credentials are configured. */
  bucket: string;
  /** Human-readable service name used in warnings; never contains values. */
  label: string;
  /** User-facing 503 message returned for every storage operation. */
  unavailableMessage: string;
}

/**
 * Shared adapter selection for the two private buckets the API owns
 * (captain documents and order proofs).
 *
 * Production uses Supabase Storage. Development and tests may use an absolute
 * `UPLOADS_DIR`; that local adapter is never selected in production. When
 * neither source is configured the API still boots and every operation
 * answers 503, so a missing environment variable is never mistaken for a lost
 * file.
 */
export abstract class ConfiguredObjectStorage implements ObjectStorage {
  protected readonly logger: Logger;
  private readonly adapter: ObjectStorage | null;
  private readonly unavailableMessage: string;
  private readonly label: string;

  protected constructor(config: ConfigService, options: ConfiguredObjectStorageOptions) {
    this.logger = new Logger(options.label.replace(/\s+/g, ''));
    this.unavailableMessage = options.unavailableMessage;
    this.label = options.label;

    const supabaseUrl = config.get<string>('SUPABASE_URL')?.trim();
    const serviceRoleKey = config.get<string>('SUPABASE_SERVICE_ROLE_KEY')?.trim();
    const uploadsDir = config.get<string>('UPLOADS_DIR')?.trim();
    const isProduction = config.get<string>('NODE_ENV') === 'production';

    if (supabaseUrl && serviceRoleKey) {
      this.adapter = new SupabaseObjectStorage(supabaseUrl, serviceRoleKey, options.bucket);
    } else if (!isProduction && uploadsDir && isAbsolute(uploadsDir)) {
      this.adapter = new LocalObjectStorage(uploadsDir);
    } else {
      this.adapter = null;
      // Logged once at boot. Only variable names are mentioned, never values.
      this.logger.warn(
        `${options.label} is not configured (SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY). `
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
    if (!this.adapter) throw new ServiceUnavailableException(this.unavailableMessage);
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
      this.logger.warn(`${this.label} ${operation} failed`);
      throw new ServiceUnavailableException(this.unavailableMessage);
    }
  }
}
