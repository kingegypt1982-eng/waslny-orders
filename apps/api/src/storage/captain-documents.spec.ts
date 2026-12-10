import { ServiceUnavailableException } from '@nestjs/common';
import {
  describeDocuments,
  missingRequiredDocuments,
  requiredDocumentTypes,
  resolveDocumentStates,
  unknownDocumentStates,
} from './captain-documents';
import { DOCUMENT_VERIFICATION_UNAVAILABLE_MESSAGE } from './object-storage';
import { ObjectStorage } from './object-storage';

function storageWith(keys: string[] = []): ObjectStorage {
  return {
    put: jest.fn(),
    get: jest.fn(),
    exists: jest.fn(),
    delete: jest.fn(),
    list: jest.fn().mockResolvedValue(keys),
  };
}

describe('resolveDocumentStates', () => {
  it('returns uploaded, pending and missing from one bucket listing', async () => {
    const storage = storageWith(['captains/u1/identity/a.jpg', 'captains/u1/vehicle/b.pdf']);
    const profile = {
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      licenseDocument: 'captains/u1/license/gone.jpg',
      vehicleDocument: 'captains\\u1\\vehicle\\b.pdf',
      profilePhotoDocument: 'PENDING_UPLOAD',
    };

    const states = await resolveDocumentStates(storage, 'u1', profile);

    expect(states).toEqual({
      identity: 'uploaded',
      'identity-back': 'pending',
      license: 'missing',
      'license-back': 'pending',
      vehicle: 'uploaded',
      'vehicle-back': 'pending',
      'vehicle-photo': 'pending',
      'profile-photo': 'pending',
    });
    expect(storage.list).toHaveBeenCalledTimes(1);
    expect(storage.list).toHaveBeenCalledWith('captains/u1/');
  });

  it('marks keys belonging to another captain as missing', async () => {
    const storage = storageWith(['captains/u2/identity/a.jpg']);

    const states = await resolveDocumentStates(storage, 'u1', {
      nationalIdDocument: 'captains/u2/identity/a.jpg',
    });

    expect(states.identity).toBe('missing');
  });

  it('does not list the bucket when nothing has been uploaded', async () => {
    const storage = storageWith();

    const states = await resolveDocumentStates(storage, 'u1', {
      profilePhotoDocument: 'PENDING_UPLOAD',
    });

    expect(states).toEqual(unknownDocumentStates({}));
    expect(storage.list).not.toHaveBeenCalled();
  });

  it('marks saved documents unknown when the listing fails', async () => {
    const storage = storageWith();
    (storage.list as jest.Mock).mockRejectedValue(new Error('provider details'));

    const states = await resolveDocumentStates(storage, 'u1', {
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      licenseDocument: 'captains/u1/license/b.jpg',
    });

    expect(states.identity).toBe('unknown');
    expect(states.license).toBe('unknown');
    expect(states['profile-photo']).toBe('pending');
  });

  it('marks saved documents unknown when storage is not configured', async () => {
    const storage = storageWith();
    (storage.list as jest.Mock).mockRejectedValue(
      new ServiceUnavailableException('storage unavailable'),
    );

    await expect(
      resolveDocumentStates(storage, 'u1', {
        nationalIdDocument: 'captains/u1/identity/a.jpg',
      }),
    ).resolves.toMatchObject({
      identity: 'unknown',
      license: 'pending',
    });
  });
});

describe('approval document requirements', () => {
  const completeProfile = {
    status: 'PENDING',
    nationalIdDocument: 'captains/u1/identity/a.jpg',
    nationalIdBackDocument: 'captains/u1/identity-back/b.jpg',
    licenseDocument: 'captains/u1/license/c.jpg',
    licenseBackDocument: 'captains/u1/license-back/d.jpg',
    vehicleDocument: 'captains/u1/vehicle/e.pdf',
    vehicleBackDocument: 'captains/u1/vehicle-back/f.jpg',
    profilePhotoDocument: 'captains/u1/profile-photo/g.png',
    vehiclePhotoDocument: 'captains/u1/vehicle-photo/h.jpg',
  };

  it('only requires the vehicle photo for applications that can be approved', () => {
    expect(requiredDocumentTypes('PENDING')).toContain('vehicle-photo');
    expect(requiredDocumentTypes('REJECTED')).toContain('vehicle-photo');
    expect(requiredDocumentTypes('ACTIVE')).not.toContain('vehicle-photo');
    expect(requiredDocumentTypes('SUSPENDED')).not.toContain('vehicle-photo');
  });

  it('reports both missing database values and missing bucket objects', async () => {
    const storage = storageWith(
      Object.entries(completeProfile)
        .filter(([key, value]) => key !== 'status' && value !== completeProfile.nationalIdDocument)
        .map(([, value]) => value),
    );

    const missing = await missingRequiredDocuments(storage, 'u1', completeProfile);

    expect(missing).toEqual(['identity']);
    expect(storage.list).toHaveBeenCalledTimes(1);
  });

  it('reports a pending document before touching storage', async () => {
    const storage = storageWith();

    const missing = await missingRequiredDocuments(storage, 'u1', {
      status: 'PENDING',
    });

    expect(missing).toHaveLength(8);
    expect(storage.list).not.toHaveBeenCalled();
  });

  it('refuses verification with the Arabic retry message when storage fails', async () => {
    const storage = storageWith();
    (storage.list as jest.Mock).mockRejectedValue(
      new ServiceUnavailableException('storage unavailable'),
    );

    let caught: any;
    try {
      await missingRequiredDocuments(storage, 'u1', completeProfile);
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ status: 503 });
    expect(caught.getResponse().message).toBe(DOCUMENT_VERIFICATION_UNAVAILABLE_MESSAGE);
  });

  it('names documents in Arabic for the admin error', () => {
    expect(describeDocuments(['identity', 'vehicle-photo'])).toBe(
      'بطاقة الرقم القومي (الوجه)، صورة الموتوسيكل',
    );
  });
});
