# Checklist triển khai từng module BE

## Cách sử dụng checklist

- `[ ]`: việc chưa nghiệm thu; không có nghĩa code hoàn toàn chưa tồn tại.
- `[x]`: chỉ đánh dấu sau khi đối chiếu code, chạy kiểm tra và ghi bằng chứng.
- Mỗi guide bắt đầu bằng giới thiệu ngắn, sau đó triển khai theo từng API: mục đích → input → output JSON → checklist con controller/service/database/FE/kiểm thử.
- Không thêm bảng thành phần, danh sách file hoặc phần chuẩn bị dài nếu không cần. Đặt ràng buộc cần thiết ngay trong API liên quan.
- Mail mô tả hàm nội bộ, không tạo API gửi email public. Chat tách REST và socket; HTTP interceptor không tự bọc socket ack.
- JSON là ví dụ minh họa, không phải dữ liệu thật; `<...>` là placeholder phải thay bằng UUID/token/cursor hợp lệ khi thử. Query JSON chỉ mô tả các tham số URL, không phải GET body.
- API còn 501 chỉ có contract khung; output success là mục tiêu triển khai. Với các luồng đã tích hợp, ưu tiên [hợp đồng tính năng](../FULL_FEATURE_CONTRACTS.md) và [hợp đồng tải trực tiếp](../DIRECT_UPLOAD_CONTRACT.md) thay cho ví dụ cũ.
- Bảng API, hiện trạng và ràng buộc giữ vai trò tham chiếu; không tự coi một route/DTO khung là chức năng đã xong.
- Khi hoàn tất, ghi người thực hiện, commit, lệnh/kết quả kiểm tra và giới hạn còn lại ngay dưới checklist module.

Tài liệu bàn giao để triển khai nghiệp vụ, **không phải xác nhận các tính năng đã chạy** và không phải hướng dẫn chỉ deploy hosting. Đối chiếu mã nguồn trước mỗi task.

Đọc [AGENT_GUIDE](../AGENT_GUIDE.md), [API_SKELETON](../API_SKELETON.md) và `AGENTS.md` trước khi sửa code. Các hướng dẫn ở đây độc lập với file kế hoạch chưa được track ngoài `docs/`.

## Danh mục và hiện trạng

| Module | Hiện trạng | Hướng dẫn |
| --- | --- | --- |
| Auth | Đăng ký, phiên, xác minh email và khôi phục mật khẩu | [auth.md](auth.md) |
| Media | Tải có chữ ký Cloudinary, xác minh tệp, kiểm tra quyền khi đọc | [media.md](media.md) |
| Profile | Hồ sơ cá nhân, ảnh đại diện/bìa, hồ sơ công khai cho khách | [profile.md](profile.md) |
| Notifications | Danh sách, số chưa đọc, đánh dấu đã đọc, Socket.IO có xác thực | [notifications.md](notifications.md) |
| Friends | Lời mời và quản lý quan hệ bạn bè | [friends.md](friends.md) |
| Users | Tìm kiếm người dùng | [users.md](users.md) |
| Posts | Tạo, sửa, xóa, ba mức quyền xem, liên kết và danh sách công khai | [posts.md](posts.md) |
| Feed | Bạn bè theo thời gian, đề xuất theo điểm, ẩn và hoàn tác | [feed.md](feed.md) |
| Mail | Resend Email API cho mã xác minh và đặt lại mật khẩu | [mail.md](mail.md) |
| Comments | Bình luận, trả lời, sửa theo phiên bản, xóa theo quyền | [comments.md](comments.md) |
| Reactions | Thích, Yêu thích, chuyển và gỡ cảm xúc | [reactions.md](reactions.md) |
| Chat | Trò chuyện 1–1, lịch sử, trạng thái đọc và Socket.IO | [chat.md](chat.md) |
| Saved | Lưu riêng theo tài khoản, tìm kiếm, lọc và kiểm tra lại quyền | [G4](../FULL_FEATURE_CONTRACTS.md#g4-saved-including-save-04) |
| Stories | Tin ảnh 24 giờ, người xem và quyền truy cập | [stories.md](stories.md) |

`POST /media/upload-signature` và `POST /profile/me/avatar/complete` là hai route cũ còn trả **501**. UI dùng `/media/assets/prepare` → tải lên Cloudinary → `/media/assets/:id/complete`, rồi gắn `assetId` vào hồ sơ. Xem [bằng chứng kiểm thử](../FULL_VERIFICATION.md) để phân biệt tích hợp cục bộ với kiểm tra trên dịch vụ thật.

## Quy ước chung

- NestJS 11 + PostgreSQL + **Drizzle**. Dùng `DrizzleService` và `src/database/schema.ts`; không triển khai theo Prisma placeholder.
- Route chưa có prefix `/api/v1`. API thành viên dùng JwtAuthGuard, actor lấy từ token. Các API [đọc công khai](../FULL_FEATURE_CONTRACTS.md#public-reading) chỉ trả dữ liệu dành cho khách.
- Controller trả dữ liệu bên trong `data`; interceptor bọc `{ success: true, data }`. Lỗi giữ envelope `{ success: false, error: { code, message, details } }` hiện tại.
- UUID cho ID; timestamp UTC ISO 8601; không trả hash/token/email/ngày sinh qua DTO công khai.
- Pagination: `{ items, nextCursor, hasMore }`, limit mặc định 10, tối đa 50; cursor tối đa 4096 ký tự. Implement helper cursor hiện có trước khi dùng: version/kind/filter/viewer binding khi phù hợp, validate payload và keyset thời gian + ID.
- `fullName`, `receiverId`, `recipientId`, privacy `public | friends | only_me` phải giữ đúng tên hiện tại.
- Service sở hữu quy tắc/quyền/transaction, repository sở hữu SQL. Gọi service export của module khác, không truy cập repository nội bộ của nhau.
- Chỉ inject dependency khi triển khai thật; bỏ/narrow ESLint allowance `_parameter` tại các hàm đã dùng tham số.

## Checklist thứ tự triển khai ban đầu (lưu để đối chiếu)

- [ ] Chốt module được phép làm, DB thật, quy trình migration và các thay đổi cần duyệt.
- [ ] Hoàn thành cursor helpers và notifications persistence.
- [ ] Hoàn thành friends → users → profile text; posts và visibility có thể triển khai độc lập.
- [ ] Hoàn thành media + avatar profile sau khi duyệt schema/preset/SDK.
- [ ] Hoàn thành feed latest rồi tích hợp recommendation thật; chuyển provider mail chỉ khi được duyệt.
- [ ] Chốt contract riêng trước khi bắt đầu comments/reactions/chat.

Phụ thuộc module: Friends → Notifications; Users → Friends; Profile → Friends + Media; Feed → Posts; Auth → Mail.

## Cổng duyệt DB và cấu hình

- Schema TypeScript không chứng minh DB remote đã đồng bộ. Audit DDL/dữ liệu trước khi viết migration.
- Cần duyệt: media upload sessions/avatar reference; unordered pending friend pair; notification target/deduplication; index theo query thật; schema chat nếu triển khai.
- Không thêm ALTER TABLE vào startup; không sửa migration cũ, reset DB hoặc tự chạy migration remote.
- Không cài Cloudinary/Resend hoặc đổi SMTP/auth chỉ vì đọc tài liệu này.
- Secret chỉ nằm trong env BE/hosting, không Markdown hay biến `VITE_`. Không commit `.env` thật.

## Checklist hoàn tất mỗi module

- [ ] Contract, dependency, migration và config chưa rõ đã được chốt.
- [ ] Có logic thật, không thay 501 bằng success giả; giữ nguyên placeholder ngoài scope.
- [ ] Có validation, phân quyền, DTO allowlist, pagination giới hạn và transaction khi cần.
- [ ] Viết lại unit tests nghiệp vụ khi triển khai; các spec skeleton đã được xóa có chủ đích.
- [ ] Chuyển case e2e của route đã hoàn thành từ kỳ vọng 501 sang success/failure thực tế; không xóa coverage để làm xanh.
- [ ] Chạy `npm run build`, `npm test -- --runInBand`, `npm run test:e2e -- --runInBand` khi sửa runtime.
- [ ] Lint file TS thay đổi bằng `npx eslint <files>`; tránh script lint --fix toàn repo.
- [ ] Chạy `git diff --check`; báo rõ test chưa chạy và giới hạn tích hợp ngoài.

Unit mock không chứng minh lock/unique constraint/rollback trên DB. Các invariant đồng thời cần integration test trên DB cô lập; provider ngoài chỉ test sandbox được cho phép. Không commit/push nếu chưa được yêu cầu.
