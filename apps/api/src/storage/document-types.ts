/**
 * Captain-document metadata shared by the captain and admin APIs.
 *
 * The wire format of `documentStates` is keyed by the same short document
 * types the mobile app already uses (`identity`, `identity-back`, ...).
 */
export const DOCUMENT_FIELDS = {
  identity: 'nationalIdDocument',
  'identity-back': 'nationalIdBackDocument',
  license: 'licenseDocument',
  'license-back': 'licenseBackDocument',
  vehicle: 'vehicleDocument',
  'vehicle-back': 'vehicleBackDocument',
  'vehicle-photo': 'vehiclePhotoDocument',
  'profile-photo': 'profilePhotoDocument',
} as const;

export type DocumentType = keyof typeof DOCUMENT_FIELDS;
export type DocumentField = (typeof DOCUMENT_FIELDS)[DocumentType];
export type DocumentState = 'uploaded' | 'pending' | 'missing' | 'unknown';

export const DOCUMENT_TYPES = Object.keys(DOCUMENT_FIELDS) as DocumentType[];

export const PENDING_UPLOAD = 'PENDING_UPLOAD';

/** Arabic labels used in admin-facing validation messages. */
export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  identity: 'بطاقة الرقم القومي (الوجه)',
  'identity-back': 'بطاقة الرقم القومي (الظهر)',
  license: 'رخصة القيادة (الوجه)',
  'license-back': 'رخصة القيادة (الظهر)',
  vehicle: 'رخصة المركبة (الوجه)',
  'vehicle-back': 'رخصة المركبة (الظهر)',
  'vehicle-photo': 'صورة الموتوسيكل',
  'profile-photo': 'الصورة الشخصية',
};

export function isDocumentType(type: string): type is DocumentType {
  return Object.prototype.hasOwnProperty.call(DOCUMENT_FIELDS, type);
}

export function documentField(type: string): DocumentField | null {
  return isDocumentType(type) ? DOCUMENT_FIELDS[type] : null;
}

/**
 * Normalizes a value stored in the database. Legacy rows may contain Windows
 * separators; both forms are accepted, but only relative keys are returned.
 */
export function storedDocumentKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\\/g, '/');
  if (!normalized || normalized === PENDING_UPLOAD) return null;
  return normalized;
}

/** Defense in depth for keys that come from the database or a storage listing. */
export function isSafeStorageKey(key: string): boolean {
  if (!key || key.startsWith('/') || key.includes('\\') || key.includes('\0')) return false;
  const segments = key.split('/');
  return segments.length > 0 && segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

export function captainDocumentPrefix(userId: string): string {
  return `captains/${userId}/`;
}

/** A document key belongs to exactly one captain; used by both read endpoints. */
export function belongsToCaptain(key: string, userId: string): boolean {
  return isSafeStorageKey(key) && key.startsWith(captainDocumentPrefix(userId));
}
