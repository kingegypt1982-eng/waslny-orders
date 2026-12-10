import { ServiceUnavailableException } from '@nestjs/common';
import {
  DOCUMENT_VERIFICATION_UNAVAILABLE_MESSAGE,
  ObjectStorage,
} from './object-storage';
import {
  DOCUMENT_FIELDS,
  DOCUMENT_LABELS,
  DOCUMENT_TYPES,
  DocumentState,
  DocumentType,
  belongsToCaptain,
  captainDocumentPrefix,
  storedDocumentKey,
} from './document-types';

export type DocumentStates = Record<DocumentType, DocumentState>;

type ProfileLike = Record<string, unknown> | null | undefined;

/**
 * States used when storage cannot be reached. A database key proves only that
 * an upload was recorded, not that the object is still present, so it becomes
 * `unknown` rather than pretending the document is safely stored.
 */
export function unknownDocumentStates(profile: ProfileLike): DocumentStates {
  const states = {} as DocumentStates;
  for (const type of DOCUMENT_TYPES) {
    states[type] = storedDocumentKey(profile?.[DOCUMENT_FIELDS[type]]) ? 'unknown' : 'pending';
  }
  return states;
}

/**
 * Resolves every captain document to `uploaded | pending | missing`.
 *
 * `pending` means the profile still stores `PENDING_UPLOAD` (or nothing);
 * `missing` means the database points to a key that is not present in the
 * bucket. The captain folder is listed once instead of one HEAD request per
 * document. When the listing itself fails every saved key becomes `unknown`,
 * so a storage outage never breaks the profile endpoint and never claims a
 * document that could not be verified.
 */
export async function resolveDocumentStates(
  storage: ObjectStorage,
  userId: string,
  profile: ProfileLike,
): Promise<DocumentStates> {
  const states = {} as DocumentStates;
  const saved: Partial<Record<DocumentType, string>> = {};

  for (const type of DOCUMENT_TYPES) {
    const key = storedDocumentKey(profile?.[DOCUMENT_FIELDS[type]]);
    if (!key) {
      states[type] = 'pending';
    } else {
      saved[type] = key;
      states[type] = 'missing';
    }
  }

  if (Object.keys(saved).length === 0) return states;

  let keys: Set<string>;
  try {
    keys = new Set(await storage.list(captainDocumentPrefix(userId)));
  } catch {
    // No key or provider detail is logged; the caller only needs a usable view.
    return unknownDocumentStates(profile);
  }

  for (const [type, key] of Object.entries(saved) as [DocumentType, string][]) {
    states[type] = belongsToCaptain(key, userId) && keys.has(key) ? 'uploaded' : 'missing';
  }
  return states;
}

const ALWAYS_REQUIRED: DocumentType[] = [
  'identity',
  'identity-back',
  'license',
  'license-back',
  'vehicle',
  'vehicle-back',
  'profile-photo',
];

/** The vehicle photo is only mandatory for applications that can be approved. */
export function requiredDocumentTypes(status: string | null | undefined): DocumentType[] {
  if (status === 'PENDING' || status === 'REJECTED') return [...ALWAYS_REQUIRED, 'vehicle-photo'];
  return [...ALWAYS_REQUIRED];
}

/**
 * Returns the required documents that are not actually present in storage.
 * Absent database values and absent bucket objects are both reported. Storage
 * errors (including the unconfigured 503) propagate on purpose: approval must
 * never succeed when existence cannot be verified.
 */
export async function missingRequiredDocuments(
  storage: ObjectStorage,
  userId: string,
  profile: ProfileLike,
): Promise<DocumentType[]> {
  const required = requiredDocumentTypes(profile?.status as string | undefined);
  const missing: DocumentType[] = [];
  const saved = new Map<DocumentType, string>();

  for (const type of required) {
    const key = storedDocumentKey(profile?.[DOCUMENT_FIELDS[type]]);
    if (!key) missing.push(type);
    else saved.set(type, key);
  }

  if (saved.size === 0) return missing;

  let keys: Set<string>;
  try {
    keys = new Set(await storage.list(captainDocumentPrefix(userId)));
  } catch {
    // Approval must never proceed when existence could not be verified, even
    // when the database still contains a key for every required document.
    throw new ServiceUnavailableException(DOCUMENT_VERIFICATION_UNAVAILABLE_MESSAGE);
  }
  for (const [type, key] of saved) {
    if (!belongsToCaptain(key, userId) || !keys.has(key)) missing.push(type);
  }

  return missing;
}

/** Arabic document names, used by approval errors so admins know what to fix. */
export function describeDocuments(types: DocumentType[]): string {
  return types.map((type) => DOCUMENT_LABELS[type]).join('، ');
}
