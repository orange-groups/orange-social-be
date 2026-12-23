# Guide triển khai Comments

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Quản lý bình luận và trả lời bình luận trên bài được phép xem. Dùng JWT,
PostgreSQL và PostsService để kiểm tra quyền. Hiện chưa có REST route/DTO/service
contract. **Các API và JSON dưới đây là đề xuất chờ duyệt, không phải contract đang chạy.**

## 2. Trình tự theo từng API dự kiến

Route/method/status, giới hạn content, ordering, reply/count và semantics xóa phải
chốt trước khi code. Schema hiện cho depth 0–2; mention/notification chưa nằm
trong scope mặc định. Không tự triển khai chỉ vì đã có bảng.

### API 1 — Tạo bình luận/trả lời (chờ chốt route/method)

**Input đề xuất:**

```json
{ "postId": "<post-uuid>", "parentId": null, "content": "Bài viết hay quá!" }
```

**Output đề xuất — HTTP `201 Created`, cần duyệt:**

```json
{
  "success": true,
  "data": {
    "id": "<comment-uuid>", "postId": "<post-uuid>", "parentId": null,
    "author": { "id": "<my-user-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null },
    "content": "Bài viết hay quá!", "createdAt": "2026-11-11T08:00:00.000Z"
  }
}
```

- [ ] Chốt contract
  - [ ] Xác định postId nằm ở path hay body, rule content và response cuối cùng; không mặc định JSON này đã được duyệt.
- [ ] Controller/service
  - [ ] Validate DTO, actor từ JWT; kiểm tra visibility qua PostsService, không viết predicate lệch Posts.
  - [ ] Parent cùng post/còn hợp lệ, không vượt depth; rootId/depth do BE tính.
  - [ ] Insert comment và tăng commentCount atomic theo semantics count đã chốt; retry không tăng hai lần.
  - [ ] Thiết kế lock/recheck để delete/privacy/parent không đổi quyền sai giữa check và ghi.
- [ ] FE và kiểm thử
  - [ ] Giữ draft khi lỗi; test private/deleted post, parent khác post, depth và giả actor.
  - [ ] Test DB rollback/count và reply cạnh tranh delete; notification/mention chỉ thêm sau duyệt.

### API 2 — Danh sách bình luận/replies (chờ chốt route/method)

**Input query đề xuất:**

```json
{ "postId": "<post-uuid>", "parentId": null, "limit": 10, "cursor": null }
```

**Output đề xuất — HTTP `200 OK`, ví dụ danh sách rỗng:**

```json
{ "success": true, "data": { "items": [], "nextCursor": null, "hasMore": false } }
```

- [ ] Controller/service
  - [ ] Chốt root/replies order và item DTO; validate IDs/query, kiểm tra visibility trước read.
  - [ ] Query keyset bounded theo post/parent; batch author allowlist, không lộ email/hash.
  - [ ] Áp dụng semantics tombstone/subtree đã duyệt, không trả content cần ẩn.
- [ ] FE và kiểm thử
  - [ ] Test nhiều trang/timestamp trùng, parent missing/deleted và quyền đổi sau khi mở bài.

### API 3 — Sửa bình luận (chờ chốt route/method)

**Input đề xuất:** commentId UUID trên path và body:

```json
{ "content": "Nội dung đã chỉnh sửa." }
```

**Output đề xuất — HTTP `200 OK`:**

```json
{ "success": true, "data": { "id": "<comment-uuid>", "content": "Nội dung đã chỉnh sửa.", "updatedAt": "2026-11-11T08:05:00.000Z" } }
```

- [ ] Controller/service
  - [ ] Chốt quyền sửa, DTO/output; actor từ JWT, validate content.
  - [ ] Kiểm tra post visibility và ownership trong UPDATE, không thay author/post/root tùy ý.
- [ ] FE và kiểm thử
  - [ ] Test nonowner, deleted comment/post, edit cạnh tranh delete và render text an toàn.

### API 4 — Xóa bình luận (chờ chốt route/method)

**Input đề xuất:** commentId UUID trên path, không body.

**Output đề xuất — HTTP `200 OK`:**

```json
{ "success": true, "data": { "id": "<comment-uuid>", "deleted": true } }
```

- [ ] Chốt semantics
  - [ ] Tombstone hay ẩn subtree, count gồm root/replies và quyền tác giả bài với comment người khác.
- [ ] Controller/service
  - [ ] Kiểm tra actor/visibility và soft-delete đúng contract; không dựa FK cascade cho soft-delete.
  - [ ] Giảm count trong cùng transaction, retry không giảm hai lần.
- [ ] FE và kiểm thử
  - [ ] Test owner/nonowner, retry, reply còn tồn tại và delete/edit/reply đồng thời trên DB cô lập.

## 3. Nghiệm thu

- [ ] Ghi contract đã duyệt vào DTO/API docs trước khi thay skeleton; không fake success/count.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module), nêu phần còn chờ chốt.
