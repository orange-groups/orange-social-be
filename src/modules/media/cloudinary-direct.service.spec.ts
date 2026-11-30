import { ConfigService } from '@nestjs/config';
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryService } from './cloudinary.service';

function service(secret = 'fixture-secret') {
  return new CloudinaryService(
    new ConfigService({
      CLOUDINARY_CLOUD_NAME: 'fixture-cloud',
      CLOUDINARY_API_KEY: 'fixture-key',
      CLOUDINARY_API_SECRET: secret,
    }),
  );
}
// Signing is real SDK code. Only network-facing SDK methods are mocked.
describe('CloudinaryService signed direct adapter', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each(['image', 'video'] as const)(
    'signs immutable %s fields with the real SDK and excludes secrets',
    (type) => {
      const result = service().prepareManaged(
        'managed/owner/reservation',
        type,
        1234567890,
      );
      expect(result.uploadUrl).toBe(
        `https://api.cloudinary.com/v1_1/fixture-cloud/${type}/upload`,
      );
      const { api_key, signature, ...signed } = result.fields;
      expect(api_key).toBe('fixture-key');
      expect(signed).toEqual({
        public_id: 'managed/owner/reservation',
        timestamp: '1234567890',
        type: 'authenticated',
        overwrite: 'false',
        allowed_formats: type === 'image' ? 'jpg,jpeg,png,webp' : 'mp4,webm',
      });
      const canonical = Object.entries(signed)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${String(value)}`)
        .join('&');
      expect(signature).toBe(
        createHash('sha1')
          .update(canonical + 'fixture-secret')
          .digest('hex'),
      );
      expect(JSON.stringify(result)).not.toContain('fixture-secret');
      expect(
        service().prepareManaged('managed/owner/reservation', type, 1234567890),
      ).toEqual(result);
    },
  );
  it('requires configured credentials before signing', () => {
    expect(() => service('').prepareManaged('id', 'image', 1)).toThrow(
      ServiceUnavailableException,
    );
  });
  it('queries only the server-selected key/resource namespace and fails closed on provider outage', async () => {
    const metadata = { public_id: 'reserved', bytes: 32 };
    const lookup = jest
      .spyOn(cloudinary.api, 'resource')
      .mockResolvedValue(metadata);
    await expect(
      service().inspectManaged('reserved', 'video'),
    ).resolves.toEqual(metadata);
    expect(lookup).toHaveBeenCalledWith('reserved', {
      resource_type: 'video',
      type: 'authenticated',
      timeout: 15000,
    });
    lookup.mockRejectedValueOnce(new Error('private provider failure'));
    await expect(service().inspectManaged('reserved', 'image')).rejects.toThrow(
      BadGatewayException,
    );
    lookup.mockResolvedValueOnce(null);
    await expect(service().inspectManaged('reserved', 'image')).rejects.toThrow(
      BadGatewayException,
    );
  });
  it('cleans every authenticated resource namespace and tolerates already-absent resources', async () => {
    const destroy = jest
      .spyOn(cloudinary.uploader, 'destroy')
      .mockResolvedValue({ result: 'not found' });
    await service().destroyDirect('reserved');
    expect(destroy.mock.calls).toEqual(
      ['image', 'video', 'raw'].map((resource_type) => [
        'reserved',
        { resource_type, type: 'authenticated', invalidate: true },
      ]),
    );
    destroy.mockRejectedValueOnce(Error('provider unavailable'));
    await expect(service().destroyDirect('reserved')).rejects.toThrow(
      BadGatewayException,
    );
  });
  it('profile URL is signed authenticated delivery and contains no secret', () => {
    const url = service().profileDeliveryUrl('managed/owner/id', 'png');
    expect(url).toMatch(
      /^https:\/\/res.cloudinary.com\/fixture-cloud\/image\/authenticated\/s--/,
    );
    expect(url).toContain('/managed/owner/id.png');
    expect(url).not.toContain('fixture-secret');
  });
});
