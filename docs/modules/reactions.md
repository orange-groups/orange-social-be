# Guide triển khai Reactions

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Đặt/gỡ cảm xúc trên nội dung được phép xem. Dùng JWT, PostgreSQL và visibility
của Posts/Comments. Schema hỗ trợ **love | like | haha | wow | sad | angry** (migration `0009_reaction_types.sql`), một reaction/user/target.
Chưa có REST contract; **API/JSON dưới đây là đề xuất cần duyệt**, không phải endpoint đã tồn tại.

## 2. Trình tự theo từng API dự kiến

Chốt route/method/status và phạm vi post/comment trước. Ưu tiên set/remove rõ
ràng thay toggle để retry không đảo trạng thái. Các ví dụ dưới dùng post;
comment reactions cần kiểm tra quyền qua bài cha và contract riêng đã duyệt.

### API 1 — Đặt/đổi reaction (chờ chốt route/method)

**Input đề xuất:** target ID trên path và body:

```json
{ "type": "like" }
```

**Output đề xuất — HTTP `200 OK`:**

```json
{ "success": true, "data": { "postId": "<post-uuid>", "reactionCount": 1, "currentUserReaction": "like" } }
```

- [ ] Controller/DTO
  - [ ] Chốt DTO/status; validate UUID và enum `love | like | haha | wow | sad | angry`, actor từ JWT.
- [ ] Service/database
  - [ ] Kiểm tra target/visibility trên mọi write, transaction/lock/recheck theo yêu cầu nhất quán với delete/privacy.
  - [ ] Upsert target+user; cùng type không đổi count, đổi type giữ total.
  - [ ] Chỉ tăng count khi insert thật, atomic cùng mutation; không cập nhật bằng count đọc vào RAM.
- [ ] FE và kiểm thử
  - [ ] Đồng bộ feed/detail; optimistic nếu có phải rollback khi lỗi.
  - [ ] Test set lặp/đổi type, target private/deleted và set đồng thời trên DB cô lập.

### API 2 — Gỡ reaction (chờ chốt route/method)

**Input đề xuất:** target ID trên path, không body.

**Output đề xuất — HTTP `200 OK`:**

```json
{ "success": true, "data": { "postId": "<post-uuid>", "reactionCount": 0, "currentUserReaction": null } }
```

- [ ] Controller/service
  - [ ] Chỉ gỡ reaction của user JWT; kiểm tra visibility.
  - [ ] Missing reaction là no-op theo contract idempotent; chỉ giảm count khi delete thật trong transaction.
- [ ] FE và kiểm thử
  - [ ] Test remove lặp, set-vs-remove đồng thời, count không âm/lệch và rollback.

### API 3 — Danh sách reaction (tùy chọn, chờ chốt route/method)

**Input query đề xuất:**

```json
{ "type": "like", "limit": 10, "cursor": null }
```

Target ID nằm trên path; chốt có filter type/by-type counts trước khi code.

**Output đề xuất — HTTP `200 OK`, ví dụ danh sách rỗng:**

```json
{ "success": true, "data": { "items": [], "nextCursor": null, "hasMore": false } }
```

- [ ] Controller/service
  - [ ] Chốt item DTO, ordering/cursor và limit; kiểm tra quyền trước query.
  - [ ] Pagination bounded, batch user summary; không trả email/hash.
- [ ] FE và kiểm thử
  - [ ] Test filter/cursor, private target và quyền thay đổi giữa các trang.

## 3. Nghiệm thu

- [ ] Thống nhất response/count/currentUserReaction với PostsService trước khi đổi feed/detail contract.
- [ ] Notification chỉ thêm khi scope/type được duyệt; không tự mở rộng enum reaction.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module); test DB uniqueness/count/rollback, không chỉ mock.
