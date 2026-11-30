export function applicationReviewLabel(pendingCount: number): string {
  return pendingCount === 1 ? '1 application to review' : `${pendingCount} applications to review`
}

export function isDocUploaded(value: string | null | undefined): boolean {
  return Boolean(value) && value !== 'PENDING_UPLOAD'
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
