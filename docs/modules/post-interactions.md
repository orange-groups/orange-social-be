# Orange · Tương tác bài viết (đợt 3)

Contract thực tế dùng cùng [Posts](posts.md). Tất cả route yêu cầu JWT,
ID trên đường dẫn là UUID. Bài đã xóa hoặc không xem được trả 404.
Các ví dụ `data` dưới đây nằm trong envelope `{ success: true, data }`.

## Cảm xúc

- `PUT /posts/:postId/reaction` nhận `{ "type": "like" }` hoặc
  `{ "type": "love" }`. Bỏ `type` vẫn là `love` cho client cũ.
- `DELETE /posts/:postId/reaction` gỡ cảm xúc hiện tại.
- Cả hai trả 200, `{ postId, reactionCount, currentUserReaction }`. Gỡ trả
  `currentUserReaction: null`. Đếm người đã bày tỏ cảm xúc, không đếm số lần
  bấm. Khóa dòng bài viết trong transaction; chỉ tăng/giảm khi thực sự thêm/xóa.
  Đổi loại không tạo thêm thông báo.

## Bình luận và trả lời

Đường dẫn gốc: `/posts/:postId/comments`. Thời gian theo ISO UTC.

- `GET` nhận `limit` (1–50, mặc định 10), `cursor` và `parentId` tùy chọn.
  Không truyền `parentId` để lấy bình luận gốc; truyền ID gốc để lấy trả lời
  của riêng nhánh đó. Mới nhất trước theo `(createdAt, id)`. Trả 200,
  `{ items, hasMore, nextCursor, commentCount }`. Ngoài `id, author, content,
  createdAt`, mỗi mục có `updatedAt, parentId, replyCount, deleted`.
- `POST` nhận `{ requestId, content, parentId? }`. ID yêu cầu là UUIDv4;
  cùng yêu cầu chỉ ghi một lần. `content` sau trim dài 1–1.000 ký tự.
  Chỉ nhận trả lời một cấp cho bình luận còn tồn tại trên cùng bài.
  Trả 201, `{ comment, commentCount }`. `requestId` trùng nhưng khác nội dung,
  bài, người viết hoặc nhánh trả 409.
- `PATCH /:commentId` nhận `{ content }`, trả 200, `{ id, content, updatedAt }`.
- `DELETE /:commentId` trả 200, `{ id, deleted: true, commentCount, replyCount }`.
  Xóa mềm bình luận gốc giữ các trả lời, ẩn nội dung gốc. Ẩn cả nhánh khi
  không còn trả lời. Tổng tính mọi bình luận và trả lời chưa xóa.
  Retry không trừ lặp. Chỉ người viết còn xem được bài mới được sửa/xóa;
  không có quyền trả 404. Các mutation khóa bài trước khi ghi.

## Kiểm thử tích hợp

`test/post-interactions-pg.e2e-spec.ts` yêu cầu một **cluster PostgreSQL tạm**
đã nạp schema dự án, chỉ mở Unix socket tại thư mục riêng, cổng 54938,
user `orange_test`, DB `postgres`. Chạy
`POST_TEST_PG_SOCKET=/đường/dẫn/socket npm run test:e2e -- --runInBand post-interactions-pg`.
Nếu thiếu biến này Jest bỏ qua suite. Test tạo ba tài khoản ngẫu nhiên và dọn
chúng sau khi chạy. Chỉ giả lập bước xác minh token; dùng truy vấn, khóa,
transaction, DTO và HTTP của ứng dụng.
