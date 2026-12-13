import { BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  generateReferralCode,
  isValidReferralCode,
  REFERRAL_CODE_ALPHABET,
  ReferralService,
  samePhone,
} from './referral.service';

describe('captain referral code helpers', () => {
  it('generates WSL plus six unambiguous characters', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateReferralCode();
      expect(code).toMatch(/^WSL[A-Z2-9]{6}$/);
      for (const char of code.slice(3)) {
        expect(REFERRAL_CODE_ALPHABET).toContain(char);
      }
      expect(isValidReferralCode(code)).toBe(true);
    }
  });

  it('rejects ambiguous or malformed codes', () => {
    expect(isValidReferralCode('WSLABCDEF')).toBe(true);
    expect(isValidReferralCode('WSLABCDE0')).toBe(false);
    expect(isValidReferralCode('WSLABCDEI')).toBe(false);
    expect(isValidReferralCode('wslabcdef')).toBe(false);
    expect(isValidReferralCode('WSLABC')).toBe(false);
  });

  it('compares local and international phone formats', () => {
    expect(samePhone('01000000000', '+201000000000')).toBe(true);
    expect(samePhone('0100 000 0000', '01000000000')).toBe(true);
    expect(samePhone('01000000000', '01111111111')).toBe(false);
    expect(samePhone(null, '01000000000')).toBe(false);
  });
});

describe('AuthService captain referral sign-up', () => {
  const prisma = { user: { findUnique: jest.fn(), create: jest.fn() } };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed-token') };
  const adminNotifications = { create: jest.fn().mockResolvedValue(undefined) };
  const referrals = {
    resolveReferrer: jest.fn(),
    registerReferral: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt as unknown as JwtService,
    adminNotifications as any,
    referrals as unknown as ReferralService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    jwt.signAsync.mockResolvedValue('signed-token');
    adminNotifications.create.mockResolvedValue(undefined);
    referrals.registerReferral.mockResolvedValue(undefined);
  });

  it('links a new captain to the referrer and generates a unique own code', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(async ({ data }: any) => ({
      id: 'new-cap',
      email: data.email,
      name: data.name,
      role: data.role,
    }));
    referrals.resolveReferrer.mockResolvedValue({ referrerId: 'cap-ref', code: 'WSLABCDEF' });

    await service.register({
      email: 'New@Captain.com',
      password: 'Secret123',
      name: 'New Captain',
      phone: '01000000000',
      role: 'CAPTAIN',
      vehicleType: 'MOTORCYCLE',
      vehiclePlate: 'ABC-123',
      referralCode: 'wslabcdef',
    });

    expect(referrals.resolveReferrer).toHaveBeenCalledWith('wslabcdef', '01000000000');
    const captainCreate = prisma.user.create.mock.calls[0][0].data.captain.create;
    expect(captainCreate.referralCode).toMatch(/^WSL[A-Z2-9]{6}$/);
    expect(referrals.registerReferral).toHaveBeenCalledWith({
      referrerId: 'cap-ref',
      referredCaptainId: 'new-cap',
      code: 'WSLABCDEF',
    });
  });

  it('retries with a fresh code when only the referralCode constraint collides', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const codes: string[] = [];
    prisma.user.create
      .mockImplementationOnce(async ({ data }: any) => {
        codes.push(data.captain.create.referralCode);
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
          meta: { target: 'CaptainProfile_referralCode_key' },
        });
      })
      .mockImplementationOnce(async ({ data }: any) => {
        codes.push(data.captain.create.referralCode);
        return { id: 'new-cap', email: data.email, name: data.name, role: data.role };
      });

    await service.register({
      email: 'retry@captain.com',
      password: 'Secret123',
      name: 'Retry Captain',
      phone: '01000000001',
      role: 'CAPTAIN',
      vehicleType: 'MOTORCYCLE',
      vehiclePlate: 'ABC-123',
    });

    expect(prisma.user.create).toHaveBeenCalledTimes(2);
    expect(codes).toHaveLength(2);
    expect(codes[0]).toMatch(/^WSL[A-Z2-9]{6}$/);
    expect(codes[1]).toMatch(/^WSL[A-Z2-9]{6}$/);
  });

  it('does not retry a unique collision that is not the referral code', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const emailError = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: 'User_email_key' },
    });
    prisma.user.create.mockRejectedValueOnce(emailError);

    await expect(
      service.register({
        email: 'duplicate@captain.com',
        password: 'Secret123',
        name: 'Duplicate Captain',
        phone: '01000000002',
        role: 'CAPTAIN',
        vehicleType: 'MOTORCYCLE',
        vehiclePlate: 'ABC-124',
      }),
    ).rejects.toBe(emailError);
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
  });

  it('does not resolve a referrer when no code was supplied or for clients', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(async ({ data }: any) => ({
      id: 'id-1',
      email: data.email,
      name: data.name,
      role: data.role,
    }));

    await service.register({
      email: 'client@example.com',
      password: 'Secret123',
      name: 'Client',
      phone: '01000000000',
      role: 'CLIENT',
      referralCode: 'WSLABCDEF',
    });

    expect(referrals.resolveReferrer).not.toHaveBeenCalled();
    expect(referrals.registerReferral).not.toHaveBeenCalled();
  });

  it('links a Google-created captain to the referrer', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.email) return null;
      return { phone: null, captain: { vehicleType: null, vehiclePlate: null } };
    });
    prisma.user.create.mockImplementation(async ({ data }: any) => ({
      id: 'google-cap',
      email: data.email,
      name: data.name,
      role: data.role,
    }));
    referrals.resolveReferrer.mockResolvedValue({ referrerId: 'cap-ref', code: 'WSLABCDEF' });
    (service as any).verifyGoogleToken = jest.fn().mockResolvedValue({
      sub: 'google-sub',
      email: 'captain@example.com',
      name: 'Google Captain',
    });

    await service.googleLogin({
      idToken: 'google-token-value',
      role: 'CAPTAIN',
      termsAccepted: true,
      referralCode: 'WSLABCDEF',
    });

    const captainCreate = prisma.user.create.mock.calls[0][0].data.captain.create;
    expect(captainCreate.referralCode).toMatch(/^WSL[A-Z2-9]{6}$/);
    expect(referrals.registerReferral).toHaveBeenCalledWith({
      referrerId: 'cap-ref',
      referredCaptainId: 'google-cap',
      code: 'WSLABCDEF',
    });
  });
});

describe('ReferralService.resolveReferrer', () => {
  const prisma = {
    captainProfile: { findUnique: jest.fn() },
  };
  const service = new ReferralService(prisma as unknown as PrismaService);

  beforeEach(() => jest.clearAllMocks());

  const arabic = (error: unknown) => {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as any;
  };

  it('rejects an invalid code format in Arabic', async () => {
    try {
      await service.resolveReferrer('BAD', '01000000000');
    } catch (error) {
      const body = arabic(error);
      expect(body.message).toBe('كود الإحالة غير صالح');
      return;
    }
    throw new Error('expected resolveReferrer to reject');
  });

  it('rejects an unknown code', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue(null);
    await expect(service.resolveReferrer('WSLABCDEF', '01000000000')).rejects.toMatchObject({
      response: { message: 'كود الإحالة غير موجود' },
    });
  });

  it('rejects an inactive referrer', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'cap-ref',
      status: 'PENDING',
      user: { phone: '01011111111', suspendedAt: null },
    });
    await expect(service.resolveReferrer('WSLABCDEF', '01000000000')).rejects.toMatchObject({
      response: { message: 'صاحب كود الإحالة غير مفعّل حالياً' },
    });
  });

  it('rejects the same phone number', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'cap-ref',
      status: 'ACTIVE',
      user: { phone: '01000000000', suspendedAt: null },
    });
    await expect(service.resolveReferrer('WSLABCDEF', '+201000000000')).rejects.toMatchObject({
      response: { message: 'لا يمكن استخدام كود إحالة لرقم هاتف مطابق' },
    });
  });

  it('returns the referrer for a valid active code', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'cap-ref',
      status: 'ACTIVE',
      user: { phone: '01011111111', suspendedAt: null },
    });
    await expect(service.resolveReferrer(' wslabcdef ', '01000000000')).resolves.toEqual({
      referrerId: 'cap-ref',
      code: 'WSLABCDEF',
    });
  });
});
