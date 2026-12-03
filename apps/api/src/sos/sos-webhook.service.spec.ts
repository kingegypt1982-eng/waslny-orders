import { Logger } from '@nestjs/common';
import {
  buildWebhookRequest,
  normalizeWebhookFormat,
  SosWebhookService,
  type SosWebhookPayload,
} from './sos-webhook.service';

const payload: SosWebhookPayload = {
  alertId: 'sos1',
  captainId: 'c1',
  captainName: 'Captain One',
  captainPhone: '01000000000',
  orderId: 'o1',
  orderReference: 'REF-1',
  latitude: 30.1,
  longitude: 31.2,
  accuracy: 8,
  createdAt: new Date('2026-01-01T00:00:00Z'),
};

function setup(url: string | undefined, format?: string) {
  const values: Record<string, string | undefined> = {
    SOS_NOTIFY_WEBHOOK_URL: url,
    SOS_NOTIFY_WEBHOOK_FORMAT: format,
  };
  const config = { get: jest.fn((key: string) => values[key]) };
  return new SosWebhookService(config as never);
}

describe('SOS webhook', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('normalizes unknown formats to plain text', () => {
    expect(normalizeWebhookFormat(undefined)).toBe('text');
    expect(normalizeWebhookFormat('DISCORD')).toBe('discord');
    expect(normalizeWebhookFormat('slack')).toBe('slack');
    expect(normalizeWebhookFormat('json')).toBe('json');
    expect(normalizeWebhookFormat('telegram')).toBe('text');
  });

  it('builds text, Discord, Slack and raw JSON bodies', () => {
    const text = buildWebhookRequest('text', payload);
    expect(text.headers['Content-Type']).toContain('text/plain');
    expect(text.body).toContain('Captain One');
    expect(text.body).toContain('01000000000');
    expect(text.body).toContain('https://www.google.com/maps?q=30.1,31.2');

    expect(JSON.parse(buildWebhookRequest('discord', payload).body)).toEqual({
      content: expect.stringContaining('Captain One'),
    });
    expect(JSON.parse(buildWebhookRequest('slack', payload).body)).toEqual({
      text: expect.stringContaining('Captain One'),
    });
    expect(JSON.parse(buildWebhookRequest('json', payload).body)).toMatchObject({
      event: 'sos',
      alertId: 'sos1',
      captainId: 'c1',
      orderReference: 'REF-1',
      mapUrl: 'https://www.google.com/maps?q=30.1,31.2',
    });
  });

  it('does nothing when the URL is not configured', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    await setup(undefined).notify(payload);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the configured body format and swallows failures', async () => {
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ ok: true, status: 200 });
    global.fetch = fetchMock as never;

    await setup('https://ntfy.sh/secret-topic', 'text').notify(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('https://ntfy.sh/secret-topic'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': expect.stringContaining('text/plain'),
        }),
      }),
    );

    await setup('https://ntfy.sh/secret-topic', 'json').notify(payload);
    const body = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(body.alertId).toBe('sos1');
  });

  it('never logs the full webhook URL', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('boom')) as never;

    await setup('https://ntfy.sh/super-secret-topic', 'text').notify(payload);

    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('ntfy.sh');
    expect(logged).not.toContain('super-secret-topic');
  });
});
