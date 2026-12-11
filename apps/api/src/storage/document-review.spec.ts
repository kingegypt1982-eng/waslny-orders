import {
  approveDocumentReview,
  documentReviewsForCaptain,
  hasSubmittedDocumentReview,
  markDocumentSubmitted,
  readDocumentReviews,
  requestDocumentReupload,
} from './document-review';

describe('document review helpers', () => {
  it('ignores unknown types and malformed entries', () => {
    expect(readDocumentReviews({
      passport: { status: 'REQUESTED', requestedAt: 'x', requestedBy: 'a' },
      license: { status: 'UNKNOWN', requestedAt: 'x', requestedBy: 'a' },
      vehicle: { status: 'REQUESTED', requestedAt: 'x' },
    })).toEqual({});
  });

  it('moves REQUESTED to SUBMITTED and then APPROVED', () => {
    const requested = requestDocumentReupload(
      null,
      'license',
      'Blurry',
      'admin-1',
      new Date('2026-12-01T00:00:00.000Z'),
    );
    expect(requested.license).toMatchObject({
      status: 'REQUESTED',
      reason: 'Blurry',
      requestedAt: '2026-12-01T00:00:00.000Z',
      requestedBy: 'admin-1',
      submittedAt: null,
    });

    const submitted = markDocumentSubmitted(requested, 'license', new Date('2026-12-02T00:00:00.000Z'));
    expect(submitted?.license).toMatchObject({
      status: 'SUBMITTED',
      submittedAt: '2026-12-02T00:00:00.000Z',
    });
    expect(hasSubmittedDocumentReview(submitted)).toBe(true);

    const approved = approveDocumentReview(submitted, 'license', 'admin-2');
    expect(approved.license).toMatchObject({ status: 'APPROVED', reason: null });
  });

  it('does not mark a document submitted without an open request', () => {
    expect(markDocumentSubmitted({ license: { status: 'APPROVED', reason: null, requestedAt: 'x', requestedBy: 'a', submittedAt: null } }, 'license')).toBeNull();
  });

  it('keeps the admin id out of the captain projection', () => {
    const projected = documentReviewsForCaptain({
      license: {
        status: 'REQUESTED',
        reason: 'Blurry',
        requestedAt: '2026-12-01T00:00:00.000Z',
        requestedBy: 'admin-secret',
        submittedAt: null,
      },
    });

    expect(projected.license).toEqual({
      status: 'REQUESTED',
      reason: 'Blurry',
      requestedAt: '2026-12-01T00:00:00.000Z',
      submittedAt: null,
    });
    expect(JSON.stringify(projected)).not.toContain('admin-secret');
  });
});
