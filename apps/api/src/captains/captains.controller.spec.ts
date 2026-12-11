import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CaptainsController } from './captains.controller';
import { NationalIdCryptoService } from './national-id-crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
import { StorageService } from '../storage/storage.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const PDF = Buffer.from('%PDF-1.7\n');

describe('CaptainsController profile', () => {
  const prisma = {
    captainProfile: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    pricingSettings: { findUnique: jest.fn(), upsert: jest.fn() },
    wallet: { findUnique: jest.fn() },
    order: { aggregate: jest.fn() },
    captainAdvance: { aggregate: jest.fn() },
  };
  const redis = { updateCaptainLocation: jest.fn() };
  const storage = {
    put: jest.fn(),
    get: jest.fn(),
    exists: jest.fn(),
    delete: jest.fn(),
    list: jest.fn(),
  };
  const fcm = {
    sendTripAlert: jest.fn().mockResolvedValue(true),
    notifyEligibleCaptains: jest.fn().mockResolvedValue(0),
    cancelTripAlert: jest.fn().mockResolvedValue(undefined),
    registerFcmToken: jest.fn().mockResolvedValue(undefined),
    clearFcmToken: jest.fn().mockResolvedValue(undefined),
  };
  const originalKey = process.env.NATIONAL_ID_ENCRYPTION_KEY;
  let crypto: NationalIdCryptoService;
  let controller: CaptainsController;

  beforeAll(() => {
    process.env.NATIONAL_ID_ENCRYPTION_KEY = Buffer.from('k'.repeat(32)).toString('base64');
    crypto = new NationalIdCryptoService();
    controller = new CaptainsController(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      crypto,
      fcm as any,
      storage as unknown as StorageService,
    );
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.NATIONAL_ID_ENCRYPTION_KEY;
    else process.env.NATIONAL_ID_ENCRYPTION_KEY = originalKey;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    storage.put.mockResolvedValue(undefined);
    storage.get.mockResolvedValue({ stream: 'stream', contentType: 'image/jpeg' });
    storage.exists.mockResolvedValue(true);
    storage.delete.mockResolvedValue(undefined);
    storage.list.mockResolvedValue([]);
    prisma.captainProfile.findUnique.mockResolvedValue(null);
    prisma.pricingSettings.findUnique.mockResolvedValue({
      minRadiusKm: 2,
      maxRadiusKm: 15,
      minimumWalletBalance: 75,
    });
    prisma.pricingSettings.upsert.mockResolvedValue({ minRadiusKm: 2, maxRadiusKm: 15 });
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });
  });

  it('rejects an invalid national ID', async () => {
    await expect(
      controller.updateProfile({ id: 'u1' }, { nationalId: '123' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('includes the configured minimum wallet balance and outstanding advance debt', async () => {
    prisma.wallet.findUnique.mockResolvedValue({ balance: 40, user: { walletTransactions: [] } });
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: 125.5 } });

    await expect(controller.wallet({ id: 'u1' })).resolves.toMatchObject({
      balance: 40,
      minimumWalletBalance: 75,
      advanceDebt: 125.5,
    });
    expect(prisma.pricingSettings.findUnique).toHaveBeenCalledWith({ where: { id: 'default' } });
    expect(prisma.pricingSettings.upsert).not.toHaveBeenCalled();
    expect(prisma.captainAdvance.aggregate).toHaveBeenCalledWith({
      where: { captainId: 'u1', status: 'OPEN', remainingAmount: { gt: 0 } },
      _sum: { remainingAmount: true },
    });
  });

  it('keeps the legacy wallet shape while projecting light transactions', async () => {
    prisma.wallet.findUnique.mockResolvedValue({
      id: 'w1',
      userId: 'u1',
      balance: 40,
      currency: 'EGP',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      user: {
        id: 'u1',
        walletTransactions: [
          {
            id: 't1',
            type: 'TOP_UP',
            amount: '-10.00',
            currency: 'EGP',
            note: 'Wallet top-up',
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
          },
        ],
      },
    });

    await expect(controller.wallet({ id: 'u1' })).resolves.toMatchObject({
      balance: 40,
      minimumWalletBalance: 75,
      advanceDebt: 0,
      user: {
        walletTransactions: [
          expect.objectContaining({ id: 't1', type: 'TOP_UP', amount: '-10.00' }),
        ],
      },
    });

    const call = prisma.wallet.findUnique.mock.calls[0][0];
    expect(call.select).toBeDefined();
    expect(call.include).toBeUndefined();
    const txSelect = call.select.user.select.walletTransactions.select;
    expect(txSelect).toMatchObject({
      id: true,
      type: true,
      amount: true,
      createdAt: true,
    });
    // Relational ids the wallet screen never renders are no longer shipped.
    expect(txSelect.userId).toBeUndefined();
    expect(txSelect.advanceId).toBeUndefined();
    expect(txSelect.topUpId).toBeUndefined();
  });

  it('rejects a duplicate national ID with 409 and does not reveal the other account', async () => {
    prisma.captainProfile.findFirst.mockResolvedValue({ userId: 'someone-else' });
    let caught: any;
    try {
      await controller.updateProfile({ id: 'u1' }, { nationalId: '30201011234567' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect(caught.getResponse()).toMatchObject({ code: 'NATIONAL_ID_DUPLICATE' });
    expect(JSON.stringify(caught.getResponse())).not.toContain('someone-else');
  });

  it('stores encrypted national ID and returns only the masked last4', async () => {
    prisma.captainProfile.findFirst.mockResolvedValue(null);
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({
      id: 'p1',
      userId: 'u1',
      status: 'PENDING',
      dateOfBirth: data.dateOfBirth,
      governorate: data.governorate,
      licenseNumber: data.licenseNumber,
      vehicleRegistrationNumber: data.vehicleRegistrationNumber,
      nationalIdLast4: data.nationalIdLast4,
    }));

    const result = (await controller.updateProfile(
      { id: 'u1' },
      { nationalId: '30201011234567', governorate: 'Cairo' },
    )) as any;

    expect(result.nationalIdLast4).toBe('4567');
    expect(result.nationalIdEncrypted).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('30201011234567');

    const stored = prisma.captainProfile.update.mock.calls[0][0].data;
    expect(stored.nationalIdEncrypted).toBeDefined();
    expect(crypto.decrypt(stored.nationalIdEncrypted)).toBe('30201011234567');
    expect(stored.nationalIdHash).toBe(crypto.hash('30201011234567'));
  });

  it('GET /me masks the encrypted national ID and lists missing fields', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'u1',
      status: 'PENDING',
      nationalIdEncrypted: crypto.encrypt('30201011234567'),
      nationalIdHash: crypto.hash('30201011234567'),
      nationalIdLast4: '4567',
      governorate: null,
      licenseNumber: null,
      vehicleRegistrationNumber: null,
      dateOfBirth: null,
      vehicleType: null,
      vehiclePlate: null,
      vehicleMake: null,
      vehicleColor: null,
      profilePhotoDocument: 'PENDING_UPLOAD',
      user: { id: 'u1', name: 'Cap', email: 'c@x.com', phone: null, wallet: null },
    });

    const result = (await controller.profile({ id: 'u1' })) as any;
    expect(result.nationalIdEncrypted).toBeUndefined();
    expect(result.nationalIdHash).toBeUndefined();
    expect(result.nationalIdLast4).toBe('4567');
    expect(result.missing).toEqual(
      expect.arrayContaining([
        'phone',
        'governorate',
        'licenseNumber',
        'vehicleRegistrationNumber',
        'dateOfBirth',
        'vehicle',
        'vehicleDetails',
        'profilePhoto',
        'vehiclePhoto',
      ]),
    );
    expect(result.missing).not.toContain('nationalId');
    expect(result.radiusBand).toEqual({ min: 2, max: 15 });
  });

  it.each(['ACTIVE', 'SUSPENDED'])(
    'GET /me does not mark the motorbike photo missing for a %s captain',
    async (status) => {
      prisma.captainProfile.findUnique.mockResolvedValue({
        id: 'p1',
        userId: 'u1',
        status,
        vehiclePhotoDocument: 'PENDING_UPLOAD',
        user: { id: 'u1', name: 'Cap', email: 'c@x.com', phone: '01012345678', wallet: null },
      });

      const result = (await controller.profile({ id: 'u1' })) as any;
      expect(result.missing).not.toContain('vehiclePhoto');
    },
  );

  it('uses safe defaults when the pricing settings row is absent', async () => {
    prisma.pricingSettings.findUnique.mockResolvedValue(null);
    prisma.captainProfile.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'u1',
      status: 'ACTIVE',
      user: { id: 'u1', phone: '01000000000', wallet: null },
    });
    prisma.wallet.findUnique.mockResolvedValue({ balance: 0, user: { walletTransactions: [] } });

    const profileResult = (await controller.profile({ id: 'u1' })) as any;
    expect(profileResult.radiusBand).toEqual({ min: 0.5, max: 15 });

    await expect(controller.wallet({ id: 'u1' })).resolves.toMatchObject({
      balance: 0,
      minimumWalletBalance: 0,
    });
    expect(prisma.pricingSettings.upsert).not.toHaveBeenCalled();
  });

  it('accepts vehicle make/model/color and plate through the profile update', async () => {
    prisma.captainProfile.findFirst.mockResolvedValue(null);
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({
      id: 'p1',
      userId: 'u1',
      status: 'PENDING',
      vehiclePlate: data.vehiclePlate,
      vehicleMake: data.vehicleMake,
      vehicleModel: data.vehicleModel,
      vehicleColor: data.vehicleColor,
      vehicleRegistrationNumber: data.vehicleRegistrationNumber,
    }));

    const result = (await controller.updateProfile(
      { id: 'u1' },
      {
        vehicleRegistrationNumber: '12345',
        vehiclePlate: '2173 ج ك ب',
        vehicleMake: 'Honda',
        vehicleModel: 'CB 1100',
        vehicleColor: 'أبيض',
      },
    )) as any;

    expect(result.vehicleRegistrationNumber).toBe('12345');
    expect(result.vehiclePlate).toBe('2173 ج ك ب');
    expect(result.vehicleMake).toBe('Honda');
    expect(result.vehicleModel).toBe('CB 1100');
    expect(result.vehicleColor).toBe('أبيض');

    const stored = prisma.captainProfile.update.mock.calls[0][0].data;
    expect(stored.vehiclePlate).toBe('2173 ج ك ب');
    expect(stored.vehicleMake).toBe('Honda');
    expect(stored.vehicleColor).toBe('أبيض');
  });

  it('canonicalizes known make/model values and keeps sanitized free text', async () => {
    prisma.captainProfile.findFirst.mockResolvedValue(null);
    prisma.captainProfile.update.mockResolvedValue({});

    await controller.updateProfile(
      { id: 'u1' },
      { vehicleMake: ' honda ', vehicleModel: 'cg125' },
    );
    const canonical = prisma.captainProfile.update.mock.calls[0][0].data;
    expect(canonical.vehicleMake).toBe('Honda');
    expect(canonical.vehicleModel).toBe('CG125');

    prisma.captainProfile.update.mockClear();
    await controller.updateProfile(
      { id: 'u1' },
      { vehicleMake: 'هوندا', vehicleModel: 'CB 1100' },
    );
    const freeText = prisma.captainProfile.update.mock.calls[0][0].data;
    expect(freeText.vehicleMake).toBe('هوندا');
    expect(freeText.vehicleModel).toBe('CB 1100');
  });

  it.each([
    ['identity', 'nationalIdDocument'],
    ['identity-back', 'nationalIdBackDocument'],
    ['license', 'licenseDocument'],
    ['license-back', 'licenseBackDocument'],
    ['vehicle', 'vehicleDocument'],
    ['vehicle-back', 'vehicleBackDocument'],
    ['vehicle-photo', 'vehiclePhotoDocument'],
    ['profile-photo', 'profilePhotoDocument'],
  ])('stores %s documents in the %s field', async (type, field) => {
    prisma.captainProfile.update.mockResolvedValue({});
    const file = { mimetype: 'image/jpeg', buffer: JPEG } as any;

    await controller.uploadDocument({ id: 'u1' }, type, file);

    expect(prisma.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      data: { [field]: expect.stringMatching(new RegExp(`^captains/u1/${type}/.+\\.jpg$`)) },
    });
  });

  it('rejects unknown document types', async () => {
    const file = { mimetype: 'image/jpeg', buffer: JPEG } as any;
    await expect(
      controller.uploadDocument({ id: 'u1' }, 'passport', file),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it.each([
    ['PDF bytes declared as JPEG', PDF, 'image/jpeg', '.pdf', 'application/pdf'],
    ['PNG bytes declared as PDF', PNG, 'application/pdf', '.png', 'image/png'],
    ['JPEG bytes declared as text', JPEG, 'text/plain', '.jpg', 'image/jpeg'],
  ])('derives type from magic bytes (%s)', async (_label, buffer, declaredMime, extension, contentType) => {
    prisma.captainProfile.update.mockResolvedValue({});
    const file = { mimetype: declaredMime, originalname: `upload${extension}`, buffer } as any;

    await controller.uploadDocument({ id: 'u1' }, 'identity', file);

    const [key, body, type] = storage.put.mock.calls[0];
    expect(key).toMatch(new RegExp(`^captains/u1/identity/.+\\${extension}$`));
    expect(body).toBe(buffer);
    expect(type).toBe(contentType);
    expect(prisma.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      data: { nationalIdDocument: key },
    });
  });

  it('rejects bytes that do not match a supported signature with an Arabic error', async () => {
    const file = { mimetype: 'image/png', buffer: Buffer.from('not-an-image') } as any;

    let caught: any;
    try {
      await controller.uploadDocument({ id: 'u1' }, 'identity', file);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect(caught.getResponse().message).toContain('صيغة الملف غير مدعومة');
    expect(storage.put).not.toHaveBeenCalled();
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('deletes the new object when the database update fails', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ nationalIdDocument: 'PENDING_UPLOAD' });
    prisma.captainProfile.update.mockRejectedValue(new Error('database unavailable'));

    await expect(
      controller.uploadDocument({ id: 'u1' }, 'identity', { mimetype: 'image/jpeg', buffer: JPEG } as any),
    ).rejects.toThrow('database unavailable');

    const newKey = storage.put.mock.calls[0][0];
    expect(storage.delete).toHaveBeenCalledWith(newKey);
  });

  it('replaces a document only after the database update succeeds', async () => {
    const oldKey = 'captains/u1/identity/old.jpg';
    prisma.captainProfile.findUnique.mockResolvedValue({ nationalIdDocument: oldKey });
    const order: string[] = [];
    storage.put.mockImplementation(async () => { order.push('put'); });
    prisma.captainProfile.update.mockImplementation(async () => { order.push('update'); });
    storage.delete.mockImplementation(async () => { order.push('delete'); });

    await controller.uploadDocument(
      { id: 'u1' },
      'identity',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    const newKey = storage.put.mock.calls[0][0];
    expect(order).toEqual(['put', 'update', 'delete']);
    expect(storage.delete).toHaveBeenCalledWith(oldKey);
    expect(storage.delete).not.toHaveBeenCalledWith(newKey);
  });

  it('never deletes a legacy document stored under another captain', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      nationalIdDocument: 'captains/someone-else/identity/old.jpg',
    });
    prisma.captainProfile.update.mockResolvedValue({});

    await controller.uploadDocument(
      { id: 'u1' },
      'identity',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    expect(storage.put).toHaveBeenCalledTimes(1);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('keeps the new document when old-object cleanup fails', async () => {
    const warn = jest.spyOn((controller as any).logger, 'warn').mockImplementation(() => undefined);
    prisma.captainProfile.findUnique.mockResolvedValue({
      nationalIdDocument: 'captains/u1/identity/old.jpg',
    });
    prisma.captainProfile.update.mockResolvedValue({});
    storage.delete.mockRejectedValue(new Error('provider detail captains/u1/identity/old.jpg'));

    await expect(
      controller.uploadDocument(
        { id: 'u1' },
        'identity',
        { mimetype: 'image/jpeg', buffer: JPEG } as any,
      ),
    ).resolves.toEqual({ type: 'identity', uploaded: true });

    expect(warn).toHaveBeenCalledWith('Could not delete a replaced captain document');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('captains/u1');
    warn.mockRestore();
  });

  it('does not update the database when storage is unavailable', async () => {
    storage.put.mockRejectedValue(new ServiceUnavailableException('storage unavailable'));

    await expect(
      controller.uploadDocument(
        { id: 'u1' },
        'identity',
        { mimetype: 'image/jpeg', buffer: JPEG } as any,
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('marks a requested document as submitted without changing an ACTIVE captain', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      licenseDocument: 'captains/u1/license/old.jpg',
      status: 'ACTIVE',
      documentReview: {
        license: {
          status: 'REQUESTED',
          reason: 'Blurry',
          requestedAt: '2026-12-01T00:00:00.000Z',
          requestedBy: 'admin-1',
          submittedAt: null,
        },
      },
    });
    prisma.captainProfile.update.mockResolvedValue({});

    await controller.uploadDocument(
      { id: 'u1' },
      'license',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    const data = prisma.captainProfile.update.mock.calls[0][0].data;
    expect(data.status).toBeUndefined();
    expect(data.licenseDocument).toMatch(/^captains\/u1\/license\/.+\.jpg$/);
    expect(data.documentReview.license).toMatchObject({
      status: 'SUBMITTED',
      reason: 'Blurry',
      requestedBy: 'admin-1',
      requestedAt: '2026-12-01T00:00:00.000Z',
      submittedAt: expect.any(String),
    });
  });

  it('does not write a review entry when there was no admin request', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      nationalIdDocument: 'PENDING_UPLOAD',
      status: 'ACTIVE',
      documentReview: null,
    });
    prisma.captainProfile.update.mockResolvedValue({});

    await controller.uploadDocument(
      { id: 'u1' },
      'identity',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    expect(prisma.captainProfile.update.mock.calls[0][0].data).not.toHaveProperty('documentReview');
  });

  it('returns a REJECTED captain to PENDING only when every required document is uploaded', async () => {
    const completeProfile = {
      status: 'REJECTED',
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      nationalIdBackDocument: 'captains/u1/identity-back/a.jpg',
      licenseDocument: 'captains/u1/license/a.jpg',
      licenseBackDocument: 'captains/u1/license-back/a.jpg',
      vehicleDocument: 'captains/u1/vehicle/a.jpg',
      vehicleBackDocument: 'captains/u1/vehicle-back/a.jpg',
      vehiclePhotoDocument: 'captains/u1/vehicle-photo/a.jpg',
      profilePhotoDocument: 'captains/u1/profile-photo/a.jpg',
    };
    prisma.captainProfile.findUnique
      .mockResolvedValueOnce({
        identity: 'PENDING_UPLOAD',
        status: 'REJECTED',
        documentReview: null,
      })
      .mockResolvedValueOnce(completeProfile);
    prisma.captainProfile.update.mockResolvedValue({});
    storage.list.mockImplementation(async () => [
      ...Object.values(completeProfile).filter(
        (value): value is string => typeof value === 'string' && value.startsWith('captains/'),
      ),
      storage.put.mock.calls[0][0],
    ]);

    await controller.uploadDocument(
      { id: 'u1' },
      'identity',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    expect(prisma.captainProfile.update).toHaveBeenLastCalledWith({
      where: { userId: 'u1' },
      data: { status: 'PENDING' },
    });
  });

  it('keeps a REJECTED captain rejected while a required document is still missing', async () => {
    prisma.captainProfile.findUnique
      .mockResolvedValueOnce({
        identity: 'PENDING_UPLOAD',
        status: 'REJECTED',
        documentReview: null,
      })
      .mockResolvedValueOnce({
        status: 'REJECTED',
        nationalIdDocument: 'captains/u1/identity/a.jpg',
        nationalIdBackDocument: 'captains/u1/identity-back/a.jpg',
        licenseDocument: 'PENDING_UPLOAD',
        licenseBackDocument: 'captains/u1/license-back/a.jpg',
        vehicleDocument: 'captains/u1/vehicle/a.jpg',
        vehicleBackDocument: 'captains/u1/vehicle-back/a.jpg',
        vehiclePhotoDocument: 'captains/u1/vehicle-photo/a.jpg',
        profilePhotoDocument: 'captains/u1/profile-photo/a.jpg',
      });
    prisma.captainProfile.update.mockResolvedValue({});
    storage.list.mockResolvedValue([
      'captains/u1/identity/a.jpg',
      'captains/u1/identity-back/a.jpg',
      'captains/u1/vehicle/a.jpg',
      'captains/u1/vehicle-back/a.jpg',
      'captains/u1/vehicle-photo/a.jpg',
      'captains/u1/profile-photo/a.jpg',
    ]);

    await controller.uploadDocument(
      { id: 'u1' },
      'identity',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    expect(prisma.captainProfile.update).toHaveBeenCalledTimes(1);
    expect(prisma.captainProfile.update.mock.calls[0][0].data.status).toBeUndefined();
  });

  it('never promotes an ACTIVE captain after a re-upload', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      identity: 'PENDING_UPLOAD',
      status: 'ACTIVE',
      documentReview: null,
    });
    prisma.captainProfile.update.mockResolvedValue({});

    await controller.uploadDocument(
      { id: 'u1' },
      'identity',
      { mimetype: 'image/jpeg', buffer: JPEG } as any,
    );

    expect(prisma.captainProfile.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.captainProfile.update).toHaveBeenCalledTimes(1);
    expect(prisma.captainProfile.update.mock.calls[0][0].data.status).toBeUndefined();
  });

  it('returns 404 when the saved key is missing from storage', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/u1/profile-photo/gone.jpg',
    });
    storage.get.mockResolvedValue(null);
    const res = { setHeader: jest.fn() };

    let caught: any;
    try {
      await controller.myDocument({ id: 'u1' }, 'profile-photo', res as any);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(NotFoundException);
    expect(caught.getResponse().message).toContain('يلزم إعادة الرفع');
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('GET /me/documents/:type serves the captain own uploaded document', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/u1/photo.jpg',
    });
    const res = { setHeader: jest.fn() };
    const stream = await controller.myDocument({ id: 'u1' }, 'profile-photo', res as any);
    expect(stream).toBeDefined();
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
  });

  it('stores uploaded paths with forward slashes and the type folder', async () => {
    prisma.captainProfile.update.mockResolvedValue({});
    const file = { mimetype: 'image/jpeg', buffer: JPEG } as any;

    await controller.uploadDocument({ id: 'u1' }, 'identity', file);

    const stored = prisma.captainProfile.update.mock.calls[0][0].data.nationalIdDocument;
    expect(stored).toMatch(/^captains\/u1\/identity\/.+\.jpg$/);
  });

  it('serves documents stored under Windows backslash separators', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains\\u1\\photo.jpg',
    });
    const res = { setHeader: jest.fn() };
    const stream = await controller.myDocument({ id: 'u1' }, 'profile-photo', res as any);
    expect(stream).toBeDefined();
    expect(storage.get).toHaveBeenCalledWith('captains/u1/photo.jpg');
  });

  it('rejects documents stored under another captain', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains\\someone-else\\photo.jpg',
    });
    await expect(
      controller.myDocument({ id: 'u1' }, 'profile-photo', { setHeader: jest.fn() } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('GET /me/documents/:type rejects un-uploaded documents', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'PENDING_UPLOAD',
    });
    await expect(
      controller.myDocument({ id: 'u1' }, 'profile-photo', { setHeader: jest.fn() } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('GET /me returns documentStates alongside the existing fields', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'u1',
      status: 'ACTIVE',
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      licenseDocument: 'captains/u1/license/missing.jpg',
      profilePhotoDocument: 'PENDING_UPLOAD',
      user: { id: 'u1', phone: '01000000000', wallet: null },
    });
    storage.list.mockResolvedValue(['captains/u1/identity/a.jpg']);

    const result = (await controller.profile({ id: 'u1' })) as any;

    expect(result.documentStates).toEqual({
      identity: 'uploaded',
      'identity-back': 'pending',
      license: 'missing',
      'license-back': 'pending',
      vehicle: 'pending',
      'vehicle-back': 'pending',
      'vehicle-photo': 'pending',
      'profile-photo': 'pending',
    });
    // The existing contract is untouched.
    expect(result.nationalIdDocument).toBe('captains/u1/identity/a.jpg');
    expect(result.missing).toEqual(expect.any(Array));
    expect(result.radiusBand).toEqual({ min: 2, max: 15 });
    expect(storage.list).toHaveBeenCalledTimes(1);
  });

  it('adds captain-safe documentReviews without leaking the admin id', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'u1',
      status: 'PENDING',
      documentReview: {
        license: {
          status: 'REQUESTED',
          reason: 'Blurry',
          requestedAt: '2026-12-01T00:00:00.000Z',
          requestedBy: 'admin-secret',
          submittedAt: null,
        },
      },
      user: { id: 'u1', phone: '01000000000', wallet: null },
    });
    storage.list.mockResolvedValue([]);

    const result = (await controller.profile({ id: 'u1' })) as any;

    expect(result.documentReview).toBeUndefined();
    expect(result.documentReviews).toEqual({
      license: {
        status: 'REQUESTED',
        reason: 'Blurry',
        requestedAt: '2026-12-01T00:00:00.000Z',
        submittedAt: null,
      },
    });
    expect(JSON.stringify(result)).not.toContain('admin-secret');
  });

  it('returns the profile with unknown uploaded states when storage fails', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'u1',
      status: 'ACTIVE',
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      licenseDocument: 'captains/u1/license/b.jpg',
      user: { id: 'u1', phone: '01000000000', wallet: null },
    });
    storage.list.mockRejectedValue(new ServiceUnavailableException('storage unavailable'));

    const result = (await controller.profile({ id: 'u1' })) as any;

    expect(result.documentStates).toMatchObject({
      identity: 'unknown',
      license: 'unknown',
      'profile-photo': 'pending',
    });
    expect(result.nationalIdDocument).toBe('captains/u1/identity/a.jpg');
    expect(result.radiusBand).toEqual({ min: 2, max: 15 });
  });

  it('only an approved captain can go online', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'PENDING' });

    await expect(
      controller.availability({ id: 'u1' }, { isOnline: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('rejects a service radius outside the admin-configured band', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.pricingSettings.upsert.mockResolvedValue({ minRadiusKm: 2, maxRadiusKm: 15 });

    await expect(
      controller.availability({ id: 'u1' }, { isOnline: true, serviceRadiusKm: 40 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('toggles availability and persists the location heartbeat', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.pricingSettings.upsert.mockResolvedValue({ minRadiusKm: 2, maxRadiusKm: 15 });
    prisma.captainProfile.update.mockResolvedValue({ isOnline: true, serviceRadiusKm: 8 });

    await controller.availability({ id: 'u1' }, { isOnline: true, serviceRadiusKm: 8 });
    expect(prisma.captainProfile.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1' },
      data: { isOnline: true, serviceRadiusKm: 8 },
    }));

    redis.updateCaptainLocation.mockResolvedValue(true);
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    await controller.location({ id: 'u1' }, { latitude: 30.1, longitude: 31.2 });
    expect(prisma.captainProfile.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1' },
      data: expect.objectContaining({ lastLat: 30.1, lastLng: 31.2, lastSeenAt: expect.any(Date) }),
    }));
  });

  it('keeps the location heartbeat when Redis is unavailable', async () => {
    const warn = jest.spyOn((controller as any).logger, 'warn').mockImplementation(() => undefined);
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.captainProfile.update.mockResolvedValue({});
    redis.updateCaptainLocation.mockRejectedValue(new Error('geoadd failed'));

    await expect(
      controller.location({ id: 'u1' }, { latitude: 30.1, longitude: 31.2 }),
    ).resolves.toEqual({ updated: false, reason: 'Location saved; live index unavailable' });
    expect(prisma.captainProfile.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1' },
      data: expect.objectContaining({ lastLat: 30.1, lastLng: 31.2, lastSeenAt: expect.any(Date) }),
    }));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Redis captain location update failed'));
    warn.mockRestore();
  });

  it('GET /me/achievements returns tier progress and day/week/month net earnings', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ rating: 4.75, totalTrips: 60 });
    prisma.order.aggregate
      .mockResolvedValueOnce({ _count: { id: 2 }, _sum: { price: 200, commission: 20 } })
      .mockResolvedValueOnce({ _count: { id: 5 }, _sum: { price: 500, commission: 50 } })
      .mockResolvedValueOnce({ _count: { id: 12 }, _sum: { price: 1200, commission: 120 } });

    const result = await controller.achievements({ id: 'u1' });

    expect(result).toMatchObject({
      rating: 4.75,
      totalTrips: 60,
      currency: 'EGP',
      tier: { key: 'SILVER', nameAr: 'فضي', minTrips: 50 },
      nextTier: { key: 'GOLD', nameAr: 'ذهبي', minTrips: 150 },
      tripsToNextTier: 90,
      progressPercent: 10,
      periods: {
        day: { earnings: 180, completedTrips: 2 },
        week: { earnings: 450, completedTrips: 5 },
        month: { earnings: 1080, completedTrips: 12 },
      },
    });
    expect(result.periods.day.from).toEqual(expect.any(String));
    expect(prisma.order.aggregate).toHaveBeenCalledWith({
      where: { captainId: 'u1', status: 'COMPLETED', completedAt: { gte: expect.any(Date) } },
      _count: { id: true },
      _sum: { price: true, commission: true },
    });
    expect(prisma.captainProfile.findUnique).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      select: { rating: true, totalTrips: true },
    });
  });

  it('GET /me/achievements returns 404 without a captain profile', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue(null);

    await expect(controller.achievements({ id: 'u1' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.order.aggregate).not.toHaveBeenCalled();
  });
});
