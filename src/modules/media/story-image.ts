import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { hasImageSignature } from './media.service';

const run = promisify(execFile);

export async function decodeStoryImage(file: Buffer) {
  if (!hasImageSignature(file)) throw new UnsupportedMediaTypeException();
  const dir = await mkdtemp(join(tmpdir(), 'orange-story-'));
  const path = join(dir, 'image');
  try {
    await writeFile(path, file, { mode: 0o600 });
    const { stdout } = await run(
      'magick',
      [
        '-limit',
        'memory',
        '128MiB',
        '-limit',
        'map',
        '128MiB',
        '-limit',
        'disk',
        '0',
        '-limit',
        'thread',
        '1',
        '-limit',
        'time',
        '5',
        '-regard-warnings',
        path,
        '-format',
        '%m %w %h %n',
        '-write',
        'info:',
        '-resize',
        '1x1!',
        'null:',
      ],
      { timeout: 8000, maxBuffer: 4096 },
    );
    const match = /^(JPEG|PNG|WEBP) (\d+) (\d+) 1$/.exec(stdout.trim());
    if (!match || Number(match[2]) * Number(match[3]) > 25_000_000)
      throw new UnsupportedMediaTypeException();
    return match[1] === 'JPEG' ? 'jpg' : match[1].toLowerCase();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new ServiceUnavailableException('Thiếu ImageMagick.');
    throw new UnsupportedMediaTypeException('Ảnh không hợp lệ.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
