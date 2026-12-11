import { DocumentType, isDocumentType } from './document-types';

/**
 * Per-document review state requested by an admin.
 *
 * The column is additive (`CaptainProfile.documentReview`) so old clients keep
 * receiving every field they already know. Requests are stored as ISO strings
 * to keep the JSON shape stable across Prisma/Postgres versions.
 */
export const DOCUMENT_REVIEW_STATUSES = ['REQUESTED', 'SUBMITTED', 'APPROVED'] as const;

export type DocumentReviewStatus = (typeof DOCUMENT_REVIEW_STATUSES)[number];

export type DocumentReviewEntry = {
  status: DocumentReviewStatus;
  reason: string | null;
  requestedAt: string;
  requestedBy: string;
  submittedAt: string | null;
};

export type DocumentReviewMap = Partial<Record<DocumentType, DocumentReviewEntry>>;

/** Captain-facing projection: never includes the admin id. */
export type CaptainDocumentReview = Pick<
  DocumentReviewEntry,
  'status' | 'reason' | 'requestedAt' | 'submittedAt'
>;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStatus(value: unknown): value is DocumentReviewStatus {
  return DOCUMENT_REVIEW_STATUSES.includes(value as DocumentReviewStatus);
}

/** Tolerates missing or malformed JSON without throwing on legacy rows. */
export function readDocumentReviews(value: unknown): DocumentReviewMap {
  if (!isRecord(value)) return {};
  const reviews: DocumentReviewMap = {};
  for (const [type, raw] of Object.entries(value)) {
    if (!isDocumentType(type) || !isRecord(raw)) continue;
    if (!isStatus(raw.status)) continue;
    if (typeof raw.requestedAt !== 'string' || !raw.requestedAt) continue;
    if (typeof raw.requestedBy !== 'string' || !raw.requestedBy) continue;
    reviews[type] = {
      status: raw.status,
      reason: typeof raw.reason === 'string' ? raw.reason : null,
      requestedAt: raw.requestedAt,
      requestedBy: raw.requestedBy,
      submittedAt: typeof raw.submittedAt === 'string' ? raw.submittedAt : null,
    };
  }
  return reviews;
}

/** The captain sees the reason and timestamps, but not which admin asked. */
export function documentReviewsForCaptain(value: unknown): Record<string, CaptainDocumentReview> {
  const reviews = readDocumentReviews(value);
  const projected: Record<string, CaptainDocumentReview> = {};
  for (const [type, review] of Object.entries(reviews) as [DocumentType, DocumentReviewEntry][]) {
    projected[type] = {
      status: review.status,
      reason: review.reason,
      requestedAt: review.requestedAt,
      submittedAt: review.submittedAt,
    };
  }
  return projected;
}

/** True when any document was uploaded again after an admin request. */
export function hasSubmittedDocumentReview(value: unknown): boolean {
  return Object.values(readDocumentReviews(value)).some((review) => review.status === 'SUBMITTED');
}

export function requestDocumentReupload(
  value: unknown,
  type: DocumentType,
  reason: string,
  adminId: string,
  at: Date = new Date(),
): DocumentReviewMap {
  const reviews = readDocumentReviews(value);
  reviews[type] = {
    status: 'REQUESTED',
    reason,
    requestedAt: at.toISOString(),
    requestedBy: adminId,
    submittedAt: null,
  };
  return reviews;
}

/**
 * Marks a REQUESTED document as submitted. Returns null when there is no open
 * request, so an upload decided by the captain never changes the review map.
 */
export function markDocumentSubmitted(
  value: unknown,
  type: DocumentType,
  at: Date = new Date(),
): DocumentReviewMap | null {
  const reviews = readDocumentReviews(value);
  const current = reviews[type];
  if (current?.status !== 'REQUESTED') return null;
  reviews[type] = { ...current, status: 'SUBMITTED', submittedAt: at.toISOString() };
  return reviews;
}

export function approveDocumentReview(
  value: unknown,
  type: DocumentType,
  adminId: string,
  at: Date = new Date(),
): DocumentReviewMap {
  const reviews = readDocumentReviews(value);
  const current = reviews[type];
  reviews[type] = {
    status: 'APPROVED',
    reason: null,
    requestedAt: current?.requestedAt ?? at.toISOString(),
    requestedBy: current?.requestedBy ?? adminId,
    submittedAt: current?.submittedAt ?? null,
  };
  return reviews;
}
