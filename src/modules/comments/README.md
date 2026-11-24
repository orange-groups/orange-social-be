# Bình luận bài viết

- `GET /posts/:postId/comments`: lấy bình luận cấp đầu, mới nhất trước; query
  `limit` (10 mặc định, tối đa 50) và `cursor`. Trả
  `{ items, nextCursor, hasMore }`.
- `POST /posts/:postId/comments`: nhận `{ requestId, content }`. `requestId`
  là UUID v4 dùng lại khi thử gửi cùng bình luận; `content` được trim, dài
  1–1.000 ký tự. Trả `201` với `{ comment, commentCount }`.
- Cả hai route yêu cầu Bearer và quyền xem bài. Không trả email hay thông
  tin riêng tư của tác giả. Chưa có trả lời, sửa hoặc xóa bình luận.
- Bình luận, bộ đếm và thông báo cùng một transaction; phát sự kiện Socket.IO
  sau khi commit. Không gửi thông báo cho chính mình. Không cần migration.
