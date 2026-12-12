import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConfiguredObjectStorage } from './configured-object-storage';
import { PROOF_STORAGE_UNAVAILABLE_MESSAGE } from './object-storage';

export const DEFAULT_PROOFS_BUCKET = 'order-proofs';

/**
 * Private storage for order photos (pickup invoice, delivery proof and
 * purchase invoice). It follows the same configuration and 503 contract as
 * captain documents, but writes to its own bucket so a deployment can scope
 * retention and access separately.
 *
 * Keys are `orders/{orderId}/{pickup|delivery|invoice}/{uuid}.{ext}`.
 */
@Injectable()
export class OrderProofStorageService extends ConfiguredObjectStorage {
  constructor(config: ConfigService) {
    super(config, {
      bucket: config.get<string>('SUPABASE_PROOFS_BUCKET')?.trim() || DEFAULT_PROOFS_BUCKET,
      label: 'Order proof storage',
      unavailableMessage: PROOF_STORAGE_UNAVAILABLE_MESSAGE,
    });
  }
}
