# Guide triển khai Posts

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Đã triển khai đăng bài cá nhân (chữ, ảnh, video), liệt kê bài của chính mình
và liệt kê bài công khai của một tác giả. Đợt 3 bổ sung chọn đối tượng, sửa và xóa mềm.

## 2. Trình tự triển khai theo từng API

Mọi API yêu cầu Bearer. Privacy giữ `public | friends | only_me`; public trong
MVP vẫn yêu cầu đăng nhập. Counts là dữ liệu persisted, không tự tăng khi đọc.

### API 1 — POST /posts

**Mục đích:** đăng bài của người hiện tại. Nhận `privacy` tùy chọn (mặc định
`public`); không nhận `authorId`, `groupId` hay URL media từ client.

**Input:** `multipart/form-data`, trường `content` không bắt buộc, đính kèm
qua các trường tệp cùng tên `files`. Có thể gửi `application/json` với
`content` nếu chỉ đăng chữ.

- Nội dung được trim, giữ xuống dòng, tối đa 5.000 ký tự. Chấp nhận bài chỉ có
  tệp (trả `content: null`); từ chối nếu không có cả chữ lẫn tệp.
- Tối đa 4 ảnh JPEG/PNG/WebP (5 MiB/ảnh) và 1 video MP4/WebM, tổng tối đa 20 MiB.
- Backend tải tệp lên Cloudinary, sau đó lưu bài và các tệp theo thứ tự gửi
  trong cùng transaction PostgreSQL. Dùng các bảng hiện có, không cần migration.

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

Mỗi mục `media` có `id`, `type` (`image` hoặc `video`) và `url` HTTPS. Chưa
tự động dọn tệp đã upload nếu một file sau đó hoặc DB gặp lỗi.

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

Tra cứu lại quyền xem khi mở Đã lưu. JSON `{ "ids": ["<uuid>", "..."] }`,
từ 1 đến 50 UUID. Trả 200, `data` là mảng bài viết theo thứ tự ID đầu vào,
bỏ ID trùng, đã xóa, không tồn tại hoặc không còn quyền xem. Dùng cùng điều
kiện với GET chi tiết và tải media theo lô. Không lưu danh sách ID trên máy chủ.

### PATCH /posts/:postId

JSON gồm `content` và/hoặc `privacy`. Chỉ tác giả được sửa, giữ nguyên tệp.
Chấp nhận nội dung rỗng nếu có tệp; trả 400 và rollback nếu bài sẽ trống.
Trả 200 với bài đã cập nhật như GET chi tiết. `permissions` tính theo JWT
ở từng lượt đọc. Đổi quyền có hiệu lực cho API; URL Cloudinary đã cấp
trực tiếp không bị thu hồi.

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

- [x] `listVisibleByIds()` giới hạn 50, lọc quyền và giữ thứ tự ID (kiểm thử `post-interactions-pg`).
- [ ] `listLatestVisible()` dùng asOf + keyset; export PostsService, không export repository cho Feed.
- [ ] Test batch không N+1 và DB keyset; Comments/Reactions phải cập nhật counts atomic với mutation khi triển khai.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module), ghi kết quả và giới hạn còn lại.
