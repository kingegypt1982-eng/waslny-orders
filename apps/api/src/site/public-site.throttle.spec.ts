import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { PublicSiteController } from './public-site.controller';
import { SiteLeadsService } from './site-leads.service';
import { SiteSettingsService } from './site-settings.service';

describe('Public lead throttling', () => {
  let app: NestExpressApplication;
  const leads = { create: jest.fn().mockResolvedValue({ ok: true }) };
  const settings = { getPublicSettings: jest.fn().mockResolvedValue({}) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({
          errorMessage: 'تم تجاوز عدد المحاولات المسموح. حاول مرة أخرى لاحقًا.',
          throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
        }),
      ],
      controllers: [PublicSiteController],
      providers: [
        { provide: SiteSettingsService, useValue: settings },
        { provide: SiteLeadsService, useValue: leads },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', 1);
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns the Arabic throttled message after 5 submissions per hour', async () => {
    const body = {
      type: 'CLIENT',
      name: 'Mona',
      phone: '01112345678',
      city: 'Giza',
      consent: true,
    };
    for (let i = 0; i < 5; i += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/public/leads')
        .send(body)
        .expect(201);
    }
    const blocked = await request(app.getHttpServer())
      .post('/api/v1/public/leads')
      .send(body)
      .expect(429);
    expect(blocked.body.message).toBe(
      'تم تجاوز عدد المحاولات المسموح. حاول مرة أخرى لاحقًا.',
    );
    expect(leads.create).toHaveBeenCalledTimes(5);
  });

  it('limits each X-Forwarded-For visitor separately once trust proxy is on', async () => {
    const body = {
      type: 'CLIENT',
      name: 'Mona',
      phone: '01112345678',
      city: 'Giza',
      consent: true,
    };
    leads.create.mockClear();

    for (let i = 0; i < 5; i += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/public/leads')
        .set('X-Forwarded-For', '203.0.113.10')
        .send(body)
        .expect(201);
    }
    await request(app.getHttpServer())
      .post('/api/v1/public/leads')
      .set('X-Forwarded-For', '203.0.113.10')
      .send(body)
      .expect(429);

    // A different real visitor behind the same proxy is not affected.
    await request(app.getHttpServer())
      .post('/api/v1/public/leads')
      .set('X-Forwarded-For', '203.0.113.11')
      .send(body)
      .expect(201);

    expect(leads.create).toHaveBeenCalledTimes(6);
  });
});
