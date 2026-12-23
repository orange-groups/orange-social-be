import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Server, Socket } from 'socket.io';
import { WriteRateException } from '../../common/guards/write-rate.guard';
import { AuthSessionService } from '../auth/auth-session.service';
import { ChatService } from './chat.service';
import { PresenceDto, SendMessageDto, TypingDto } from './chat.dto';

type SocketData = {
  userId?: string;
  expiresAt?: number;
  lastTypingAt?: number;
};
type ChatSocket = Socket<
  Record<string, never>,
  Record<string, (...args: unknown[]) => void>,
  Record<string, never>,
  SocketData
>;
type ChatServer = Server<
  Record<string, never>,
  Record<string, (...args: unknown[]) => void>,
  Record<string, never>,
  SocketData
>;
@WebSocketGateway({
  namespace: '/chat',
  path: '/socket.io',
  transports: ['websocket'],
})
export class ChatGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer() private server?: ChatServer;
  private readonly origin: string;
  private readonly online = new Map<string, Set<string>>();
  constructor(
    private readonly auth: AuthSessionService,
    private readonly chat: ChatService,
    config: ConfigService,
  ) {
    this.origin = new URL(
      config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173',
    ).origin;
  }
  afterInit(server: ChatServer) {
    server.use((socket, next) => {
      void this.authenticate(socket).then(
        () => next(),
        () => next(new Error('UNAUTHORIZED')),
      );
    });
  }
  private room(id: string) {
    return `chat:user:${id}`;
  }
  private async authenticate(socket: ChatSocket) {
    const token: unknown = socket.handshake.auth.token;
    if (
      (socket.handshake.headers.origin &&
        socket.handshake.headers.origin !== this.origin) ||
      typeof token !== 'string' ||
      !token ||
      token.length > 4096
    )
      throw new Error('UNAUTHORIZED');
    const user = await this.auth.verifyAccessToken(token);
    socket.data.userId = user.sub;
    if ('exp' in user && typeof user.exp === 'number')
      socket.data.expiresAt = user.exp * 1000;
    return user.sub;
  }
  handleConnection(socket: ChatSocket) {
    const id = socket.data.userId;
    if (!id) {
      socket.disconnect(true);
      return;
    }
    void socket.join(this.room(id));
    const sockets = this.online.get(id) ?? new Set<string>();
    sockets.add(socket.id);
    this.online.set(id, sockets);
    const timer = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, (socket.data.expiresAt ?? Date.now()) - Date.now()),
    );
    timer.unref();
    socket.once('disconnect', () => {
      clearTimeout(timer);
      sockets.delete(socket.id);
      if (!sockets.size) this.online.delete(id);
    });
  }
  private async identity(socket: ChatSocket) {
    try {
      return await this.authenticate(socket);
    } catch {
      socket.disconnect(true);
      throw new WsException('UNAUTHORIZED');
    }
  }
  private async dto<T extends object>(
    ctor: new () => T,
    value: unknown,
  ): Promise<T> {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new WsException('INVALID_PAYLOAD');
    const dto = plainToInstance(ctor, value);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) throw new WsException('INVALID_PAYLOAD');
    return dto;
  }
  changed(ids: string[]) {
    for (const id of new Set(ids))
      this.server?.to(this.room(id)).emit('chat:changed');
  }
  @SubscribeMessage('chat:send')
  async send(
    @ConnectedSocket() socket: ChatSocket,
    @MessageBody() input: unknown,
  ) {
    const userId = await this.identity(socket);
    const dto = await this.dto(SendMessageDto, input);
    const message = await this.chat
      .send(userId, dto)
      .catch((error: unknown) => {
        if (error instanceof ForbiddenException)
          throw new WsException('FORBIDDEN');
        if (error instanceof WriteRateException) {
          throw new WsException({
            code: 'TOO_MANY_REQUESTS',
            retryAfter: error.retryAfter,
          });
        }
        throw error;
      });
    this.changed([userId, dto.receiverId.toLowerCase()]);
    return message;
  }
  @SubscribeMessage('chat:typing')
  async typing(
    @ConnectedSocket() socket: ChatSocket,
    @MessageBody() input: unknown,
  ) {
    const userId = await this.identity(socket);
    const dto = await this.dto(TypingDto, input);
    const peer = dto.receiverId.toLowerCase();
    if (!(await this.chat.canSend(userId, peer)))
      throw new WsException('FORBIDDEN');
    if (Date.now() - (socket.data.lastTypingAt ?? 0) < 250)
      return { sent: false };
    socket.data.lastTypingAt = Date.now();
    this.server?.to(this.room(peer)).emit('chat:typing', {
      userId,
      isTyping: dto.isTyping,
      expiresAt: new Date(Date.now() + 5000).toISOString(),
    });
    return { sent: true };
  }
  @SubscribeMessage('chat:presence')
  async presence(
    @ConnectedSocket() socket: ChatSocket,
    @MessageBody() input: unknown,
  ) {
    const userId = await this.identity(socket);
    const dto = await this.dto(PresenceDto, input);
    const peer = dto.userId.toLowerCase();
    if (!(await this.chat.canSend(userId, peer)))
      throw new WsException('FORBIDDEN');
    return { userId: peer, online: !!this.online.get(peer)?.size };
  }
}
