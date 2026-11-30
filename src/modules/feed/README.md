# Bảng tin theo thời gian của bạn bè

`GET /feed` yêu cầu Bearer token và nhận `limit` (mặc định 10, tối đa 50)
và `cursor` (bỏ qua ở trang đầu). Trả `Page<PostResponseDto>` trong `data`:
`{ items, nextCursor, hasMore }`.

- Ứng viên là bài cá nhân chưa xóa của bạn bè hiện tại, với quyền xem
  `public` hoặc `friends`. Không trộn bài của chính mình, bài người lạ,
  `only_me`, bài nhóm hoặc tài khoản đã xóa. Quyền được kiểm tra lại mỗi trang.
- Sắp xếp `createdAt DESC, id DESC`. Cursor chứa mốc chính xác tới microsecond
  và chỉ dùng với cùng tài khoản. Dùng `nextCursor` để xem bài cũ hơn; tải lại
  trang đầu để thấy bài mới. Không gọi dịch vụ gợi ý bên ngoài.
- `POST /posts` vẫn dùng để tạo bài từ Bảng tin. Bài tự đăng xem trong mục
  **Bài viết của tôi**, không đưa vào phần gợi ý bạn bè. Story không đổi.
