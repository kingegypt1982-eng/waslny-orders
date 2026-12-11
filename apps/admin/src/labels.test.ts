import { describe, expect, it } from 'vitest'
import { applicationReviewLabel, captainDocFields, documentBadge, documentBadgeLabel, isDocUploaded, missingApprovalDocuments } from './labels'

describe('applicationReviewLabel', () => {
  it('uses the singular form for exactly one application', () => {
    expect(applicationReviewLabel(1)).toBe('1 application to review')
  })

  it('uses the plural form for zero and for many', () => {
    expect(applicationReviewLabel(0)).toBe('0 applications to review')
    expect(applicationReviewLabel(6)).toBe('6 applications to review')
  })
})

describe('captainDocFields', () => {
  it('shows the motorbike photo alongside the other seven review documents', () => {
    expect(captainDocFields).toHaveLength(8)
    expect(captainDocFields).toContainEqual([
      'vehicle-photo',
      'Motorbike photo',
      'vehiclePhotoDocument',
    ])
  })
})

describe('documentBadge', () => {
  it('prefers request status over the storage state', () => {
    expect(documentBadge('uploaded', 'REQUESTED')).toBe('requested')
    expect(documentBadge('uploaded', 'SUBMITTED')).toBe('submitted')
    expect(documentBadge('missing', 'APPROVED')).toBe('approved')
  })

  it('labels missing, unknown and pending documents', () => {
    expect(documentBadgeLabel(documentBadge('missing', undefined))).toBe('Missing')
    expect(documentBadgeLabel(documentBadge('unknown', undefined))).toBe('Unknown')
    expect(documentBadgeLabel(documentBadge('pending', undefined))).toBe('Not uploaded')
    expect(documentBadgeLabel(documentBadge('uploaded', undefined))).toBe('Uploaded')
  })
})

describe('missingApprovalDocuments', () => {
  it('requires every required document to be uploaded', () => {
    expect(missingApprovalDocuments(undefined)).toHaveLength(8)
    const allUploaded = Object.fromEntries(captainDocFields.map(([type]) => [type, 'uploaded']))
    expect(missingApprovalDocuments(allUploaded)).toEqual([])
    expect(missingApprovalDocuments({ ...allUploaded, license: 'missing' })).toEqual(['Driving license (front)'])
    expect(missingApprovalDocuments({ ...allUploaded, identity: 'unknown' })).toEqual(['National ID (front)'])
  })
})

describe('isDocUploaded', () => {
  it('treats missing values and PENDING_UPLOAD as not uploaded', () => {
    expect(isDocUploaded(undefined)).toBe(false)
    expect(isDocUploaded(null)).toBe(false)
    expect(isDocUploaded('')).toBe(false)
    expect(isDocUploaded('PENDING_UPLOAD')).toBe(false)
  })

  it('accepts stored document paths', () => {
    expect(isDocUploaded('captains/u1/a.jpg')).toBe(true)
  })
})
