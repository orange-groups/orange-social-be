import { BadGatewayException } from '@nestjs/common';

/** Test provider only: original bytes, no network, no provider credentials. */
export function createFixtureCloud() {
  const objects = new Map<
    string,
    { bytes: Buffer; type: 'image' | 'video'; restricted: boolean }
  >();
  const metadata = new Map<string, Record<string, unknown>>();
  const calls: { operation: string; publicId: string }[] = [];
  const key = (id: string, type: string, restricted: boolean) =>
    `${restricted ? 'authenticated' : 'upload'}:${type}:${id}`;
  function uploadManaged(
    file: Buffer,
    publicId: string,
    type: 'image' | 'video',
    format: string,
    restricted = true,
  ) {
    const id = key(publicId, type, restricted);
    if (objects.has(id)) throw new BadGatewayException('Fixture exists');
    objects.set(id, { bytes: Buffer.from(file), type, restricted });
    calls.push({ operation: 'upload', publicId });
    return Promise.resolve({
      publicId,
      secureUrl: `https://fixture.invalid/${restricted ? 'authenticated' : 'upload'}/${encodeURIComponent(publicId)}.${format}`,
    });
  }
  function readManaged(publicId: string, type: 'image' | 'video') {
    const item = objects.get(key(publicId, type, true));
    if (!item) throw new BadGatewayException('Fixture missing');
    calls.push({ operation: 'read', publicId });
    return Promise.resolve(Buffer.from(item.bytes));
  }
  function destroyManaged(
    publicId: string,
    type: 'image' | 'video',
    restricted = true,
  ) {
    objects.delete(key(publicId, type, restricted));
    calls.push({ operation: 'destroy', publicId });
    return Promise.resolve();
  }
  return {
    objects,
    calls,
    metadata,
    directUpload: (
      publicId: string,
      type: 'image' | 'video' = 'image',
      overrides: Record<string, unknown> = {},
    ) => {
      objects.set(key(publicId, type, true), {
        bytes: Buffer.alloc(32, 7),
        type,
        restricted: true,
      });
      metadata.set(publicId, {
        public_id: publicId,
        resource_type: type,
        type: 'authenticated',
        bytes: 32,
        format: type === 'image' ? 'png' : 'mp4',
        width: 32,
        height: 32,
        ...(type === 'video' ? { duration: 1 } : {}),
        ...overrides,
      });
    },
    provider: {
      prepareManaged: (
        publicId: string,
        type: 'image' | 'video',
        timestamp: number,
      ) => {
        calls.push({ operation: 'sign', publicId });
        return {
          uploadUrl: `https://api.cloudinary.com/v1_1/fixture/${type}/upload`,
          fields: {
            public_id: publicId,
            type: 'authenticated',
            overwrite: 'false',
            timestamp: String(timestamp),
            signature: 'fixture-signature',
            api_key: 'fixture-key',
          },
        };
      },
      inspectManaged: (publicId: string) => {
        calls.push({ operation: 'inspect', publicId });
        const result = metadata.get(publicId);
        if (!result) throw new BadGatewayException('Fixture missing');
        return Promise.resolve(result);
      },
      profileDeliveryUrl: (publicId: string, format: string) =>
        `https://fixture.invalid/image/authenticated/s--fixture--/${encodeURIComponent(publicId)}.${format}`,
      destroyDirect: async (publicId: string) => {
        for (const type of ['image', 'video'] as const)
          await destroyManaged(publicId, type, true);
        metadata.delete(publicId);
      },
      uploadManaged,
      readManaged,
      destroyManaged,
      uploadImage: (bytes: Buffer, id: string) =>
        uploadManaged(bytes, id, 'image', 'png', false),
      uploadVideo: (bytes: Buffer, id: string) =>
        uploadManaged(bytes, id, 'video', 'mp4', false),
      destroyImage: (id: string) => destroyManaged(id, 'image', false),
      destroyVideo: (id: string) => destroyManaged(id, 'video', false),
    },
  };
}
