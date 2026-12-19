/* eslint @typescript-eslint/no-unused-vars: ["error", { "argsIgnorePattern": "^_" }] -- Skeleton signatures intentionally retain unused parameters. */
import {
  BadGatewayException,
  Injectable,
  NotImplementedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import type { UploadAvatarResponseDto } from './dto/upload-avatar-response.dto';
import type {
  SignedImageUploadParams,
  VerifiedImage,
} from './types/media.types';

/**
 * Cloudinary SDK adapter. Direct upload signing, lookup and deletion are
 * still skeletons.
 *
 * Implementation handoff:
 * - Reuse the lazy SDK configuration below for future provider methods.
 * - Read CLOUDINARY_AVATAR_UPLOAD_PRESET for the signed avatar upload policy;
 *   it is an upload parameter, NOT a cloudinary.config() option.
 * - Sign only server-selected params via utils.api_sign_request(params, secret).
 * - getImage: query api.resource(publicId, { resource_type: 'image', type: 'upload' });
 *   narrow/map provider metadata to VerifiedImage; do not trust client URLs.
 * - destroyImage: use uploader.destroy with the expected resource type; handle
 *   missing assets idempotently. Ownership/attachment checks belong to MediaService.
 * - Never expose/log api_secret, signatures or credentials; do not call the SDK
 *   from FE with backend secrets. Mock SDK calls in unit tests.
 *
 * See ./README.md for environment precedence, preset setup and integration gates.
 */
@Injectable()
export class CloudinaryService {
  private isConfigured = false;

  constructor(private readonly config: ConfigService) {}

  private configureUpload(): void {
    if (this.isConfigured) return;

    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME')?.trim();
    const apiKey = this.config.get<string>('CLOUDINARY_API_KEY')?.trim();
    const apiSecret = this.config.get<string>('CLOUDINARY_API_SECRET')?.trim();
    if (!cloudName || !apiKey || !apiSecret) {
      throw new ServiceUnavailableException(
        'Dịch vụ tải ảnh chưa được cấu hình.',
      );
    }

    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
      timeout: 15000,
    });
    this.isConfigured = true;
  }

  uploadImage(
    image: Buffer,
    publicId: string,
  ): Promise<UploadAvatarResponseDto> {
    return this.upload(image, publicId, 'image', [
      'jpg',
      'jpeg',
      'png',
      'webp',
    ]);
  }

  uploadVideo(video: Buffer, publicId: string) {
    return this.upload(video, publicId, 'video', ['mp4', 'webm']);
  }

  private upload(
    file: Buffer,
    publicId: string,
    resourceType: 'image' | 'video',
    allowedFormats: string[],
  ): Promise<UploadAvatarResponseDto> {
    this.configureUpload();

    return new Promise((resolve, reject) => {
      const fail = () => reject(new BadGatewayException());

      try {
        const stream = cloudinary.uploader.upload_stream(
          {
            resource_type: resourceType,
            public_id: publicId,
            allowed_formats: allowedFormats,
            overwrite: false,
            timeout: 15_000,
          },
          (error, result) => {
            const secureUrl = result?.secure_url;
            if (
              error ||
              result?.public_id !== publicId ||
              typeof secureUrl !== 'string' ||
              !secureUrl.startsWith('https://') ||
              !URL.canParse(secureUrl)
            ) {
              fail();
              return;
            }
            resolve({ publicId, secureUrl });
          },
        );
        stream.once('error', fail);
        stream.end(file);
      } catch {
        fail();
      }
    });
  }

  uploadManaged(
    file: Buffer,
    publicId: string,
    type: 'image' | 'video',
    format: string,
    restricted = true,
  ) {
    this.configureUpload();
    return new Promise<{ publicId: string; secureUrl: string }>(
      (resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            resource_type: type,
            type: restricted ? 'authenticated' : 'upload',
            public_id: publicId,
            allowed_formats: [format],
            overwrite: false,
            timeout: 15000,
          },
          (error, result) => {
            if (
              error ||
              !result ||
              result.public_id !== publicId ||
              result.resource_type !== type ||
              result.type !== (restricted ? 'authenticated' : 'upload') ||
              result.bytes !== file.length ||
              !result.secure_url
            )
              return reject(
                new BadGatewayException('Không xác minh được upload.'),
              );
            resolve({ publicId, secureUrl: result.secure_url });
          },
        );
        stream.once('error', () => reject(new BadGatewayException()));
        stream.end(file);
      },
    );
  }
  prepareManaged(publicId: string, type: 'image' | 'video', timestamp: number) {
    this.configureUpload();
    const fields: Record<string, string> = {
      public_id: publicId,
      timestamp: String(timestamp),
      type: 'authenticated',
      overwrite: 'false',
      allowed_formats: type === 'image' ? 'jpg,jpeg,png,webp' : 'mp4,webm',
    };
    const signature = cloudinary.utils.api_sign_request(
      fields,
      this.config.getOrThrow<string>('CLOUDINARY_API_SECRET').trim(),
    );
    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.config.getOrThrow<string>('CLOUDINARY_CLOUD_NAME').trim())}/${type}/upload`,
      fields: {
        ...fields,
        api_key: this.config.getOrThrow<string>('CLOUDINARY_API_KEY').trim(),
        signature,
      },
    };
  }

  async inspectManaged(publicId: string, type: 'image' | 'video') {
    this.configureUpload();
    // The resource endpoint is server-selected: resource_type is not signed.
    const result: unknown = await cloudinary.api
      .resource(publicId, {
        resource_type: type,
        type: 'authenticated',
        timeout: 15000,
      })
      .catch(() => {
        throw new BadGatewayException(
          'Không xác minh được media. Hãy thử lại.',
        );
      });
    if (!result || typeof result !== 'object') throw new BadGatewayException();
    return result as Record<string, unknown>;
  }

  profileDeliveryUrl(publicId: string, format: string) {
    this.configureUpload();
    return cloudinary.url(publicId, {
      resource_type: 'image',
      type: 'authenticated',
      sign_url: true,
      secure: true,
      format,
    });
  }

  async destroyDirect(publicId: string) {
    // A signature can be replayed against another resource_type endpoint.
    for (const resourceType of ['image', 'video', 'raw'] as const) {
      this.configureUpload();
      const result: unknown = await cloudinary.uploader
        .destroy(publicId, {
          resource_type: resourceType,
          type: 'authenticated',
          invalidate: true,
        })
        .catch(() => {
          throw new BadGatewayException();
        });
      if (
        !result ||
        typeof result !== 'object' ||
        !('result' in result) ||
        (result.result !== 'ok' && result.result !== 'not found')
      )
        throw new BadGatewayException();
    }
  }

  async readManaged(
    publicId: string,
    type: 'image' | 'video',
    format: string,
    preview = false,
  ) {
    this.configureUpload();
    const url = cloudinary.url(publicId, {
      resource_type: type,
      type: 'authenticated',
      sign_url: true,
      secure: true,
      format,
      ...(preview ? { width: 280, height: 420, crop: 'fill' } : {}),
    });
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
      cache: 'no-store',
    }).catch(() => {
      throw new BadGatewayException();
    });
    if (!response.ok) throw new BadGatewayException('Không tải được media.');
    const length = Number(response.headers.get('content-length'));
    if (length > 20 * 1024 * 1024) throw new BadGatewayException();
    if (!response.body) throw new BadGatewayException();
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > 20 * 1024 * 1024) throw new BadGatewayException();
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel();
    }
    return Buffer.concat(chunks);
  }
  async destroyManaged(
    publicId: string,
    type: 'image' | 'video',
    restricted = true,
  ) {
    this.configureUpload();
    const result = (await cloudinary.uploader
      .destroy(publicId, {
        resource_type: type,
        type: restricted ? 'authenticated' : 'upload',
        invalidate: true,
      })
      .catch(() => {
        throw new BadGatewayException();
      })) as { result?: string };
    if (result.result !== 'ok' && result.result !== 'not found')
      throw new BadGatewayException();
  }

  signImageUpload(_params: SignedImageUploadParams): string {
    throw new NotImplementedException('Cloudinary signing is not implemented.');
  }

  getImage(_publicId: string): Promise<VerifiedImage> {
    throw new NotImplementedException(
      'Cloudinary metadata lookup is not implemented.',
    );
  }

  destroyImage(_publicId: string): Promise<void> {
    throw new NotImplementedException(
      'Cloudinary deletion is not implemented.',
    );
  }
}
