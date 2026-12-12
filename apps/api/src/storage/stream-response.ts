import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { basename } from 'path';
import { StoredObject } from './object-storage';

/**
 * Streams a private stored object with the headers every authenticated
 * document/proof response must carry. Shared caches never store the body and
 * browsers must not sniff a different content type.
 */
export function streamStoredObject(res: Response, object: StoredObject): StreamableFile {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return new StreamableFile(object.stream, {
    type: object.contentType,
    disposition: `inline; filename="${basename(object.key ?? 'file')}"`,
    ...(object.size ? { length: object.size } : {}),
  });
}
