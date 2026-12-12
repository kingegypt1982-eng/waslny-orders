import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConfiguredObjectStorage } from './configured-object-storage';
import { STORAGE_UNAVAILABLE_MESSAGE } from './object-storage';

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
export class StorageService extends ConfiguredObjectStorage {
  constructor(config: ConfigService) {
    super(config, {
      bucket: config.get<string>('SUPABASE_STORAGE_BUCKET')?.trim() || DEFAULT_STORAGE_BUCKET,
      label: 'Captain document storage',
      unavailableMessage: STORAGE_UNAVAILABLE_MESSAGE,
    });
  }
}
