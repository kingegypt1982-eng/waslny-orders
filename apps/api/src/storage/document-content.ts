export interface DetectedDocumentContent {
  extension: '.jpg' | '.png' | '.pdf';
  contentType: 'image/jpeg' | 'image/png' | 'application/pdf';
}

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

function startsWith(buffer: Buffer, signature: number[]): boolean {
  if (buffer.length < signature.length) return false;
  return signature.every((byte, index) => buffer[index] === byte);
}

/**
 * Detects the real document kind from its magic bytes. The client-declared
 * MIME type and filename are deliberately ignored: both are attacker-controlled.
 */
export function detectDocumentContent(buffer: Buffer | undefined): DetectedDocumentContent | null {
  if (!buffer || buffer.length < 3) return null;
  if (startsWith(buffer, PDF)) return { extension: '.pdf', contentType: 'application/pdf' };
  if (startsWith(buffer, JPEG)) return { extension: '.jpg', contentType: 'image/jpeg' };
  if (startsWith(buffer, PNG)) return { extension: '.png', contentType: 'image/png' };
  return null;
}

/** Content type for keys whose extension is the source of truth (storage GET). */
export function contentTypeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}
