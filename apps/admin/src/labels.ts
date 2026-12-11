export function applicationReviewLabel(pendingCount: number): string {
  return pendingCount === 1 ? '1 application to review' : `${pendingCount} applications to review`
}

export function isDocUploaded(value: string | null | undefined): boolean {
  return Boolean(value) && value !== 'PENDING_UPLOAD'
}

export type DocumentBadge =
  | 'missing'
  | 'unknown'
  | 'requested'
  | 'submitted'
  | 'approved'
  | 'pending'
  | null

/**
 * Prefers the per-document admin request over the storage state: a requested
 * document stays visible as "re-upload requested" even while the old file is
 * still uploaded.
 */
export function documentBadge(
  state: string | null | undefined,
  reviewStatus: string | null | undefined,
): DocumentBadge {
  if (reviewStatus === 'REQUESTED') return 'requested'
  if (reviewStatus === 'SUBMITTED') return 'submitted'
  if (reviewStatus === 'APPROVED') return 'approved'
  if (state === 'missing') return 'missing'
  if (state === 'unknown') return 'unknown'
  if (state === 'pending') return 'pending'
  return null
}

export function documentBadgeLabel(badge: DocumentBadge): string {
  switch (badge) {
    case 'missing': return 'Missing'
    case 'unknown': return 'Unknown'
    case 'requested': return 'Re-upload requested'
    case 'submitted': return 'Re-uploaded'
    case 'approved': return 'Accepted'
    case 'pending': return 'Not uploaded'
    default: return 'Uploaded'
  }
}

/** Approval requires every required document to be verified in storage. */
export function missingApprovalDocuments(
  documentStates: Record<string, string> | null | undefined,
): string[] {
  return captainDocFields
    .filter(([docType]) => (documentStates?.[docType] ?? 'missing') !== 'uploaded')
    .map(([, label]) => label)
}

/** Document tiles shown on the captain review page, including the motorbike photo. */
export const captainDocFields = [
  ['identity', 'National ID (front)', 'nationalIdDocument'],
  ['identity-back', 'National ID (back)', 'nationalIdBackDocument'],
  ['license', 'Driving license (front)', 'licenseDocument'],
  ['license-back', 'Driving license (back)', 'licenseBackDocument'],
  ['vehicle', 'Vehicle registration (front)', 'vehicleDocument'],
  ['vehicle-back', 'Vehicle registration (back)', 'vehicleBackDocument'],
  ['vehicle-photo', 'Motorbike photo', 'vehiclePhotoDocument'],
  ['profile-photo', 'Profile photo', 'profilePhotoDocument'],
] as const
