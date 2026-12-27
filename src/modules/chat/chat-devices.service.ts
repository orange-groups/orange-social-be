import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPublicKey, verify } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { DrizzleService } from '../../database/drizzle.service';
import type { DatabaseTransaction } from '../../database/types/transaction';
import type { AccessTokenPayload } from '../auth/auth-session.service';

export class DeviceChallengeDto {
  @ApiProperty() @Matches(/^[A-Za-z0-9_-]{43}$/) publicKey!: string;
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @Matches(/^[\p{L}\p{N} ._()-]+$/u)
  label!: string;
}
export class DeviceDecisionDto {
  @ApiProperty()
  @IsIn(['prove', 'approve', 'reject', 'cancel', 'revoke'])
  action!: 'prove' | 'approve' | 'reject' | 'cancel' | 'revoke';
  @ApiProperty() @Matches(/^[A-Za-z0-9_-]{86}$/) signature!: string;
}
type Device = { id: string; publicKey: string; label: string };
type Pending = Device & {
  expiresAt: string;
  sessionId: string;
  proven: boolean;
};
const fields = sql`r.id, r.public_key as "publicKey", r.label, r.session_id as "sessionId",
  to_char(r.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "expiresAt", r.proven`;

function check(key: string, signature: string, data: string[]) {
  const publicKey = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: key },
    format: 'jwk',
  });
  if (
    !verify(
      null,
      Buffer.from(JSON.stringify(data)),
      publicKey,
      Buffer.from(signature, 'base64url'),
    )
  )
    throw new ForbiddenException();
}

@Injectable()
export class ChatDevicesService {
  constructor(
    private readonly db: DrizzleService,
    private readonly config: ConfigService,
  ) {}

  private run<T>(
    user: AccessTokenPayload,
    fn: (
      tx: DatabaseTransaction,
      sid: string,
      current: string | null,
    ) => Promise<T>,
  ) {
    if (this.config.get<string>('CHAT_DEVICE_PILOT') !== 'true')
      throw new NotFoundException();
    const sid = user.sid;
    if (!sid) throw new ForbiddenException();
    return this.db.db.transaction(async (tx) => {
      const [owner] = await tx.execute(
        sql`select id from users where id=${user.sub} and token_version=${user.tokenVersion} and deleted_at is null for update`,
      );
      if (!owner) throw new ForbiddenException();
      const [session] = await tx.execute<{
        device: string | null;
      }>(sql`select chat_device_id as device from auth_sessions
        where id=${sid} and user_id=${user.sub} and token_version=${user.tokenVersion} and expires_at>clock_timestamp() for update`);
      if (!session) throw new ForbiddenException();
      return fn(tx, sid, session.device);
    });
  }

  list(user: AccessTokenPayload) {
    return this.run(user, async (tx, sid, current) => {
      const devices =
        await tx.execute<Device>(sql`select id, public_key as "publicKey",label from chat_devices
        where user_id=${user.sub} and revoked_at is null order by created_at`);
      const requests =
        await tx.execute<Pending>(sql`select ${fields} from chat_device_requests r join auth_sessions s on s.id=r.session_id
        where s.user_id=${user.sub} and s.token_version=${user.tokenVersion} and s.expires_at>now() and r.expires_at>now()
        and r.proven and (s.id=${sid} or ${!!current}) order by r.expires_at limit 50`);
      return {
        current,
        devices,
        requests: requests.map(({ sessionId, ...r }) => ({
          ...r,
          own: sessionId === sid,
        })),
      };
    });
  }

  challenge(user: AccessTokenPayload, dto: DeviceChallengeDto) {
    if (
      Buffer.from(dto.publicKey, 'base64url').toString('base64url') !==
      dto.publicKey
    )
      throw new BadRequestException();
    return this.run(user, async (tx, sid, current) => {
      if (current) throw new ConflictException();
      const [request] =
        await tx.execute<Pending>(sql`insert into chat_device_requests as r(session_id,public_key,label)
        values (${sid},${dto.publicKey},${dto.label}) on conflict(session_id) do update
        set id=gen_random_uuid(), public_key=excluded.public_key,label=excluded.label,expires_at=excluded.expires_at,proven=false
        where not r.proven or r.expires_at<=now() returning ${fields}`);
      if (!request) throw new ConflictException();
      return {
        id: request.id,
        expiresAt: request.expiresAt,
        publicKey: request.publicKey,
        label: request.label,
      };
    });
  }

  decide(
    user: AccessTokenPayload,
    id: string,
    { action, signature }: DeviceDecisionDto,
  ) {
    return this.run(user, async (tx, sid, current) => {
      const devices = await tx.execute<
        Device & { revoked: boolean }
      >(sql`select id, public_key as "publicKey",label,revoked_at is not null as revoked
        from chat_devices where user_id=${user.sub}`);
      const signer = devices.find((d) => d.id === current && !d.revoked);
      if (action === 'revoke') {
        const target = devices.find((d) => d.id === id && !d.revoked);
        if (!signer || !target || signer.id === id)
          throw new ForbiddenException();
        check(signer.publicKey, signature, [
          'orange-device-v1',
          action,
          user.sub,
          id,
          target.publicKey,
          signer.id,
        ]);
        await tx.execute(
          sql`update chat_devices set revoked_at=now() where id=${id}`,
        );
        await tx.execute(
          sql`delete from auth_sessions where chat_device_id=${id} and user_id=${user.sub}`,
        );
        return { status: 'revoked' };
      }
      const [r] =
        await tx.execute<Pending>(sql`select ${fields} from chat_device_requests r join auth_sessions s on s.id=r.session_id
        where r.id=${id} and s.user_id=${user.sub} and s.token_version=${user.tokenVersion} and s.chat_device_id is null
        and s.expires_at>clock_timestamp() and r.expires_at>clock_timestamp() for update of r,s`);
      if (!r) throw new ConflictException();
      const own = action === 'prove' || action === 'cancel';
      if (
        own
          ? r.sessionId !== sid || current
          : !signer ||
            r.sessionId === sid ||
            !r.proven ||
            signer.publicKey === r.publicKey
      )
        throw new ForbiddenException();
      check(signer?.publicKey ?? r.publicKey, signature, [
        'orange-device-v1',
        action,
        user.sub,
        r.id,
        r.publicKey,
        r.label,
        r.expiresAt,
        signer?.id ?? '',
      ]);
      if (action === 'reject' || action === 'cancel') {
        await tx.execute(sql`delete from chat_device_requests where id=${id}`);
        return { status: action };
      }
      const known = devices.find((d) => d.publicKey === r.publicKey);
      if (
        known?.revoked ||
        (action === 'prove' && r.proven) ||
        (known && signer)
      )
        throw new ConflictException();
      if (action === 'prove' && !known && devices.length) {
        await tx.execute(
          sql`update chat_device_requests set proven=true where id=${id}`,
        );
        return { status: 'pending' };
      }
      if (!known) {
        if (devices.length >= 32) throw new ConflictException();
        await tx.execute(sql`insert into chat_devices(id,user_id,public_key,label,approved_by,approval)
          values(${id},${user.sub},${r.publicKey},${r.label},${current},${current ? JSON.stringify({ signature, expiresAt: r.expiresAt }) : null})`);
      }
      await tx.execute(
        sql`update auth_sessions set chat_device_id=${known?.id ?? id} where id=${r.sessionId}`,
      );
      await tx.execute(sql`delete from chat_device_requests where id=${id}`);
      return { status: 'trusted' };
    });
  }
}
