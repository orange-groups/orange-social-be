# Yêu thích bài viết

`PUT /posts/:postId/reaction` nhận `{ type?: 'love' | 'like' | 'haha' | 'wow' | 'sad' | 'angry' }`
(không body hoặc bỏ `type` đặt `love`); `DELETE` cùng URL gỡ
cảm xúc của tài khoản trong JWT. Hai API đều trả `200` với
`{ postId, reactionCount, currentUserReaction }`. Gọi lặp giữ nguyên trạng thái.

Chỉ tương tác trên bài cá nhân được phép xem, gồm bài của mình, bài công khai
hoặc bài dành cho bạn bè đúng quan hệ. Bài không tồn tại hoặc không được phép
xem trả `404`. Chi tiết `GET /posts/:postId`, Bảng tin và danh sách hồ sơ
đều trả `currentUserReaction` cho người đang xem.

Lưu cảm xúc và cập nhật bộ đếm cùng transaction. Khi thêm cảm xúc mới,
tác giả nhận một thông báo (tối đa một lần cho mỗi người tương tác/bài);
không gửi thông báo tự tương tác. Cần migration `0009_reaction_types.sql` cho
`haha`, `wow`, `sad`, `angry`.
