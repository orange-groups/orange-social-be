# Guide triển khai Friends

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Quản lý lời mời và quan hệ bạn bè bằng PostgreSQL và JWT. Đã triển khai gửi,
thu hồi, chấp nhận, từ chối, hủy kết bạn và đọc danh sách bạn bè/lời mời.
Gợi ý chưa triển khai.

## 2. Trình tự triển khai theo từng API

Mọi API yêu cầu Bearer token; ID là UUID. Gửi lời mời khóa hai user theo UUID
tăng dần trước khi kiểm tra quan hệ. Gửi, chấp nhận, thu hồi, từ chối và hủy
kết bạn đều dùng cùng khóa cặp trong transaction, rồi đọc lại trạng thái.
Không thay đổi schema hoặc chạy migration trong G1.

### API 1 — POST /friends/requests

**Mục đích:** gửi lời mời cho người khác.

**Input:**

```json
{ "receiverId": "<receiver-uuid>" }
```

**Output — HTTP `201 Created`:**

```json
{
  "success": true,
  "data": {
    "id": "<request-uuid>", "senderId": "<sender-uuid>", "receiverId": "<receiver-uuid>",
    "status": "pending", "createdAt": "2026-11-11T08:00:00.000Z", "updatedAt": "2026-11-11T08:00:00.000Z"
  }
}
```

- Từ chối tự gửi (`400`), người nhận không tồn tại/đã xóa (`404`), đã là bạn
  hoặc có lời mời chờ chiều ngược lại (`409`). Gửi lại cùng chiều khi còn
  `pending` trả chính lời mời hiện có (`201`), không tạo thông báo trùng.
- Người gửi đã bị từ chối phải chờ đủ 24 giờ từ `updatedAt` của lần từ chối
  mới nhất trong cùng chiều; gửi sớm trả `409`. Người đã từ chối vẫn có thể
  chủ động gửi chiều ngược lại. Retry reject không kéo dài cooldown.
  Thu hồi không tạo cooldown.
- Sau reject hết cooldown, cancel hoặc unfriend, lần gửi hợp lệ tạo record
  với UUID mới; không cập nhật terminal record thành pending. Index hiện có
  chỉ unique `(sender_id, receiver_id)` khi pending; khóa cặp bảo vệ chiều
  ngược lại. Giữ lịch sử accepted để ID cũ không khôi phục tình bạn.
- Khóa cặp trong transaction trước khi đọc quan hệ, tạo request `pending`
  và lưu thông báo cho người nhận.
- FE đổi sang **Đã gửi lời mời** sau khi API thành công; đọc lại hồ sơ khi gặp `409`.

### API 2 — GET /friends/requests

**Input — query:**

```json
{ "direction": "incoming", "limit": 10, "cursor": null }
```

Direction bắt buộc incoming/outgoing; query qua URL, bỏ cursor trang đầu, limit tối đa 50.

**Output — HTTP `200 OK`:**

```json
{
  "success": true,
  "data": {
    "items": [{ "id": "<request-uuid>", "user": { "id": "<other-user-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null }, "createdAt": "2026-11-11T08:00:00.000Z" }],
    "nextCursor": null, "hasMore": false
  }
}
```

- Chỉ lấy lời mời `pending` mà user hiện tại là người nhận hoặc gửi theo
  `direction`; loại người dùng đã xóa. `user` trong item là người đối diện.
- Phân trang mới nhất trước theo `createdAt` và request ID. Cursor ràng buộc
  người dùng và chiều. Trang Bạn bè hiển thị riêng mục nhận được và đã gửi.

### API 3 — POST /friends/requests/:requestId/accept

**Input:** requestId UUID trên path, không body.

**Output — HTTP `200 OK`:**

```json
{
  "success": true,
  "data": { "requestId": "<request-uuid>", "status": "accepted", "friend": { "id": "<sender-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null } }
}
```

- Chỉ người nhận được chấp nhận lời mời. Sai người hoặc không tìm thấy
  lời mời trả `404`; lời mời đã thu hồi hoặc không còn hợp lệ trả `409`.
- Backend khóa hai user rồi khóa lời mời, đổi `pending` thành `accepted`,
  lưu hai chiều kết bạn và tạo thông báo cho người gửi trong một transaction.
  Gọi lại khi hai người vẫn là bạn không tạo bản ghi hay thông báo trùng.
- FE hiện **Chấp nhận** trên hồ sơ người gửi và trong mục **Lời mời nhận
  được**. Thành công thì tải lại danh sách bạn bè hoặc hồ sơ.

### API 4 — POST /friends/requests/:requestId/reject

**Input:** requestId UUID trên path, không body.

**Output — HTTP `200 OK`:**

```json
{ "success": true, "data": { "requestId": "<request-uuid>", "status": "rejected" } }
```

- Chỉ receiver được từ chối; sender/người thứ ba hoặc ID không tồn tại trả
  `404`. Khóa cặp rồi khóa/recheck request và chuyển pending → rejected.
- Retry cùng ID đã rejected trả `200` và không ghi lại timestamp. Accepted
  hoặc cancelled trả `409`; không ghi đè trạng thái, không tạo notification.
- Lời mời bị từ chối không còn trong danh sách pending; accept ID cũ trả `409`.
  FE cần bỏ item sau success và đọc lại quan hệ khi gặp conflict.

### API 5 — DELETE /friends/requests/:requestId

**Input:** requestId UUID trên path, không body.

**Output — HTTP `200 OK`:**

```json
{ "success": true, "data": { "requestId": "<request-uuid>", "status": "cancelled" } }
```

- Chỉ sender được thu hồi; sai người hoặc không tồn tại trả `404`. Khóa cặp
  trước khi khóa/recheck request; pending chuyển sang cancelled.
- Retry cùng ID đã cancelled trả `200` và không ghi thêm. Accepted/rejected
  trả `409`. Không xóa record, không tạo notification hoặc cooldown.
  FE hiện lại nút **Kết bạn** sau khi thu hồi thành công.

### API 6 — GET /friends

**Input — query:**

```json
{ "limit": 10, "cursor": null }
```

Query qua URL, bỏ cursor trang đầu; limit mặc định 10, tối đa 50.

**Output — HTTP `200 OK`:**

```json
{
  "success": true,
  "data": {
    "items": [{ "id": "<friend-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null, "friendsSince": "2026-11-11T08:10:00.000Z" }],
    "nextCursor": null, "hasMore": false
  }
}
```

- Đọc `friendships` của user trong JWT theo chiều `user_id → friend_id`, cùng
  quy ước với số bạn bè trong hồ sơ. Loại người bạn đã xóa; không trả email.
- Phân trang mới nhất trước theo `friendsSince` và ID người bạn. Trang Bạn bè
  có trạng thái tải, lỗi, rỗng và nút **Xem thêm**.

### API 7 — DELETE /friends/:userId

**Input:** userId của người cần hủy kết bạn trên path, không body.

**Output — HTTP `200 OK`:**

```json
{ "success": true, "data": { "userId": "<friend-uuid>", "relationship": "none" } }
```

- Khóa cặp rồi xóa cả hai chiều trong một transaction, kể cả dữ liệu cũ chỉ
  còn một chiều. Gọi lại khi không có quan hệ trả `200`/none.
- Self trả `400`, user không tồn tại/đã xóa trả `404`. Nếu một vòng đời lời
  mời mới đang pending, trả `409` để FE đọc lại quan hệ; không hủy lời mời đó.
- Giữ lịch sử accepted, không tạo notification. Accept ID accepted cũ sau
  unfriend trả `409` khi không còn friendship, không INSERT lại friendship.
- Friends count/list/relationship dựa trên bảng friendship hiện tại. Quyền
  đọc bài friends dùng predicate friendship hiện có nên mất sau commit.
  FE tải lại danh sách/profile sau thành công.

### Chặn tài khoản — `/blocks`

Áp dụng [0007_user_blocks.sql](../../migrations/0007_user_blocks.sql) sau 0006,
tiếp theo là [0008_block_relationships.sql](../../migrations/0008_block_relationships.sql)
trước khi chạy backend mới. Các truy vấn hồ sơ, bài viết và chat cần bảng
`user_blocks` ngay cả khi chưa có lượt chặn nào. Xem [OpenAPI](../blocks.openapi.yaml).

- `PUT /blocks/:userId` và `DELETE /blocks/:userId` dùng JWT, không cần body.
  Trả `200` với `data: { userId, blocked }` cho chiều từ người gọi đến đích.
  Gọi lại an toàn; `PUT` giới hạn 20 lần/phút trên mỗi tài khoản trong một
  tiến trình. Tự chặn hoặc ID sai trả `400`, tài khoản không khả dụng trả `404`.
- `GET /blocks?limit=10&cursor=…` chỉ liệt kê người do tài khoản hiện tại chặn,
  mới nhất trước, tối đa 50 người/trang. Mỗi dòng gồm `id`, `username`,
  `fullName`, `avatarUrl` để nhận diện người cần bỏ chặn.
- Chặn khóa cặp người dùng theo UUID, tạo lượt chặn, xóa tình bạn và theo dõi
  hai chiều, chuyển lời mời `pending` sang `cancelled` trong cùng transaction.
  Lưu trạng thái trước khi chặn trong `prior_relationships`. Khi không còn
  bên nào chặn, khôi phục tình bạn, từng chiều theo dõi và đúng các lời mời
  đang chờ trước đó. Lượt chặn trước 0008 không có dữ liệu để khôi phục.
- Khi còn ít nhất một lượt chặn, hai bên không tìm thấy hồ sơ, bài viết và
  bình luận của nhau qua API thành viên. Cả hai không thể gửi lời mời, theo
  dõi, tương tác với bài của nhau, nhắn tin, gửi trạng thái đang gõ hay xem
  trạng thái trực tuyến của nhau. Truy cập trực tiếp bằng ID cũ cũng bị kiểm tra.
- Lịch sử chat, thông báo, bình luận và cảm xúc cũ được lưu. Chat và thông báo
  từ người kia bị ẩn; bài đã lưu có thể hiện là không khả dụng. Tổng bình luận
  và cảm xúc của bài vẫn tính toàn bộ tương tác. Sau khi cả hai bỏ chặn, có
  thể đọc lại lịch sử chat và gửi tin nếu đã là bạn bè.
- Sau commit có thay đổi, Socket.IO tại `/notifications/socket.io` gửi
  `relationships:changed` không kèm dữ liệu tới hai tài khoản để tải lại quyền.
  Thao tác chặn không tạo thông báo cho người kia.
- Các API khách `/public/*` và `/media/public/*` vẫn phục vụ nội dung công khai.
  Để giới hạn người xem bài, sử dụng quyền riêng tư bạn bè hoặc chỉ mình tôi.

## 3. Hàm nội bộ và nghiệm thu

- Đã implement `getRelationship`/`getRelationships`/`areFriends`/`countFriends` cho Profile/Users; batch để tránh N+1. `areFriends` nhận transaction tùy chọn, đọc quan hệ hiện tại ở cả hai chiều; self trả false.
- [ ] Trả đúng self/none/outgoing_request/incoming_request/friends và requestId nullable.
- [ ] Chạy DB integration lock order/unique pair/hai hàng đối xứng/rollback; mock không chứng minh concurrency.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module), ghi kết quả và giới hạn còn lại.

### G1 backend handoff — worker 1

- Build `npm run build`: PASS; unit `npm test -- --runInBand`: PASS,
  13 suites / 70 tests. Targeted ESLint cho hai file TS thay đổi: PASS.
  `git diff --check`: PASS.
- E2E hiện có `npm run test:e2e -- --runInBand`: 11 suites pass, 2 fail;
  117 tests pass, 8 fail. Sáu case friend-requests dùng mock repository cũ
  (thiếu query mới/expect duplicate send trả 409/cancel helper cũ); hai case
  api-skeleton còn expect reject/unfriend trả 501. Worker 3 sở hữu cập nhật
  tests; đây là khoảng trống thích nghi với thay đổi G1, không ghi là pass.
- Không chạy DB integration/remote DB, migration, seed hoặc provider ngoài.
  Repo chỉ có schema TypeScript, không có SQL migration/DDL để xác minh DB
  triển khai thực tế. Cần DB cô lập để nghiệm thu khóa/rollback thực tế.
- Không đổi route, DTO, envelope hoặc thêm dependency. Commit đầu tiên:
  `e86acdf46715611e881ef4b61ff6116883772f42`; commit tiếp theo chứa cooldown,
  retry gửi và tài liệu này (xem lịch sử Git của nhánh worker 1).
