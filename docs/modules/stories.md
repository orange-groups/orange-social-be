# Tin ảnh 24 giờ

## Chạy ứng dụng

- PostgreSQL cần `stories`, `story_views`, `media_assets`. Với database chỉ có schema ban đầu, xem [0005_stories.sql](../../migrations/0005_stories.sql) để bổ sung các trường và bảng còn thiếu. Ứng dụng không tự chạy migration Story.
- Cài ImageMagick 7 (`magick` trong `PATH`, hỗ trợ JPEG, PNG, WebP). Máy chủ kiểm tra chữ ký và giải mã ảnh trước khi upload.
- Dùng [cấu hình Cloudinary hiện có](../../src/modules/media/README.md) trên backend. Ảnh dùng delivery type `authenticated`, kể cả preview. Chỉ backend tạo và tải URL đã ký.
- Tin hết hạn theo giờ PostgreSQL, không phụ thuộc việc xóa file. Sau `npm run build`, chạy định kỳ `npm run cleanup:stories` để đưa ảnh hết hạn vào hàng đợi và xóa tối đa 20 ảnh đủ điều kiện mỗi lượt. Ảnh chờ gắn có hạn một giờ; ảnh đã gỡ được giữ thêm một giờ trước khi xóa. Lỗi xóa được thử lại tối đa ba lần tính cả lần đầu.

## REST

Tất cả route dùng Bearer JWT và trả envelope chung, trừ nội dung ảnh. Hai thao tác upload và đăng có `requestId` UUID v4 **riêng**; thử lại cùng nội dung dùng lại mã tương ứng.

| Phương thức và đường dẫn | Dữ liệu |
| --- | --- |
| `POST /media/assets` | Multipart `file` (một JPEG/PNG/WebP tĩnh ≤ 5 MiB, ≤ 25 triệu pixel), `requestId`, `purpose=story`. Trả `{id,type,bytes}`. |
| `DELETE /media/assets/:id` | Hủy ảnh chưa gắn của mình. |
| `GET /media/assets/:id/content` | Ảnh đã gắn, `?preview=1` cho ảnh bìa nhỏ. Kiểm tra quyền trước và sau khi tải, `private, no-store`. |
| `POST /stories` | `{requestId,assetId,audience,caption?}`. `friends` hoặc `only_me`, tối đa 500 ký tự. Trả một tin. |
| `GET /stories` | Tin của mình và tin bạn bè chia sẻ, mới nhất trước. |
| `GET /stories/:id` | Một tin đang khả dụng. |
| `POST /stories/:id/views` | `{displayed:true}` khi ảnh đã hiển thị trong tab đang hoạt động. Không tính chủ tin, mỗi người tối đa một lượt. |
| `GET /stories/:id/views` | Chỉ chủ tin. Danh sách người xem kèm `viewedAt` và tổng `total`, loại tài khoản đã xóa. |
| `DELETE /stories/:id` | Chỉ chủ tin. Xóa mềm, thu hồi quyền đọc ngay, gửi lại an toàn. |

Tin gồm `id`, `author` (`id`, `username`, `fullName`, `avatarUrl`), `caption`, `audience`, `createdAt`, `expiresAt`, `mediaUrl` tương đối và `viewed`. Thời gian ở dạng ISO UTC. Danh sách trả `{items,hasMore,nextCursor}`, nhận `limit` (1–50, mặc định 10) và `cursor` là UUID từ trang trước.

Không còn quyền đọc hoặc hết hạn: `404`. Mã đăng đã dùng với dữ liệu khác: `409`. Vượt hạn mức upload (10/phút hoặc 200/24 giờ): `429`.

## Kiểm thử tích hợp

Chỉ định `FULL_TEST_PG_URL` trỏ đến cụm PostgreSQL **thử nghiệm riêng** tại `127.0.0.1:54937/postgres` rồi chạy `npm run test:e2e -- --runInBand full-stories`. Suite tạo và dọn schema tách biệt, dùng bộ nhớ thay cho Cloudinary. Nếu thiếu biến, suite này được bỏ qua.
