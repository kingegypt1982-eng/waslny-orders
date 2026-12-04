import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  initializeApp,
  cert,
  getApps,
  App,
  ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getDatabase, Database } from 'firebase-admin/database';
import { getMessaging, Messaging } from 'firebase-admin/messaging';

type RawServiceAccount = {
  private_key?: unknown;
  [key: string]: unknown;
};

@Injectable()
export class FirebaseService implements OnModuleInit {
  private readonly logger = new Logger(FirebaseService.name);
  private app: App | null = null;
  private warnedMissingServiceAccount = false;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    this.initialize();
  }

  /**
   * Firebase Admin is required for FCM trip alerts, so it must not depend on
   * CHAT_ENABLED. Chat is gated separately in ChatService / FirebaseController.
   */
  private initialize() {
    const serviceAccountPath = this.config.get<string>(
      'FIREBASE_SERVICE_ACCOUNT_PATH',
    );
    const serviceAccountJson = this.config.get<string>(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
    );

    if (!serviceAccountPath && !serviceAccountJson) {
      if (!this.warnedMissingServiceAccount) {
        this.logger.warn(
          'Firebase credentials are not configured (FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON). Firebase Admin (FCM/chat) is disabled; trip-alert pushes will be skipped.',
        );
        this.warnedMissingServiceAccount = true;
      }
      return;
    }

    // The mounted path stays the first choice; the JSON env var is the
    // Railway-friendly fallback. Neither value is ever logged.
    const source = serviceAccountPath ? 'path' : 'env-json';
    let stage: 'read' | 'parse' | 'cert' = 'read';

    try {
      let serviceAccount: RawServiceAccount;
      if (serviceAccountPath) {
        serviceAccount = require(serviceAccountPath) as RawServiceAccount;
      } else {
        stage = 'parse';
        serviceAccount = JSON.parse(
          serviceAccountJson as string,
        ) as RawServiceAccount;
        // Env vars keep literal \n inside private_key; convert them to real
        // newlines before the Admin SDK validates the credential.
        const privateKey = serviceAccount?.private_key;
        if (typeof privateKey === 'string') {
          serviceAccount.private_key = privateKey.replace(/\\n/g, '\n');
        }
      }

      stage = 'cert';
      // Reuse an already-initialized default app instead of creating a second one.
      this.app = getApps().length
        ? getApps()[0]
        : initializeApp({
            credential: cert(serviceAccount as unknown as ServiceAccount),
            databaseURL: this.config.get<string>('FIREBASE_DATABASE_URL'),
          });
      this.logger.log('Firebase Admin SDK initialized successfully');
    } catch {
      this.app = null;
      // Report only the failing source/stage: no path, JSON, or error text.
      this.logger.error(
        `Firebase Admin SDK initialization failed source=${source} stage=${stage} (values intentionally not logged)`,
      );
    }
  }

  getApp(): App | null {
    return this.app;
  }

  getDatabase(): Database | null {
    if (!this.app) return null;
    return getDatabase(this.app);
  }

  getMessaging(): Messaging | null {
    if (!this.app) return null;
    return getMessaging(this.app);
  }

  async createCustomToken(
    uid: string,
    claims?: Record<string, unknown>,
  ): Promise<string> {
    if (!this.app) {
      throw new Error('Firebase Admin SDK not initialized');
    }
    return getAuth(this.app).createCustomToken(uid, claims);
  }

  async verifyIdToken(idToken: string) {
    if (!this.app) {
      throw new Error('Firebase Admin SDK not initialized');
    }
    return getAuth(this.app).verifyIdToken(idToken);
  }

  isInitialized(): boolean {
    return this.app !== null;
  }

  async sendNotification(
    token: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    if (!this.app) {
      // Missing/invalid credentials must never break order creation.
      this.logger.warn(
        'Firebase Admin SDK not initialized; skipping push notification',
      );
      return;
    }
    const messaging = getMessaging(this.app);
    await messaging.send({
      token,
      notification: { title, body },
      data,
      android: {
        priority: 'high',
        notification: {
          channelId: 'trip_alerts_v2',
          priority: 'max',
          defaultSound: false,
          sound: 'trip_alert_sound',
          defaultVibrateTimings: false,
          vibrateTimingsMillis: [0, 500, 200, 500],
        },
      },
      apns: {
        payload: {
          aps: {
            sound: 'trip_alert_sound.wav',
            'content-available': 1,
          },
        },
      },
    });
  }

  /**
   * Sends a data-only message (no FCM `notification` block) so the app can
   * build the local notification itself. Used for new-order offers: the
   * Android handler repeats the alert on the trip-alerts channel and cancels
   * it when the offer ends. `ttl` is the maximum time FCM may hold the message,
   * in milliseconds, and matches the offer window shown to the captain.
   */
  async sendDataMessage(
    token: string,
    data: Record<string, string>,
    options?: { ttlSeconds?: number },
  ): Promise<void> {
    if (!this.app) {
      this.logger.warn(
        'Firebase Admin SDK not initialized; skipping data notification',
      );
      return;
    }
    const ttlSeconds = Math.max(1, Math.floor(options?.ttlSeconds ?? 30));
    const messaging = getMessaging(this.app);
    await messaging.send({
      token,
      data,
      android: {
        priority: 'high',
        ttl: ttlSeconds * 1000,
      },
      apns: {
        payload: {
          aps: { 'content-available': 1 },
        },
        headers: {
          'apns-priority': '5',
          'apns-push-type': 'background',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSeconds),
        },
      },
    });
  }

  /**
   * Sends one notification to many tokens in a single FCM call. Firebase caps
   * a multicast call at 500 tokens, so callers must chunk larger audiences.
   * Invalid tokens are returned so the caller can delete them.
   */
  async sendMulticast(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
    options?: { channelId?: string },
  ): Promise<{
    successCount: number;
    failureCount: number;
    invalidTokens: string[];
  }> {
    if (tokens.length === 0) {
      return { successCount: 0, failureCount: 0, invalidTokens: [] };
    }
    if (!this.app) {
      // A broadcast must still be logged even when FCM is not configured.
      this.logger.warn(
        'Firebase Admin SDK not initialized; skipping multicast notification',
      );
      return {
        successCount: 0,
        failureCount: tokens.length,
        invalidTokens: [],
      };
    }

    const messaging = getMessaging(this.app);
    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data,
      android: {
        priority: 'high',
        notification: {
          channelId: options?.channelId ?? 'app_updates',
          priority: 'high',
          defaultSound: true,
        },
      },
      apns: {
        payload: {
          aps: {
            sound: 'default',
            'content-available': 1,
          },
        },
      },
    });

    const invalidTokens: string[] = [];
    response.responses.forEach((result, index) => {
      if (result.success) return;
      const code = result.error?.code ?? '';
      if (
        code.includes('registration-token-not-registered') ||
        code.includes('invalid-registration-token') ||
        code.includes('invalid-argument')
      ) {
        invalidTokens.push(tokens[index]);
      }
    });

    return {
      successCount: response.successCount,
      failureCount: response.failureCount,
      invalidTokens,
    };
  }
}
