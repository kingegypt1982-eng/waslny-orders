import { ValidationPipe } from '@nestjs/common';
import { OrsRoutingProvider } from './ors-routing.provider';
import { RoutingService } from './routing.service';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';
import { RoutePoint } from './routing-provider';
import { RoutePreviewDto, GeocodeSearchDto } from './dto/routing.dto';

const pickup = { lat: 30.0444, lng: 31.2357 };
const dropoff = { lat: 30.0131, lng: 31.2089 };
const KEY = 'unit-test-key';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function encodePolyline(points: RoutePoint[]): string {
  const encodeValue = (value: number): string => {
    const scaled = Math.round(value * 1e5);
    let v = scaled < 0 ? ~(scaled << 1) : scaled << 1;
    let out = '';
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>>= 5;
    }
    return out + String.fromCharCode(v + 63);
  };
  return points.map((p) => `${encodeValue(p.lat)}${encodeValue(p.lng)}`).join('');
}

const successBody = () => ({
  routes: [
    {
      summary: { distance: 5000, duration: 900 },
      geometry: encodePolyline([pickup, { lat: 30.03, lng: 31.22 }, dropoff]),
    },
  ],
});

describe('RoutingService / ORS provider', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  let fetchSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let originalKey: string | undefined;
  let originalProvider: string | undefined;

  beforeEach(() => {
    originalKey = process.env.ORS_API_KEY;
    originalProvider = process.env.ROUTING_PROVIDER;
    process.env.ORS_API_KEY = KEY;
    process.env.ROUTING_PROVIDER = 'ors';
    OrsRoutingProvider.resetDiagnostics();
    warnSpy = jest.spyOn(OrsRoutingProvider.logger, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    fetchSpy?.mockRestore();
    warnSpy?.mockRestore();
    if (originalKey === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = originalKey;
    if (originalProvider === undefined) delete process.env.ROUTING_PROVIDER;
    else process.env.ROUTING_PROVIDER = originalProvider;
  });

  const buildService = () =>
    new RoutingService(new OrsRoutingProvider(), new StraightLineRoutingProvider());

  it('uses the working ORS host/path, bare Authorization header and [lng,lat] body', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(response(successBody()));

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(false);
    expect(result.provider).toBe('ors');
    expect(result.distanceMeters).toBe(5000);
    expect(result.points[0].lat).toBeCloseTo(pickup.lat, 3);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.heigit.org/openrouteservice/v2/directions/driving-car');
    expect((init.headers as Record<string, string>).Authorization).toBe(KEY);
    expect(JSON.stringify(init.headers)).not.toContain('Bearer');
    const sent = JSON.parse(String(init.body));
    expect(Object.keys(sent)).toEqual(['coordinates']);
    expect(sent.coordinates[0]).toEqual([31.2357, 30.0444]);
    expect(sent.coordinates[1]).toEqual([31.2089, 30.0131]);
  });

  it('normalises quotes and spaces in ORS_API_KEY and ROUTING_PROVIDER', async () => {
    process.env.ORS_API_KEY = `  "${KEY}"  `;
    process.env.ROUTING_PROVIDER = '  "ors"  ';
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(response(successBody()));

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.provider).toBe('ors');
    const init = fetchSpy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe(KEY);
  });

  it('reports PROVIDER_DISABLED when ROUTING_PROVIDER is not ors', async () => {
    process.env.ROUTING_PROVIDER = '"straight"';
    fetchSpy = jest.spyOn(global, 'fetch');

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(true);
    expect(result.provider).toBe('fallback');
    expect(result.fallbackReason).toBe('PROVIDER_DISABLED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports NO_KEY without calling ORS', async () => {
    delete process.env.ORS_API_KEY;
    fetchSpy = jest.spyOn(global, 'fetch');

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(true);
    expect(result.fallbackReason).toBe('NO_KEY');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'ORS_AUTH', 'invalid key'],
    [403, 'ORS_AUTH', 'forbidden'],
    [429, 'ORS_RATE_LIMIT', 'quota exceeded'],
    [404, 'ORS_NO_ROUTE', 'no route found'],
    [503, 'ORS_ERROR', 'upstream down'],
  ])('maps HTTP %i to %s and logs a throttled warn without the key', async (
    status,
    reason,
    detail,
  ) => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      response({ error: { message: detail } }, status),
    );

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(true);
    expect(result.provider).toBe('fallback');
    expect(result.fallbackReason).toBe(reason);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const log = String(warnSpy.mock.calls[0][0]);
    expect(log).toContain(`status=${status}`);
    expect(log).toContain(detail);
    expect(log).not.toContain(KEY);
    expect(log).not.toContain('Authorization');
  });

  it('maps a timeout to ORS_TIMEOUT', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(
      Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    );

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.fallbackReason).toBe('ORS_TIMEOUT');
    expect(String(warnSpy.mock.calls[0][0])).toContain('status=TIMEOUT');
  });

  it('maps an unroutable point with an empty routes array to ORS_NO_ROUTE', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(response({ routes: [] }));

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.fallbackReason).toBe('ORS_NO_ROUTE');
    expect(result.approximate).toBe(true);
  });

  it('maps a malformed success response to ORS_ERROR', async () => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } } as unknown as Response);

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.fallbackReason).toBe('ORS_ERROR');
    expect(String(warnSpy.mock.calls[0][0])).toContain('status=PARSE');
  });

  it('warns at most once per error type per minute', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(response({}, 401));
    const service = buildService();

    await service.preview(pickup, dropoff, []);
    await service.preview({ lat: 30.1, lng: 31.1 }, { lat: 30.2, lng: 31.2 }, []);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('caches previews keyed by rounded coordinates', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(response(successBody()));
    const service = buildService();
    await service.preview(pickup, dropoff, []);
    await service.preview(pickup, dropoff, []);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('exposes non-sensitive routing status', () => {
    delete process.env.ORS_API_KEY;
    const status = buildService().status();

    expect(status).toEqual({
      provider: 'fallback',
      keyConfigured: false,
      dailyCalls: 0,
      lastFailureReason: 'NO_KEY',
    });
  });

  it('validates route and geocode input', async () => {
    await expect(
      pipe.transform(
        { pickup: { lat: 99, lng: 31 }, dropoff: dropoff },
        { type: 'body', metatype: RoutePreviewDto },
      ),
    ).rejects.toBeDefined();
    await expect(
      pipe.transform(
        { q: 'x'.repeat(200) },
        { type: 'query', metatype: GeocodeSearchDto },
      ),
    ).rejects.toBeDefined();
  });
});
