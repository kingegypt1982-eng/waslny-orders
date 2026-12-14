import { BadRequestException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CaptainStatus } from '@prisma/client';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { RolesGuard } from '../auth/roles.guard';
import { ROLES_KEY } from '../auth/auth.decorators';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderEventsService } from '../order-events/order-events.service';
import { ChatService } from '../firebase/chat.service';

describe('AdminService captain review', () => {
  const prisma = {
    user: { findUnique: jest.fn() },
    captainProfile: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  };
  const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const chat = { getOrderChat: jest.fn() };
  const storage = { list: jest.fn(), get: jest.fn() };
  const fcm = { notifyUser: jest.fn().mockResolvedValue(undefined) };
  const welcomeOffer = { ensureGrant: jest.fn().mockResolvedValue({ granted: true, reason: 'granted' }) };
  const orderEvents = new OrderEventsService({ orderEvent: { findMany: jest.fn() } } as unknown as PrismaService);
  const service = new AdminService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
    orderEvents,
    chat as any,
    {} as any,
    storage as any,
    fcm as any,
    { get: jest.fn(), put: jest.fn(), delete: jest.fn(), exists: jest.fn(), list: jest.fn() } as any,
    welcomeOffer as any,
  );

  const completeProfile = {
    userId: 'u1',
    status: CaptainStatus.PENDING,
    nationalIdDocument: 'captains/u1/a.jpg',
    nationalIdBackDocument: 'captains/u1/b.jpg',
    licenseDocument: 'captains/u1/c.jpg',
    licenseBackDocument: 'captains/u1/d.jpg',
    vehicleDocument: 'captains/u1/e.jpg',
    vehicleBackDocument: 'captains/u1/f.jpg',
    profilePhotoDocument: 'captains/u1/g.jpg',
    vehiclePhotoDocument: 'captains/u1/h.jpg',
  };

  const uploadedKeys = Object.values(completeProfile)
    .filter((value): value is string => typeof value === 'string' && value.startsWith('captains/'));

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'CAPTAIN' });
    storage.list.mockResolvedValue([...uploadedKeys]);
  });

  it('approves a captain with all documents uploaded and records the timestamps', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    const result = await service.reviewCaptain('u1', CaptainStatus.ACTIVE);

    expect(result.status).toBe(CaptainStatus.ACTIVE);
    expect(result.approvedAt).toBeInstanceOf(Date);
    expect(result.reviewedAt).toBeInstanceOf(Date);
    expect(prisma.captainProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1' },
        data: expect.objectContaining({
          status: CaptainStatus.ACTIVE,
          approvedAt: expect.any(Date),
          reviewedAt: expect.any(Date),
          rejectionReason: null,
        }),
      }),
    );
    expect(notifications.create).toHaveBeenCalledWith('u1', 'تم اعتماد حسابك', expect.any(String), 'CAPTAIN', {
      screen: 'CAPTAIN_REVIEW',
      status: 'ACTIVE',
    });
  });

  it('requests the welcome bonus on a first-time approval', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await service.reviewCaptain('u1', CaptainStatus.ACTIVE);

    expect(welcomeOffer.ensureGrant).toHaveBeenCalledWith('u1');
  });

  it('never re-grants when a suspended captain is reactivated', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile, status: CaptainStatus.SUSPENDED });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await service.reviewCaptain('u1', CaptainStatus.ACTIVE);

    expect(welcomeOffer.ensureGrant).not.toHaveBeenCalled();
  });

  it('keeps the approval committed when the welcome grant throws', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));
    welcomeOffer.ensureGrant.mockRejectedValueOnce(new Error('wallet down'));

    await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).resolves.toMatchObject({
      status: CaptainStatus.ACTIVE,
    });
    expect(prisma.captainProfile.update).toHaveBeenCalled();
  });

  it('blocks approval while a required document is missing', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      ...completeProfile,
      profilePhotoDocument: 'PENDING_UPLOAD',
    });

    await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('blocks approval when a stored document is missing from the bucket and names it', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    storage.list.mockResolvedValue(
      uploadedKeys.filter((key) => key !== completeProfile.nationalIdDocument),
    );

    let caught: any;
    try {
      await service.reviewCaptain('u1', CaptainStatus.ACTIVE);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(UnprocessableEntityException);
    expect(caught.getResponse().message).toContain('بطاقة الرقم القومي (الوجه)');
    expect(caught.getResponse().message).not.toContain(completeProfile.nationalIdDocument);
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('refuses approval with the Arabic retry message when verification fails', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    storage.list.mockRejectedValue(new ServiceUnavailableException('storage unavailable'));

    let caught: any;
    try {
      await service.reviewCaptain('u1', CaptainStatus.ACTIVE);
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ status: 503 });
    expect(caught.getResponse().message).toBe('تعذّر التحقق من المستندات، حاول لاحقاً.');
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it.each([CaptainStatus.PENDING, CaptainStatus.REJECTED])(
    'requires the motorbike photo for a %s application',
    async (status) => {
      prisma.captainProfile.findUnique.mockResolvedValue({
        ...completeProfile,
        status,
        vehiclePhotoDocument: 'PENDING_UPLOAD',
      });

      await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      expect(prisma.captainProfile.update).not.toHaveBeenCalled();
    },
  );

  it('does not require the motorbike photo to restore a suspended captain', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      ...completeProfile,
      status: CaptainStatus.SUSPENDED,
      vehiclePhotoDocument: 'PENDING_UPLOAD',
    });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).resolves.toMatchObject({
      status: CaptainStatus.ACTIVE,
    });
    expect(prisma.captainProfile.update).toHaveBeenCalled();
  });

  it('does not require the motorbike photo for an already active captain', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      ...completeProfile,
      status: CaptainStatus.ACTIVE,
      vehiclePhotoDocument: 'PENDING_UPLOAD',
    });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).resolves.toMatchObject({
      status: CaptainStatus.ACTIVE,
    });
    expect(prisma.captainProfile.update).toHaveBeenCalled();
  });

  it('rejects with a mandatory reason, stores it, and notifies the captain with it', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile, status: CaptainStatus.PENDING });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    const result = await service.reviewCaptain('u1', CaptainStatus.REJECTED, 'License image is unreadable');

    expect(result.status).toBe(CaptainStatus.REJECTED);
    expect(result.rejectionReason).toBe('License image is unreadable');
    expect(result.reviewedAt).toBeInstanceOf(Date);
    expect(notifications.create).toHaveBeenCalledWith(
      'u1',
      'تم رفض طلبك',
      expect.stringContaining('License image is unreadable'),
      'CAPTAIN',
      { screen: 'CAPTAIN_REVIEW', status: 'REJECTED' },
    );
  });

  it('refuses a rejection without a reason', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });

    await expect(service.reviewCaptain('u1', CaptainStatus.REJECTED)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.reviewCaptain('u1', CaptainStatus.REJECTED, '  ')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('requests a document re-upload without changing the captain status', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
      status: CaptainStatus.REJECTED,
      documentReview: null,
    });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    const result = await service.requestDocumentReupload(
      'u1',
      'license',
      '  license   image is blurry  ',
      'admin-1',
    );

    expect(prisma.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      data: {
        documentReview: {
          license: expect.objectContaining({
            status: 'REQUESTED',
            reason: 'license image is blurry',
            requestedBy: 'admin-1',
            requestedAt: expect.any(String),
            submittedAt: null,
          }),
        },
      },
    });
    expect((prisma.captainProfile.update.mock.calls[0][0] as any).data.status).toBeUndefined();
    expect(notifications.create).toHaveBeenCalledWith(
      'u1',
      'مطلوب إعادة رفع مستند',
      'license image is blurry',
      'CAPTAIN',
      {
        screen: 'CAPTAIN_REVIEW',
        docType: 'license',
        reason: 'license image is blurry',
        route: '/captain-documents',
      },
    );
    expect(result.documentReviews.license).toMatchObject({
      status: 'REQUESTED',
      reason: 'license image is blurry',
    });
  });

  it('rejects unknown document types and invalid re-upload reasons', async () => {
    await expect(
      service.requestDocumentReupload('u1', 'passport', 'Valid reason', 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.requestDocumentReupload('u1', 'license', '  a  ', 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.requestDocumentReupload('u1', 'license', 'x'.repeat(301), 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('returns 404 when the captain does not exist', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue(null);

    await expect(
      service.requestDocumentReupload('missing', 'license', 'Valid reason', 'admin-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('accepts a submitted document and clears the reason', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
      documentReview: {
        vehicle: {
          status: 'SUBMITTED',
          reason: 'Old reason',
          requestedAt: '2026-12-01T00:00:00.000Z',
          requestedBy: 'admin-1',
          submittedAt: '2026-12-02T00:00:00.000Z',
        },
      },
    });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    const result = await service.acceptCaptainDocument('u1', 'vehicle', 'admin-2');

    expect(prisma.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      data: {
        documentReview: {
          vehicle: expect.objectContaining({
            status: 'APPROVED',
            reason: null,
            requestedBy: 'admin-1',
            submittedAt: '2026-12-02T00:00:00.000Z',
          }),
        },
      },
    });
    expect(result.documentReviews.vehicle?.status).toBe('APPROVED');
  });

  it('accepts a document with no prior request using the current admin id', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ userId: 'u1', documentReview: null });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await service.acceptCaptainDocument('u1', 'profile-photo', 'admin-2');

    expect(prisma.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'u1' },
      data: {
        documentReview: {
          'profile-photo': expect.objectContaining({
            status: 'APPROVED',
            reason: null,
            requestedBy: 'admin-2',
          }),
        },
      },
    });
  });

  it('refuses to accept a document that was only requested, not re-uploaded', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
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

    await expect(service.acceptCaptainDocument('u1', 'license', 'admin-2')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });

  it('returns admin document reviews without the raw JSON column', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      ...completeProfile,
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
    storage.list.mockResolvedValue([...uploadedKeys]);

    const result = (await service.captain('u1')) as any;

    expect(result.documentReview).toBeUndefined();
    expect(result.documentReviews.license).toMatchObject({
      status: 'REQUESTED',
      reason: 'Blurry',
      requestedBy: 'admin-1',
    });
  });

  it('flags captains with a submitted document in the list', async () => {
    prisma.captainProfile.findMany.mockResolvedValue([
      {
        userId: 'u1',
        user: { id: 'u1', name: 'Cap' },
        documentReview: {
          license: {
            status: 'SUBMITTED',
            reason: 'Blurry',
            requestedAt: '2026-12-01T00:00:00.000Z',
            requestedBy: 'admin-1',
            submittedAt: '2026-12-02T00:00:00.000Z',
          },
        },
      },
    ]);

    const rows = (await service.captains({})) as any[];

    expect(rows[0].hasSubmittedDocuments).toBe(true);
    expect(rows[0].documentReview).toBeUndefined();
  });

  it('restores a suspended captain without re-checking documents', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
      status: CaptainStatus.SUSPENDED,
      nationalIdDocument: 'PENDING_UPLOAD',
      nationalIdBackDocument: 'PENDING_UPLOAD',
      licenseDocument: 'PENDING_UPLOAD',
      licenseBackDocument: 'PENDING_UPLOAD',
      vehicleDocument: 'PENDING_UPLOAD',
      vehicleBackDocument: 'PENDING_UPLOAD',
      profilePhotoDocument: 'PENDING_UPLOAD',
    });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    const result = await service.reviewCaptain('u1', CaptainStatus.ACTIVE);

    expect(result.status).toBe(CaptainStatus.ACTIVE);
    expect(notifications.create).toHaveBeenCalledWith('u1', 'تم استعادة حسابك', expect.any(String), 'CAPTAIN', {
      screen: 'CAPTAIN_REVIEW',
      status: 'ACTIVE',
    });
  });

  it('pushes the document re-upload request with string-only data', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
      status: CaptainStatus.REJECTED,
      documentReview: null,
    });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await service.requestDocumentReupload('u1', 'license', '  license   image is blurry  ', 'admin-1');

    expect(fcm.notifyUser).toHaveBeenCalledTimes(1);
    const [userId, title, body, data] = fcm.notifyUser.mock.calls[0];
    expect(userId).toBe('u1');
    expect(title).toBe('مطلوب إعادة رفع مستند');
    expect(body).toBe('license image is blurry');
    expect(data).toEqual({
      type: 'captain_status',
      screen: 'CAPTAIN_REVIEW',
      docType: 'license',
      reason: 'license image is blurry',
      route: '/captain-documents',
    });
    expect(Object.values(data).every((value) => typeof value === 'string')).toBe(true);
  });

  it('pushes approval with the same title and body stored in the inbox', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await service.reviewCaptain('u1', CaptainStatus.ACTIVE);

    expect(fcm.notifyUser).toHaveBeenCalledWith(
      'u1',
      'تم اعتماد حسابك',
      'تم اعتماد حساب المندوب. يمكنك الآن قبول الطلبات.',
      { type: 'captain_status', screen: 'CAPTAIN_REVIEW', status: 'ACTIVE' },
    );
    const data = fcm.notifyUser.mock.calls[fcm.notifyUser.mock.calls.length - 1][3];
    expect(Object.values(data).every((value) => typeof value === 'string')).toBe(true);
  });

  it('pushes rejection with the reason and suspension with its own title', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile, status: CaptainStatus.PENDING });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));

    await service.reviewCaptain('u1', CaptainStatus.REJECTED, 'License image is unreadable');

    expect(fcm.notifyUser).toHaveBeenCalledWith(
      'u1',
      'تم رفض طلبك',
      expect.stringContaining('License image is unreadable'),
      { type: 'captain_status', screen: 'CAPTAIN_REVIEW', status: 'REJECTED' },
    );

    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile, status: CaptainStatus.ACTIVE });

    await service.reviewCaptain('u1', CaptainStatus.SUSPENDED);

    expect(fcm.notifyUser).toHaveBeenLastCalledWith(
      'u1',
      'تم إيقاف حسابك',
      'تم إيقاف حساب المندوب. يرجى التواصل مع الدعم.',
      { type: 'captain_status', screen: 'CAPTAIN_REVIEW', status: 'SUSPENDED' },
    );
    for (const call of fcm.notifyUser.mock.calls) {
      expect(Object.values(call[3]).every((value) => typeof value === 'string')).toBe(true);
    }
  });

  it('does not fail or delay the review when the push is rejected', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));
    fcm.notifyUser.mockRejectedValueOnce(new Error('FCM is down'));

    const result = await service.reviewCaptain('u1', CaptainStatus.ACTIVE);

    expect(result.status).toBe(CaptainStatus.ACTIVE);
    // Let the detached catch run; an unhandled rejection would fail the test.
    await Promise.resolve();
  });

  it('skips the push when the in-app notification could not be stored', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ ...completeProfile });
    prisma.captainProfile.update.mockImplementation(async ({ data }: any) => ({ userId: 'u1', ...data }));
    notifications.create.mockRejectedValueOnce(new Error('insert failed'));

    await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).resolves.toMatchObject({
      status: CaptainStatus.ACTIVE,
    });
    expect(fcm.notifyUser).not.toHaveBeenCalled();
  });

  it('never pushes when the admin action itself fails', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      ...completeProfile,
      profilePhotoDocument: 'PENDING_UPLOAD',
    });

    await expect(service.reviewCaptain('u1', CaptainStatus.ACTIVE)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    await expect(
      service.requestDocumentReupload('u1', 'passport', 'Valid reason', 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fcm.notifyUser).not.toHaveBeenCalled();
  });

  // Even an admin holding CAPTAINS/EDIT must not be able to point these
  // endpoints at an ADMIN or CLIENT id: the guard checks the section, this
  // check validates the target user's role.
  it('refuses ADMIN and CLIENT targets on every captain endpoint', async () => {
    for (const role of ['ADMIN', 'CLIENT'] as const) {
      prisma.user.findUnique.mockResolvedValue({ id: 'x', role });

      await expect(service.captain('x')).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.reviewCaptain('x', CaptainStatus.ACTIVE),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.requestDocumentReupload('x', 'license', 'Valid reason', 'admin-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.acceptCaptainDocument('x', 'license', 'admin-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.captainDocument('x', 'identity')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    }

    expect(prisma.captainProfile.findUnique).not.toHaveBeenCalled();
    expect(prisma.captainProfile.update).not.toHaveBeenCalled();
  });
});

describe('Admin captain review endpoints require the ADMIN role', () => {
  it('declares ADMIN on the controller', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, AdminController) as string[] | undefined;
    expect(roles).toContain('ADMIN');
  });

  it.each(['reject', 'requestDocumentReupload', 'acceptCaptainDocument'] as const)(
    'denies non-admin users and allows admins on %s',
    (handler) => {
      const guard = new RolesGuard(new Reflector());
      const context = (role: string) => ({
        getHandler: () => AdminController.prototype[handler],
        getClass: () => AdminController,
        switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      }) as any;

      expect(guard.canActivate(context('CLIENT'))).toBe(false);
      expect(guard.canActivate(context('CAPTAIN'))).toBe(false);
      expect(guard.canActivate(context('ADMIN'))).toBe(true);
    },
  );
});
