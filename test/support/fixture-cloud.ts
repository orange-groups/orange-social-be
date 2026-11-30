import { BadGatewayException } from '@nestjs/common';

/** Test provider only: original bytes, no network, no provider credentials. */
export function createFixtureCloud() {
  const objects = new Map<
    string,
    { bytes: Buffer; type: 'image' | 'video'; restricted: boolean }
  >();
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
    provider: {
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
