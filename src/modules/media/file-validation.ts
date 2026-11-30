import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
const run = promisify(execFile);
export async function decodeMedia(
  file: Buffer,
  imageOnly = false,
): Promise<{ type: 'image' | 'video'; format: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'orange-decode-'));
  const path = join(dir, 'input');
  try {
    await writeFile(path, file, { mode: 0o600 });
    const image =
      file.subarray(0, 3).toString('hex') === 'ffd8ff' ||
      file.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
      (file.toString('ascii', 0, 4) === 'RIFF' &&
        file.toString('ascii', 8, 12) === 'WEBP');
    if (image) {
      const { stdout: info } = await run(
        'identify',
        [
          '-limit',
          'memory',
          '64MiB',
          '-limit',
          'map',
          '128MiB',
          '-limit',
          'disk',
          '0',
          '-limit',
          'time',
          '5',
          '-ping',
          '-format',
          '%m %w %h %n',
          path,
        ],
        { timeout: 8000, maxBuffer: 4096 },
      );
      const [format, width, height, frames] = info.trim().split(' ');
      if (
        !['JPEG', 'PNG', 'WEBP'].includes(format) ||
        Number(width) * Number(height) > 25_000_000 ||
        Number(frames) !== 1
      )
        throw new UnsupportedMediaTypeException(
          'Ảnh không hợp lệ hoặc vượt 25 megapixel.',
        );
      await run(
        'magick',
        [
          '-limit',
          'thread',
          '1',
          '-limit',
          'memory',
          '64MiB',
          '-limit',
          'map',
          '128MiB',
          '-limit',
          'disk',
          '0',
          '-limit',
          'time',
          '5',
          path,
          '-resize',
          '1x1!',
          'null:',
        ],
        { timeout: 8000, maxBuffer: 4096 },
      );
      return {
        type: 'image',
        format: format === 'JPEG' ? 'jpg' : format.toLowerCase(),
      };
    }
    if (imageOnly)
      throw new UnsupportedMediaTypeException('Chỉ nhận JPEG, PNG, WebP.');
    const { stdout } = await run(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=format_name,duration:stream=codec_type,width,height',
        '-of',
        'json',
        path,
      ],
      { timeout: 8000, maxBuffer: 16384 },
    );
    const info = JSON.parse(stdout) as {
      format?: { format_name?: string; duration?: string };
      streams?: { codec_type?: string; width?: number; height?: number }[];
    };
    const video = info.streams?.find((s) => s.codec_type === 'video');
    const format = info.format?.format_name ?? '';
    if (
      !video ||
      !(video.width && video.height) ||
      video.width * video.height > 16_777_216 ||
      !Number.isFinite(Number(info.format?.duration)) ||
      Number(info.format?.duration) > 600 ||
      !/(mp4|webm)/.test(format)
    )
      throw new UnsupportedMediaTypeException(
        'Video không hợp lệ (tối đa 10 phút).',
      );
    await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-xerror',
        '-max_alloc',
        '67108864',
        '-threads',
        '1',
        '-i',
        path,
        '-threads',
        '1',
        '-f',
        'null',
        '-',
      ],
      { timeout: 10000, maxBuffer: 8192 },
    );
    return { type: 'video', format: format.includes('webm') ? 'webm' : 'mp4' };
  } catch (error: unknown) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    )
      throw new ServiceUnavailableException(
        'Máy chủ thiếu công cụ kiểm tra media.',
      );
    if (
      error instanceof ServiceUnavailableException ||
      error instanceof UnsupportedMediaTypeException
    )
      throw error;
    throw new UnsupportedMediaTypeException('Không giải mã được tệp media.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
