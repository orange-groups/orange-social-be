# Guide triển khai Chat

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Lưu lịch sử và gửi tin giữa các thành viên được phép. Dự kiến dùng JWT,
PostgreSQL và Socket.IO. Hiện chỉ có gateway Hello world, chưa có REST contract
hoặc schema conversations/members/messages. **Các JSON bên dưới là đề xuất cần
duyệt; không phải tên route/event hay contract đang chạy.**

## 2. Trình tự theo từng API/luồng dự kiến

Trước khi code cần chốt chat một-một/group, quyền sau unfriend/block, schema,
retention/read-delivery và hosting hỗ trợ Socket.IO dài hạn. Migration chỉ chạy
remote khi được phép riêng. Không tự dùng Redis recovery làm chat pub/sub.

### API 1 — Danh sách cuộc trò chuyện (chờ chốt route/method)

**Input query đề xuất:** Bearer token và pagination:

```json
{ "limit": 10, "cursor": null }
```

**Output đề xuất — HTTP `200 OK`, ví dụ danh sách rỗng:**

```json
{ "success": true, "data": { "items": [], "nextCursor": null, "hasMore": false } }
```

- [ ] Controller/service
  - [ ] Chốt item DTO/order/cursor, validate query; chỉ list conversation có membership hợp lệ.
  - [ ] Query bounded, allowlist user/message preview sau khi duyệt phạm vi dữ liệu riêng.
- [ ] FE và kiểm thử
  - [ ] Test user không thấy conversation người khác, paging ổn định và membership bị thu hồi.

### API 2 — Lịch sử tin nhắn (chờ chốt route/method)

**Input đề xuất:** conversationId trên path và query:

```json
{ "limit": 20, "cursor": null }
```

**Output đề xuất — HTTP `200 OK`, ví dụ danh sách rỗng:**

```json
{ "success": true, "data": { "items": [], "nextCursor": null, "hasMore": false } }
```

- [ ] Controller/service
  - [ ] Validate UUID/query và membership ở mỗi lần đọc, không dựa vào việc đã join socket room.
  - [ ] Chốt message DTO/order/tie-breaker, keyset bounded để không tải hết lịch sử.
- [ ] FE và kiểm thử
  - [ ] Resync khi reconnect, dedupe theo message ID; test timestamp trùng và membership bị thu hồi.

### Luồng 3 — Kết nối socket/join conversation (event và credential chờ chốt)

**Input join đề xuất sau handshake đã xác thực:**

```json
{ "conversationId": "<conversation-uuid>" }
```

**Output ack đề xuất, không phải HTTP response:**

```json
{ "ok": true, "conversationId": "<conversation-uuid>" }
```

- [ ] Gateway/service
  - [ ] Chốt namespace/events/ack/error/credential; thay gateway any/Hello world bằng contract đã duyệt.
  - [ ] Verify token handshake, xử lý expiry/revocation/reconnect; kiểm tra membership khi join.
  - [ ] Server dựng room từ conversation hợp lệ, không join room tùy ý client gửi.
- [ ] Kiểm thử
  - [ ] Test token sai/hết hạn, room giả, nonmember và race thu hồi membership/subscription.

### Luồng 4 — Gửi/nhận tin (event chờ chốt)

**Input đề xuất:**

```json
{ "conversationId": "<conversation-uuid>", "clientMessageId": "<client-message-uuid>", "content": "Xin chào!" }
```

**Output ack đề xuất, không dùng HTTP interceptor:**

```json
{
  "ok": true,
  "message": { "id": "<message-uuid>", "conversationId": "<conversation-uuid>", "senderId": "<authenticated-user-uuid>", "content": "Xin chào!", "createdAt": "2026-11-11T08:00:00.000Z" }
}
```

- [ ] Gateway/service/database
  - [ ] Validate từng event, sender từ credential; recheck membership lúc send.
  - [ ] Persist message/idempotency atomic; unique key theo sender/conversation/clientMessageId, retry không tạo row mới.
  - [ ] Sender/timestamp/order do server quyết định; broadcast/ack success sau commit và chỉ tới thành viên được phép.
  - [ ] Emit lỗi không rollback message đã lưu; cho phép lấy lại qua history.
- [ ] FE và kiểm thử
  - [ ] Chốt pending/sent/failed, retry/reconnect/resync và ordering trước khi tích hợp.
  - [ ] Test giả sender, duplicate retry, nonmember, timestamp trùng và DB rollback/uniqueness.

### Luồng 5 — Đánh dấu đã đọc (REST hay event chờ chốt)

**Input đề xuất:**

```json
{ "conversationId": "<conversation-uuid>", "lastReadMessageId": "<message-uuid>" }
```

**Output ack đề xuất nếu chọn socket:**

```json
{ "ok": true, "conversationId": "<conversation-uuid>", "lastReadMessageId": "<message-uuid>" }
```

- [ ] Service/database
  - [ ] Kiểm tra membership và message thuộc conversation; last-read chỉ tiến, không lùi khi request cũ đến muộn.
- [ ] FE và kiểm thử
  - [ ] Test nonmember/message khác conversation và concurrent last-read.
  - [ ] Cleanup listener/connection khi disconnect/logout, không đăng ký trùng.

## 3. Nghiệm thu

- [ ] Chốt schema/contract/ack/errors và cập nhật DTO/docs trước khi viết runtime; chưa có API tạo conversation, cần chốt riêng nếu thuộc scope.
- [ ] Test DB persistence/ordering/rollback, Socket.IO e2e sau duyệt dependency; không log private messages/JWT.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module), không coi gateway compile là chat đã bảo mật.
