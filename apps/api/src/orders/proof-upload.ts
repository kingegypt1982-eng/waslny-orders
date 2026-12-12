import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';

/** Order photos live in the private `order-proofs` bucket (or UPLOADS_DIR in dev). */
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

export interface ProofPhotoInput {
  buffer: Buffer;
  size: number;
}

export type OrderProofKind = 'pickup' | 'delivery' | 'invoice';

const PROOF_KINDS: ReadonlySet<string> = new Set(['pickup', 'delivery', 'invoice']);
const SAFE_ORDER_ID = /^[A-Za-z0-9_-]+$/;

const JPEG_SIG = [0xff, 0xd8, 0xff];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF_SIG = [0x52, 0x49, 0x46, 0x46]; // 'RIFF'
const WEBP_SIG = [0x57, 0x45, 0x42, 0x50]; // 'WEBP' at offset 8

function startsWith(bytes: Buffer, signature: number[], offset = 0) {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** Detects the real image kind from magic bytes, never from the extension. */
export function detectProofImage(buffer: Buffer): { extension: string; mimeType: string } | null {
  if (buffer.length >= 3 && startsWith(buffer, JPEG_SIG)) return { extension: '.jpg', mimeType: 'image/jpeg' };
  if (buffer.length >= 8 && startsWith(buffer, PNG_SIG)) return { extension: '.png', mimeType: 'image/png' };
  if (buffer.length >= 12 && startsWith(buffer, RIFF_SIG) && startsWith(buffer, WEBP_SIG, 8)) {
    return { extension: '.webp', mimeType: 'image/webp' };
  }
  return null;
}

export function validateProofPhoto(file: ProofPhotoInput): { extension: string; mimeType: string } {
  if (!file?.buffer || file.size > PROOF_MAX_BYTES) {
    throw new BadRequestException('Photo must be at most 5 MB');
  }
  const kind = detectProofImage(file.buffer);
  if (!kind) throw new BadRequestException('Photo must be a real JPEG, PNG, or WebP image');
  return kind;
}

/** Windows `path.join` stores backslashes. Normalize so stored paths and prefix checks stay portable. */
export function toPosixPath(relativePath: string): string {
  return relativePath.split('\\').join('/');
}

/**
 * Builds the only key shape order photos may use. The UUID makes overwrites
 * impossible (`upsert:false`), so a failed upload can never replace a previous
 * photo silently.
 */
export function buildOrderProofKey(orderId: string, kind: OrderProofKind, extension: string): string {
  if (!SAFE_ORDER_ID.test(orderId)) throw new BadRequestException('Invalid order id');
  if (!PROOF_KINDS.has(kind)) throw new BadRequestException('Invalid proof type');
  return `orders/${orderId}/${kind}/${randomUUID()}${extension}`;
}

/** Normalizes a database value; legacy values (`proofs/...`) simply fail the guard below. */
export function normalizeOrderProofKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().replace(/\\/g, '/');
  if (!key || key.startsWith('/') || key.includes('\0')) return null;
  return key;
}

/**
 * A stored key must belong to this order and this exact kind. Anything else,
 * including the old local-disk `proofs/...` rows, is treated as unavailable.
 */
export function isOrderProofKeyForOrder(
  key: string | null,
  orderId: string,
  kind?: OrderProofKind,
): key is string {
  if (!key) return false;
  const segments = key.split('/');
  if (segments.length !== 4) return false;
  if (segments[0] !== 'orders' || segments[1] !== orderId) return false;
  if (!PROOF_KINDS.has(segments[2])) return false;
  if (kind && segments[2] !== kind) return false;
  const name = segments[3];
  return !!name && name !== '.' && name !== '..';
}

/** Content type for order photos, including WebP which the shared helper omits. */
export function proofContentTypeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}
