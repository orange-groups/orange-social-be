import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DrizzleService } from '../../database/drizzle.service';
import { notBlocked } from '../../database/not-blocked';
import { friendships, users } from '../../database/schema';
import type { DatabaseTransaction } from '../../database/types/transaction';
import type { CursorPaginationDto } from '../../common/dto/cursor-pagination.dto';
import type { UserSummary } from '../../common/types/user-summary';
import { checkWriteRate } from '../../common/utils/write-rate';
import type { SendMessageDto, ChatMessagesQueryDto } from './chat.dto';
type Conversation = {
  id: string;
  user_low: string;
  user_high: string;
  next_sequence: number;
  low_read_sequence: number;
  high_read_sequence: number;
  updated_at: string;
};
export type ChatMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  sequence: number;
  createdAt: string;
};
type ConversationSummary = {
  id: string;
  peer: UserSummary | null;
  latestMessage:
    (Omit<ChatMessage, 'createdAt'> & { createdAt: string }) | null;
  unreadCount: number;
  lastReadMessageId: string | null;
  peerLastReadMessageId: string | null;
  canSend: boolean;
  updatedAt: string;
};
const messageColumns = sql`id,conversation_id as "conversationId",sender_id as "senderId",content,sequence,created_at as "createdAt"`;
@Injectable()
export class ChatService {
  constructor(private readonly drizzle: DrizzleService) {}
  private async pair(tx: DatabaseTransaction, a: string, b: string) {
    if (a === b) throw new BadRequestException('Không thể nhắn chính mình.');
    const pair = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, [a, b]), isNull(users.deletedAt)))
      .orderBy(asc(users.id))
      .for('no key update');
    if (pair.length !== 2)
      throw new NotFoundException('Tài khoản không khả dụng.');
    const allowed = await tx.execute(sql`select 1 where ${notBlocked(a, b)}`);
    if (!allowed.length) throw new ForbiddenException('Không thể gửi tin.');
  }
  async canSend(
    a: string,
    b: string,
    tx: DatabaseTransaction | typeof this.drizzle.db = this.drizzle.db,
  ) {
    if (a === b) return false;
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(
        friendships,
        and(eq(friendships.friendId, users.id), eq(friendships.userId, a)),
      )
      .where(and(eq(users.id, b), isNull(users.deletedAt), notBlocked(a, b)));
    return rows.length > 0;
  }
  private async member(
    userId: string,
    id: string,
    tx: DatabaseTransaction | typeof this.drizzle.db = this.drizzle.db,
    lock = false,
  ) {
    const rows = await tx.execute<Conversation>(
      sql`select * from chat_conversations where id=${id}::uuid and (user_low=${userId}::uuid or user_high=${userId}::uuid)
        and ${notBlocked(sql`user_low`, sql`user_high`)} ${lock ? sql`for update` : sql``}`,
    );
    if (!rows[0]) throw new NotFoundException('Không tìm thấy hội thoại.');
    return rows[0];
  }
  async send(userId: string, dto: SendMessageDto) {
    const receiver = dto.receiverId.toLowerCase();
    return this.drizzle.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${dto.requestId.toLowerCase()},7153))`,
      );
      await this.pair(tx, userId, receiver);
      const [old] = await tx.execute<ChatMessage & { peerId: string }>(
        sql`select m.id,m.conversation_id as "conversationId",m.sender_id as "senderId",m.content,m.sequence,m.created_at as "createdAt",case when c.user_low=m.sender_id then c.user_high else c.user_low end as "peerId" from chat_messages m join chat_conversations c on c.id=m.conversation_id where m.id=${dto.requestId}::uuid`,
      );
      if (old) {
        if (
          old.senderId !== userId ||
          old.peerId !== receiver ||
          old.content !== dto.content
        )
          throw new ConflictException('Mã gửi đã được dùng.');
        return {
          id: old.id,
          conversationId: old.conversationId,
          senderId: old.senderId,
          content: old.content,
          sequence: old.sequence,
          createdAt: new Date(old.createdAt).toISOString(),
        };
      }
      if (!(await this.canSend(userId, receiver, tx)))
        throw new ForbiddenException('Chỉ có thể nhắn cho bạn bè.');
      await checkWriteRate(tx, 'message', userId, dto.content);
      const [low, high] = [userId, receiver].sort();
      await tx.execute(
        sql`insert into chat_conversations(user_low,user_high) values(${low}::uuid,${high}::uuid) on conflict(user_low,user_high) do nothing`,
      );
      const [conv] = await tx.execute<Conversation>(
        sql`select * from chat_conversations where user_low=${low}::uuid and user_high=${high}::uuid for update`,
      );
      const sequence = conv.next_sequence + 1;
      const [message] = await tx.execute<ChatMessage>(
        sql`insert into chat_messages(id,conversation_id,sender_id,content,sequence) values(${dto.requestId}::uuid,${conv.id}::uuid,${userId}::uuid,${dto.content},${sequence}) returning ${messageColumns}`,
      );
      await tx.execute(
        sql`update chat_conversations set next_sequence=${sequence},updated_at=clock_timestamp() where id=${conv.id}::uuid`,
      );
      return {
        ...message,
        createdAt: new Date(message.createdAt).toISOString(),
      };
    });
  }
  private async summaries(userId: string, ids: string[]) {
    if (!ids.length) return new Map<string, ConversationSummary>();
    const ownRead = sql`case when c.user_low=${userId}::uuid then c.low_read_sequence else c.high_read_sequence end`;
    const peerRead = sql`case when c.user_low=${userId}::uuid then c.high_read_sequence else c.low_read_sequence end`;
    const rows = await this.drizzle.db.execute<ConversationSummary>(sql`
      select c.id,
        case when u.id is null then null else json_build_object('id',u.id,'username',u.username,'fullName',u.full_name,'avatarUrl',u.avatar_url) end as peer,
        latest.message as "latestMessage", unread.total as "unreadCount",
        own_marker.id as "lastReadMessageId",peer_marker.id as "peerLastReadMessageId",
        (u.id is not null and exists(select 1 from friendships f where f.user_id=${userId}::uuid and f.friend_id=u.id)) as "canSend",
        c.updated_at as "updatedAt"
      from chat_conversations c
      left join users u on u.id=case when c.user_low=${userId}::uuid then c.user_high else c.user_low end and u.deleted_at is null
      left join lateral (
        select json_build_object('id',m.id,'conversationId',m.conversation_id,'senderId',m.sender_id,'content',m.content,'sequence',m.sequence,'createdAt',to_char(m.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) as message
        from chat_messages m where m.conversation_id=c.id order by m.sequence desc limit 1
      ) latest on true
      left join lateral (
        select count(*)::int as total from chat_messages m where m.conversation_id=c.id and m.sender_id<>${userId}::uuid and m.sequence>${ownRead}
      ) unread on true
      left join chat_messages own_marker on own_marker.conversation_id=c.id and own_marker.sequence=${ownRead}
      left join chat_messages peer_marker on peer_marker.conversation_id=c.id and peer_marker.sequence=${peerRead}
      where (c.user_low=${userId}::uuid or c.user_high=${userId}::uuid) and ${inArray(sql`c.id`, ids)}
        and ${notBlocked(sql`c.user_low`, sql`c.user_high`)}
    `);
    return new Map(
      rows.map((row) => [
        row.id,
        { ...row, updatedAt: new Date(row.updatedAt).toISOString() },
      ]),
    );
  }
  async open(userId: string, peerId: string) {
    peerId = peerId.toLowerCase();
    if (userId === peerId) throw new BadRequestException();
    const [low, high] = [userId, peerId].sort();
    const [conv] = await this.drizzle.db.execute<Conversation>(
      sql`select * from chat_conversations where user_low=${low}::uuid and user_high=${high}::uuid`,
    );
    const conversation = conv
      ? ((await this.summaries(userId, [conv.id])).get(conv.id) ?? null)
      : null;
    return {
      conversation,
      canSend: conversation
        ? conversation.canSend
        : await this.canSend(userId, peerId),
    };
  }
  async list(userId: string, { limit, cursor }: CursorPaginationDto) {
    if (cursor) await this.member(userId, cursor);
    const rows = await this.drizzle.db.execute<Conversation>(
      sql`select * from chat_conversations where (user_low=${userId}::uuid or user_high=${userId}::uuid)
        and ${notBlocked(sql`user_low`, sql`user_high`)}
        ${cursor ? sql`and (updated_at,id)<(select updated_at,id from chat_conversations where id=${cursor}::uuid)` : sql``} order by updated_at desc,id desc limit ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    const hydrated = await this.summaries(
      userId,
      page.map((c) => c.id),
    );
    return {
      items: page.flatMap((c) => {
        const item = hydrated.get(c.id);
        return item ? [item] : [];
      }),
      hasMore: rows.length > limit,
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
  async messages(
    userId: string,
    id: string,
    { limit, cursor, after }: ChatMessagesQueryDto,
  ) {
    await this.member(userId, id);
    if (cursor && after)
      throw new BadRequestException('Chỉ dùng cursor hoặc after.');
    let anchor: number | undefined;
    if (cursor || after) {
      const [row] = await this.drizzle.db.execute<{ sequence: number }>(
        sql`select sequence from chat_messages where conversation_id=${id}::uuid and id=${cursor ?? after}::uuid`,
      );
      if (!row) throw new BadRequestException('Mốc tin không hợp lệ.');
      anchor = row.sequence;
    }
    const rows = await this.drizzle.db.execute<ChatMessage>(
      sql`select ${messageColumns} from chat_messages where conversation_id=${id}::uuid ${anchor === undefined ? sql`` : after ? sql`and sequence>${anchor}` : sql`and sequence<${anchor}`} order by sequence ${after ? sql`asc` : sql`desc`} limit ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    return {
      items: (after ? page : [...page].reverse()).map((row) => ({
        ...row,
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      hasMore: rows.length > limit,
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
  async read(userId: string, id: string, messageId: string) {
    return this.drizzle.db.transaction(async (tx) => {
      const conv = await this.member(userId, id, tx, true);
      const [message] = await tx.execute<{ sequence: number }>(
        sql`select sequence from chat_messages where conversation_id=${id}::uuid and id=${messageId}::uuid`,
      );
      if (!message) throw new BadRequestException('Tin không thuộc hội thoại.');
      const column =
        conv.user_low === userId
          ? sql`low_read_sequence`
          : sql`high_read_sequence`;
      const [updated] = await tx.execute<{ sequence: number }>(
        sql`update chat_conversations set ${column}=greatest(${column},${message.sequence}) where id=${id}::uuid returning ${column} as sequence`,
      );
      const [marker] = await tx.execute<{ id: string }>(
        sql`select id from chat_messages where conversation_id=${id}::uuid and sequence=${updated.sequence}`,
      );
      return { conversationId: id, lastReadMessageId: marker.id };
    });
  }
  async participants(userId: string, id: string) {
    const conv = await this.member(userId, id);
    return [conv.user_low, conv.user_high];
  }
}
