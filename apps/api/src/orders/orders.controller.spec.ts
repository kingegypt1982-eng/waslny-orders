import { StreamableFile } from '@nestjs/common';
import * as fs from 'fs';
import { Readable } from 'stream';
import type { Response } from 'express';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

describe('OrdersController captain photo', () => {
  let controller: OrdersController;
  let orders: { captainPhotoForUser: jest.Mock };

  beforeEach(() => {
    orders = { captainPhotoForUser: jest.fn() };
    controller = new OrdersController(orders as unknown as OrdersService);
    jest
      .spyOn(fs, 'createReadStream')
      .mockReturnValue(Readable.from(['x']) as unknown as fs.ReadStream);
  });

  afterEach(() => jest.restoreAllMocks());

  it('streams the photo with a private cache policy and correct type', async () => {
    orders.captainPhotoForUser.mockResolvedValue({
      stream: Readable.from(['x']),
      contentType: 'image/png',
      key: 'captains/cap1/photo.png',
    });
    const res = { setHeader: jest.fn() };

    const file = await controller.captainPhoto(
      'o1',
      { id: 'client1', role: 'CLIENT' },
      res as unknown as Response,
    );

    expect(orders.captainPhotoForUser).toHaveBeenCalledWith('o1', {
      id: 'client1',
      role: 'CLIENT',
    });
    expect(res.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, max-age=300',
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'X-Content-Type-Options',
      'nosniff',
    );
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders().type).toBe('image/png');
    expect(file.getHeaders().disposition).toContain('inline');
  });

  it('lets a missing or forbidden photo fail before streaming', async () => {
    orders.captainPhotoForUser.mockRejectedValue(new Error('not found'));
    const res = { setHeader: jest.fn() };

    await expect(
      controller.captainPhoto(
        'o1',
        { id: 'stranger', role: 'CLIENT' },
        res as unknown as Response,
      ),
    ).rejects.toThrow('not found');
    expect(res.setHeader).not.toHaveBeenCalled();
  });
});
