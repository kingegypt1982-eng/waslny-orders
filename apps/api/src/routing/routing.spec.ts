import { ValidationPipe } from '@nestjs/common';
import { OrsRoutingProvider } from './ors-routing.provider';
import { RoutingService } from './routing.service';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';
import { RoutePreviewDto, GeocodeSearchDto } from './dto/routing.dto';

const pickup = { lat: 30.0444, lng: 31.2357 };
const dropoff = { lat: 30.0131, lng: 31.2089 };

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('RoutingService', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env.ORS_API_KEY = 'unit-test-key';
    process.env.ROUTING_PROVIDER = 'ors';
    OrsRoutingProvider.dailyCalls = 0;
  });

  afterEach(() => {
    fetchSpy?.mockRestore();
    delete process.env.ORS_API_KEY;
    delete process.env.ROUTING_PROVIDER;
  });

  const buildService = () =>
    new RoutingService(new OrsRoutingProvider(), new StraightLineRoutingProvider());

  it('sends coordinates to ORS in [longitude, latitude] order', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      response({
        features: [
          {
            properties: { summary: { distance: 5000, duration: 900 } },
            geometry: { coordinates: [[31.23, 30.04], [31.20, 30.01]] },
          },
        ],
      }),
    );

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(false);
    expect(result.distanceMeters).toBe(5000);
    const sent = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(sent.coordinates[0]).toEqual([31.2357, 30.0444]);
    expect(sent.coordinates[1]).toEqual([31.2089, 30.0131]);
  });

  it('caches previews keyed by rounded coordinates', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      response({
        features: [
          {
            properties: { summary: { distance: 1000, duration: 200 } },
            geometry: { coordinates: [[31.23, 30.04], [31.20, 30.01]] },
          },
        ],
      }),
    );
    const service = buildService();
    await service.preview(pickup, dropoff, []);
    await service.preview(pickup, dropoff, []);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to an approximate route on ORS 429', async () => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(response({}, 429));

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(true);
    expect(result.points.length).toBeGreaterThan(1);
  });

  it('uses the straight-line provider when no key is configured', async () => {
    delete process.env.ORS_API_KEY;
    fetchSpy = jest.spyOn(global, 'fetch');

    const result = await buildService().preview(pickup, dropoff, []);

    expect(result.approximate).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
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
