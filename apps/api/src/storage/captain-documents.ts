import { ObjectStorage } from './object-storage';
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

/** States derived from the database alone, used when storage is unavailable. */
export function databaseDocumentStates(profile: ProfileLike): DocumentStates {
  const states = {} as DocumentStates;
  for (const type of DOCUMENT_TYPES) {
    states[type] = storedDocumentKey(profile?.[DOCUMENT_FIELDS[type]]) ? 'uploaded' : 'pending';
  }
  return states;
}

/**
 * Resolves every captain document to `uploaded | pending | missing`.
 *
 * `pending` means the profile still stores `PENDING_UPLOAD` (or nothing);
 * `missing` means the database points to a key that is not present in the
 * bucket. The captain folder is listed once instead of one HEAD request per
 * document. When the listing itself fails the database view is returned so a
 * storage outage never breaks the profile endpoint.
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
    return databaseDocumentStates(profile);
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

  const keys = new Set(await storage.list(captainDocumentPrefix(userId)));
  for (const [type, key] of saved) {
    if (!belongsToCaptain(key, userId) || !keys.has(key)) missing.push(type);
  }

  return missing;
}

/** Arabic document names, used by approval errors so admins know what to fix. */
export function describeDocuments(types: DocumentType[]): string {
  return types.map((type) => DOCUMENT_LABELS[type]).join('، ');
}
