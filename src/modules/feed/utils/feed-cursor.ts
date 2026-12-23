import { BadRequestException } from '@nestjs/common';
import { isISO8601, isUUID } from 'class-validator';
import type { FeedCursor } from '../types/feed.types';

const CURSOR_TIME =
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;

export function encodeFeedCursor(payload: FeedCursor): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodeFeedCursor(
  cursor: string,
  viewerId: string,
  mode: FeedCursor['mode'] = 'friends_latest',
): FeedCursor {
  const invalid = () => new BadRequestException('Trang bảng tin không hợp lệ.');
  if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();

  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }

  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('kind' in value) ||
    value.kind !== 'feed' ||
    !('mode' in value) ||
    value.mode !== mode ||
    !('viewerId' in value) ||
    value.viewerId !== viewerId ||
    !('after' in value) ||
    !value.after ||
    typeof value.after !== 'object'
  ) {
    throw invalid();
  }

  const after = value.after;
  if (
    !('id' in after) ||
    typeof after.id !== 'string' ||
    !isUUID(after.id) ||
    !('createdAt' in after) ||
    typeof after.createdAt !== 'string' ||
    !CURSOR_TIME.test(after.createdAt) ||
    after.createdAt.startsWith('0000-') ||
    !isISO8601(after.createdAt, { strict: true })
  ) {
    throw invalid();
  }
  return {
    version: 1,
    kind: 'feed',
    mode,
    viewerId,
    after: { id: after.id, createdAt: after.createdAt },
  };
}
