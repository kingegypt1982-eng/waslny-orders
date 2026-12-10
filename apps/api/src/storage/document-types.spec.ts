import {
  belongsToCaptain,
  captainDocumentPrefix,
  documentField,
  DOCUMENT_TYPES,
  isDocumentType,
  isSafeStorageKey,
  storedDocumentKey,
} from './document-types';

describe('captain document keys', () => {
  it('exposes every document type the app uses', () => {
    expect(DOCUMENT_TYPES).toEqual([
      'identity',
      'identity-back',
      'license',
      'license-back',
      'vehicle',
      'vehicle-back',
      'vehicle-photo',
      'profile-photo',
    ]);
    expect(documentField('identity')).toBe('nationalIdDocument');
    expect(documentField('profile-photo')).toBe('profilePhotoDocument');
    expect(documentField('passport')).toBeNull();
    expect(isDocumentType('license')).toBe(true);
    expect(isDocumentType('../../etc/passwd')).toBe(false);
  });

  it.each([
    ['PENDING_UPLOAD', null],
    ['', null],
    ['   ', null],
    [null, null],
    [undefined, null],
    [42, null],
    ['captains/u1/identity/a.jpg', 'captains/u1/identity/a.jpg'],
    ['captains\\u1\\identity\\a.jpg', 'captains/u1/identity/a.jpg'],
    ['  captains/u1/identity/a.jpg  ', 'captains/u1/identity/a.jpg'],
  ])('normalizes stored value %p to %p', (input, expected) => {
    expect(storedDocumentKey(input)).toBe(expected);
  });

  it.each([
    'captains/u1/identity/a.jpg',
    'captains/u1/vehicle-photo/b.png',
    'captains/u1/license/c.pdf',
  ])('accepts safe key %s', (key) => {
    expect(isSafeStorageKey(key)).toBe(true);
  });

  it.each([
    '',
    '/etc/passwd',
    'captains\\u1\\identity\\a.jpg',
    'captains/u1//a.jpg',
    'captains/u1/./a.jpg',
    'captains/u1/../u2/a.jpg',
    'captains/u1/identity/\0a.jpg',
  ])('rejects unsafe key %p', (key) => {
    expect(isSafeStorageKey(key)).toBe(false);
  });

  it('anchors ownership to the authenticated captain prefix', () => {
    expect(captainDocumentPrefix('u1')).toBe('captains/u1/');
    expect(belongsToCaptain('captains/u1/identity/a.jpg', 'u1')).toBe(true);
    expect(belongsToCaptain('captains/u1/../u2/a.jpg', 'u1')).toBe(false);
    expect(belongsToCaptain('captains/u2/identity/a.jpg', 'u1')).toBe(false);
    expect(belongsToCaptain('captains/u10/identity/a.jpg', 'u1')).toBe(false);
    expect(belongsToCaptain('/captains/u1/a.jpg', 'u1')).toBe(false);
  });
});
