import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type SosWebhookFormat = 'text' | 'discord' | 'slack' | 'json';

export interface SosWebhookPayload {
  alertId: string;
  captainId: string;
  captainName: string;
  captainPhone: string | null;
  orderId: string | null;
  orderReference: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  createdAt: Date;
}

export function normalizeWebhookFormat(
  value: string | undefined | null,
): SosWebhookFormat {
  switch ((value ?? '').trim().toLowerCase()) {
    case 'discord':
      return 'discord';
    case 'slack':
      return 'slack';
    case 'json':
      return 'json';
    default:
      // `text` is the safe default: ntfy.sh and similar services accept it.
      return 'text';
  }
}

export function sosMapUrl(
  latitude: number | null,
  longitude: number | null,
): string | null {
  if (latitude === null || longitude === null) return null;
  return `https://www.google.com/maps?q=${latitude},${longitude}`;
}

export function buildSosMessage(payload: SosWebhookPayload): string {
  const mapUrl = sosMapUrl(payload.latitude, payload.longitude);
  const phone = payload.captainPhone?.trim() || 'غير متاح';
  const order = payload.orderReference?.trim() || 'بدون طلب';
  return [
    '🚨 نداء استغاثة',
    `الكابتن: ${payload.captainName}`,
    `الهاتف: ${phone}`,
    `الطلب: ${order}`,
    `الموقع: ${mapUrl ?? 'الموقع غير متاح'}`,
  ].join('\n');
}

export function buildWebhookRequest(
  format: SosWebhookFormat,
  payload: SosWebhookPayload,
): { headers: Record<string, string>; body: string } {
  const message = buildSosMessage(payload);
  const json = {
    event: 'sos',
    alertId: payload.alertId,
    captainId: payload.captainId,
    captainName: payload.captainName,
    captainPhone: payload.captainPhone,
    orderId: payload.orderId,
    orderReference: payload.orderReference,
    latitude: payload.latitude,
    longitude: payload.longitude,
    accuracy: payload.accuracy,
    mapUrl: sosMapUrl(payload.latitude, payload.longitude),
    createdAt: payload.createdAt.toISOString(),
  };

  if (format === 'json') {
    return {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(json),
    };
  }
  if (format === 'discord') {
    return {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ content: message }),
    };
  }
  if (format === 'slack') {
    return {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ text: message }),
    };
  }
  return {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: message,
  };
}

/**
 * Optional SOS webhook (ntfy.sh / Discord / Slack / raw JSON). The URL is read
 * from the environment only and is never written to the logs. Every failure is
 * swallowed: saving the alert is the priority and must not depend on this.
 */
@Injectable()
export class SosWebhookService {
  private readonly logger = new Logger(SosWebhookService.name);

  constructor(private readonly config: ConfigService) {}

  async notify(payload: SosWebhookPayload): Promise<void> {
    const rawUrl = this.config.get<string>('SOS_NOTIFY_WEBHOOK_URL')?.trim();
    if (!rawUrl) return;

    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      this.logger.warn('SOS webhook URL is invalid; skipping notification');
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      this.logger.warn('SOS webhook URL must be HTTP(S); skipping notification');
      return;
    }

    const format = normalizeWebhookFormat(
      this.config.get<string>('SOS_NOTIFY_WEBHOOK_FORMAT'),
    );
    const request = buildWebhookRequest(format, payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn(
          `SOS webhook responded ${response.status} (host=${url.host})`,
        );
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UnknownError';
      // Only the host is logged; the full URL can contain a secret token.
      this.logger.warn(`SOS webhook failed (host=${url.host}, ${name})`);
    } finally {
      clearTimeout(timer);
    }
  }
}
