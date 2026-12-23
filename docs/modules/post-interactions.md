# Orange · Tương tác bài viết (đợt 3)

Contract thực tế dùng cùng [Posts](posts.md). Tất cả route yêu cầu JWT,
ID trên đường dẫn là UUID. Bài đã xóa hoặc không xem được trả 404.
Các ví dụ `data` dưới đây nằm trong envelope `{ success: true, data }`.

## Cảm xúc

- `PUT /posts/:postId/reaction` nhận `{ "type": "love" | "like" | "haha" | "wow" | "sad" | "angry" }`. Bỏ `type` vẫn là `love` cho client cũ.
- `DELETE /posts/:postId/reaction` gỡ cảm xúc hiện tại.
- Cả hai trả 200, `{ postId, reactionCount, currentUserReaction }`. Gỡ trả
  `currentUserReaction: null`. Đếm người đã bày tỏ cảm xúc, không đếm số lần
  bấm. Khóa dòng bài viết trong transaction; chỉ tăng/giảm khi thực sự thêm/xóa.
  Đổi loại không tạo thêm thông báo.

## Bình luận và trả lời

Đường dẫn gốc: `/posts/:postId/comments`. Thời gian theo ISO UTC.

- `GET` trả bình luận gốc mới nhất trước. `GET /:commentId/replies` trả
  phản hồi của một nhánh theo thứ tự cũ nhất trước. Cả hai nhận `limit`
  (1–50, mặc định 10), `cursor`, trả `{ items, hasMore, nextCursor }`.
- `POST` nhận `{ requestId, content, replyToId? }`. ID yêu cầu là UUIDv4;
  cùng yêu cầu chỉ ghi một lần. `content` sau trim dài 1–1.000 ký tự.
  Trả lời một phản hồi sẽ được xếp dưới bình luận gốc của cùng bài.
  Trả 201, `{ comment, commentCount }`. `requestId` trùng nhưng khác nội dung,
  bài, người viết hoặc nhánh trả 409.
- `PATCH /:commentId` nhận `{ content, revision }`, trả `{ comment, commentCount }`.
  Chỉ tác giả được sửa. Bản sửa dựa trên phiên bản cũ trả 409.
- `DELETE /:commentId` trả 200, `{ id, deleted: true, commentCount }`.
  Xóa mềm bình luận gốc giữ các trả lời, ẩn nội dung gốc. Ẩn cả nhánh khi
  không còn trả lời. Tổng tính mọi bình luận và trả lời chưa xóa.
  Retry không trừ lặp. Người viết hoặc chủ bài được xóa;
  không có quyền trả 404. Các mutation khóa bài trước khi ghi.

## Kiểm thử tích hợp

Đặt `FULL_TEST_PG_URL` đến cụm PostgreSQL tạm tại `127.0.0.1:54937/postgres`.
Chạy `npm run test:e2e -- --runInBand post-interactions-pg`. Suite tạo schema
riêng, áp dụng migration, kiểm tra qua HTTP với JWT và dọn schema khi kết thúc.
Jest bỏ qua suite nếu thiếu biến này.
