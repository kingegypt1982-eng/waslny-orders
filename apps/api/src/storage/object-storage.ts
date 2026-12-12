import { Readable } from 'stream';

export interface StoredObject {
  stream: Readable;
  contentType: string;
  size?: number;
  /** Object key, used only to derive an inline filename for the response. */
  key?: string;
}

/**
 * Minimal object-storage contract used by captain documents. Keeping it this
 * small lets tests use an in-memory implementation and lets development fall
 * back to the local filesystem without touching the controllers.
 */
export interface ObjectStorage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Returns every object key under `prefix` (recursively). */
  list(prefix: string): Promise<string[]>;
}

/**
 * Internal error that only carries an HTTP status. Provider error bodies can
 * contain object keys, so they are never attached to this error or logged.
 */
export class StorageRequestError extends Error {
  constructor(readonly status?: number) {
    super('Object storage request failed');
    this.name = 'StorageRequestError';
  }
}

export const STORAGE_UNAVAILABLE_MESSAGE =
  'تخزين المستندات غير متاح حالياً. حاول مرة أخرى بعد قليل.';

/** Sent when the database points at a key that is no longer in the bucket. */
export const MISSING_DOCUMENT_MESSAGE = 'الملف مفقود، يلزم إعادة الرفع.';

/** Sent when approval cannot verify the documents because storage is unavailable. */
export const DOCUMENT_VERIFICATION_UNAVAILABLE_MESSAGE =
  'تعذّر التحقق من المستندات، حاول لاحقاً.';

/** Sent when a captain upload does not match a supported magic-byte signature. */
export const INVALID_DOCUMENT_MESSAGE =
  'صيغة الملف غير مدعومة. المسموح فقط: PDF أو JPG أو PNG.';

/** Sent when order-proof storage is not configured (or the provider fails). */
export const PROOF_STORAGE_UNAVAILABLE_MESSAGE =
  'مساحة تخزين ملفات الطلبات غير متاحة حاليًا. حاول مرة أخرى بعد قليل.';

/**
 * Sent when a database row points at a legacy/lost proof key. The API never
 * fails on missing files: clients render this as «غير متاح».
 */
export const PROOF_FILE_UNAVAILABLE_MESSAGE = 'الملف غير متاح';
