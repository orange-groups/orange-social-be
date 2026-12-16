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
