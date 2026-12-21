# Guide triển khai Posts

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Đã triển khai đăng bài cá nhân (chữ, ảnh, video), liệt kê bài của chính mình
và liệt kê bài công khai của một tác giả. Đợt 3 bổ sung chọn đối tượng, sửa và xóa mềm.

## 2. Trình tự triển khai theo từng API

Các API `/posts` yêu cầu Bearer. Privacy giữ `public | friends | only_me`.
Counts là dữ liệu persisted, không tự tăng khi đọc.

### Đọc không cần đăng nhập

- `GET /public/posts?authorId=&limit=&cursor=`: các tham số đều tùy chọn.
  Lọc theo UUID tác giả nếu có; mặc định 10 bài, tối đa 50, mới nhất trước
  (`createdAt DESC, id DESC`). Dùng `nextCursor` (UUID) cho trang tiếp theo.
- `GET /public/posts/:postId`: chỉ trả bài cá nhân `public` còn hoạt động
  của tài khoản chưa xóa. Bài nhóm, đã xóa, bạn bè hoặc riêng tư trả `404`
  và không xuất hiện trong danh sách.
- Cùng DTO bài viết, `currentUserReaction: null`, không có quyền sửa/xóa.
  Dùng URL [media công khai](media.md) trong phản hồi. Các thao tác đăng bài,
  tương tác và xem danh sách bình luận vẫn yêu cầu đăng nhập.

### API 1 — POST /posts

**Mục đích:** đăng bài của người hiện tại. Nhận `privacy` tùy chọn (mặc định
`public`); không nhận `authorId`, `groupId` hay URL media từ client.

**Input:** JSON `{requestId, content?, privacy?, assetIds?}` sau khi
[tải tệp trực tiếp](../DIRECT_UPLOAD_CONTRACT.md). Gửi lại cùng yêu cầu
với cùng UUIDv4 `requestId` để tránh tạo bài trùng. Vẫn hỗ trợ multipart `files`.

- Nội dung được trim, giữ xuống dòng, tối đa 5.000 ký tự. Chấp nhận bài chỉ có
  tệp (trả `content: null`); từ chối nếu không có cả chữ lẫn tệp.
- Tối đa 4 ảnh JPEG/PNG/WebP (5 MiB/ảnh) và 1 video MP4/WebM, tổng tối đa 20 MiB.
- Backend gắn tệp theo thứ tự gửi trong cùng transaction PostgreSQL với bài viết.

**Output — HTTP `201 Created`:**

```json
{
  "success": true,
  "data": {
    "id": "<post-uuid>",
    "author": { "id": "<my-user-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null },
    "content": "Xin chào mọi người!", "media": [], "privacy": "public", "reactionCount": 0, "commentCount": 0,
    "createdAt": "2026-11-11T08:00:00.000Z", "updatedAt": "2026-11-11T08:00:00.000Z",
    "permissions": { "canEdit": true, "canDelete": true }
  }
}
```

Mỗi mục `media` có `id`, `type` (`image` hoặc `video`) và `url`. Tệp được
quản lý dùng `/media/assets/:id/content`, cần Bearer. Bài trả về có `revision`
và `currentUserReaction`. Xem [hợp đồng đầy đủ](../FULL_FEATURE_CONTRACTS.md).

### API — GET /posts/me

Liệt kê bài cá nhân chưa xóa của tài khoản trong JWT, mới nhất trước.
Query `limit` mặc định 10, tối đa 50; `cursor` lấy từ `nextCursor` của lượt
trước. Trả `200` với `data: { items, nextCursor, hasMore }`, mỗi bài có cùng
kiểu với response tạo bài. Mục **Bài viết của tôi** dùng endpoint này; bảng
tin chưa sử dụng bài đã đăng.

### API 2 — GET /posts/:postId

**Input:** postId UUID trên path, không body.

**Output — HTTP `200 OK`:**

```json
{
  "success": true,
  "data": {
    "id": "<post-uuid>",
    "author": { "id": "<author-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null },
    "content": "Xin chào mọi người!", "privacy": "public", "reactionCount": 2, "commentCount": 1,
    "createdAt": "2026-11-11T08:00:00.000Z", "updatedAt": "2026-11-11T08:00:00.000Z",
    "permissions": { "canEdit": false, "canDelete": false }
  }
}
```

- [ ] Controller/service
  - [ ] Validate ID, gọi `getVisiblePost(viewerId, postId)`.
  - [ ] Dùng chung `buildVisibilityPredicate()`: bài/author chưa xóa, groupId null, owner/public/friend hợp lệ; only_me chỉ owner.
  - [ ] Thiếu quyền hoặc không tồn tại cùng trả 404; permissions chỉ để FE hiển thị.
- [ ] FE và kiểm thử
  - [ ] Test ba privacy × owner/friend/stranger; unfriend mất quyền ngay, deleted/group bị loại.

### API 3 — GET /posts?authorId=<uuid>

**Mục đích:** danh sách bài công khai của một tác giả trên hồ sơ, kể cả khi
chủ hồ sơ mở liên kết chia sẻ của mình.

**Input — query:**

```json
{ "authorId": "<author-uuid>", "limit": 10, "cursor": null }
```

Query qua URL, authorId bắt buộc, bỏ cursor trang đầu; limit tối đa 50.

**Output — HTTP `200 OK`:**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "<post-uuid>",
        "author": { "id": "<author-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null },
        "content": "Xin chào!", "media": [], "privacy": "public", "reactionCount": 0, "commentCount": 0,
        "createdAt": "2026-11-11T08:00:00.000Z", "updatedAt": "2026-11-11T08:00:00.000Z",
        "permissions": { "canEdit": false, "canDelete": false }
      }
    ],
    "nextCursor": null, "hasMore": false
  }
}
```

- Tác giả không tồn tại hoặc đã xóa trả `404`.
- Chỉ trả bài cá nhân chưa xóa có `privacy = public`; không trả bài nhóm,
  `friends` hay `only_me`. Sắp xếp mới nhất trước theo `createdAt` và ID.
- `cursor` là `nextCursor` của trang trước và chỉ phân trang trong danh sách
  công khai của cùng tác giả.

### POST /posts/lookup

Tra cứu lại quyền xem các bài trên bảng tin. JSON `{ "ids": ["<uuid>", "..."] }`,
từ 1 đến 50 UUID. Trả 200, `data` là mảng bài viết theo thứ tự ID đầu vào,
bỏ ID trùng, đã xóa, không tồn tại hoặc không còn quyền xem. Dùng cùng điều
kiện với GET chi tiết và tải media theo lô. Danh sách Đã lưu dùng API `/saved` riêng.

### PATCH /posts/:postId

JSON yêu cầu `revision` và ít nhất một thay đổi: `content`, `privacy`,
`mediaIds`, `assetIds` hoặc `mediaOrder`. Chỉ tác giả được sửa, bản cũ trả 409.
Chấp nhận nội dung rỗng nếu có tệp; trả 400 và rollback nếu bài sẽ trống.
Trả 200 với bài đã cập nhật như GET chi tiết. `permissions` tính theo JWT
ở từng lượt đọc. Đổi bài có tệp công khai cũ sang chế độ hạn chế cần
thay tệp đó bằng tệp được quản lý.

### API 4 — DELETE /posts/:postId

**Input:** postId UUID trên path, không body.

**Output — HTTP `200 OK`:**

```json
{ "success": true, "data": { "id": "<post-uuid>", "deleted": true } }
```

- Lọc tác giả từ JWT tại DB, chỉ cho bài cá nhân. Lặp lại thao tác của tác giả
  giữ nguyên thời điểm xóa. Không có quyền hoặc không tồn tại trả 404 như PATCH.
- [ ] FE và kiểm thử
  - [ ] Success loại bài khỏi list/detail; request lỗi giữ dữ liệu và thông báo lỗi.
  - [ ] Test owner/nonowner/retry, bài đã xóa không xuất hiện ở feed/profile/detail.

## 3. Hàm nội bộ và nghiệm thu

- [x] `POST /posts/lookup` giới hạn 50 ID, lọc quyền và giữ thứ tự (kiểm thử `post-interactions-pg`).
- [ ] `listLatestVisible()` dùng asOf + keyset; export PostsService, không export repository cho Feed.
- [ ] Test batch không N+1 và DB keyset; Comments/Reactions phải cập nhật counts atomic với mutation khi triển khai.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module), ghi kết quả và giới hạn còn lại.
