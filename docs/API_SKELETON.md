# Checklist chuyển Backend API skeleton thành nghiệp vụ thật

## Checklist theo dõi

`[ ]` là chưa nghiệm thu; route/DTO khung không phải bằng chứng chức năng hoàn tất.
Bảng API bên dưới là contract tham chiếu. Thực hiện theo từng module được duyệt,
không triển khai toàn bộ danh sách cùng lúc.

- [ ] Chốt module/API cụ thể được triển khai và đọc [checklist module](modules/README.md).
- [ ] Đối chiếu schema, service dependencies còn 501 và migration cần duyệt.
- [ ] Hoàn thành cursor helpers/validation/auth prerequisites cần dùng.
- [ ] Implement notifications thật trước khi nối mutation friends.
- [ ] Implement friends/relationships, users search và profile theo đúng chiều phụ thuộc.
- [ ] Implement posts visibility/detail/list/batch/latest trước feed.
- [ ] Sau duyệt schema/SDK, implement media signing/verify/cleanup và profile avatar.
- [ ] Chốt recommendation thật rồi tích hợp feed; không coi latest-only là recommendation hoàn tất.
- [x] Nối MailModule vào khôi phục mật khẩu sau khi triển khai và kiểm thử Resend.
- [ ] Với mỗi route hoàn thành, đổi test 501 thành success/failure/authorization thực tế, không xóa coverage.
- [ ] Nối API UI và nghiệm thu loading/empty/error/success theo từng lát cắt.
- [ ] Chạy build/unit/e2e/lint, cập nhật bảng trạng thái và ghi bằng chứng; không tự đánh dấu đã xong.

Khung chưa triển khai nghiệp vụ hoặc persistence. Hướng dẫn tiếp nối theo từng module nằm tại [modules/README.md](modules/README.md); không phụ thuộc file kế hoạch cục bộ chưa được track.

## Hiện đã có

- Routes, DTO validation cơ bản và response types cho media, profile, friends, users, posts, feed, notifications.
- Tất cả API mới dùng JwtAuthGuard; controller chỉ đọc identity đã xác thực và chuyển tiếp service.
- Chữ ký hàm service/repository, Cloudinary adapter, media cleanup, cursor helpers và recommendation provider interface.
- MailModule/MailService gửi email khôi phục mật khẩu qua Resend; Auth vẫn sở hữu token và phiên.
- Provider khung được đăng ký ở module sở hữu, không có fake recommendation provider.
- Service chưa cần dependency không có constructor injection giả; imports/exports module đã chuẩn bị, sẽ bổ sung injection khi triển khai logic thực tế.

## API mới

`POST /media/avatar` đã triển khai upload qua backend và không thuộc các route
khung `501` bên dưới. Xem [API Media](modules/media.md#api-hiện-có--post-mediaavatar).
`POST /profile/me/cover` cũng đã triển khai upload qua backend; xem
[API Profile](modules/profile.md#cập-nhật-ảnh-bìa--post-profilemecover).
`POST /posts`, `GET /posts/me` và `GET /posts?authorId=...` đã triển khai;
xem [API Posts](modules/posts.md).
`GET /profile/:userId` đã triển khai; xem [API Profile](modules/profile.md#api-2--get-profileuserid).
API danh sách, đếm và đánh dấu đã đọc của thông báo đã triển khai; xem
[API Notifications](modules/notifications.md).

| Method | Route | Input |
| --- | --- | --- |
| POST | /media/upload-signature | body purpose: avatar |
| GET | /profile/me | — |
| PATCH | /profile/me | fullName?, bio?, dateOfBirth? |
| POST | /profile/me/avatar/complete | uploadId UUID |
| DELETE | /profile/me/avatar | — |
| POST | /friends/requests | receiverId UUID |
| GET | /friends/requests | direction: incoming/outgoing; pagination |
| POST | /friends/requests/:requestId/accept | UUID |
| POST | /friends/requests/:requestId/reject | UUID |
| DELETE | /friends/requests/:requestId | UUID |
| GET | /friends | pagination |
| DELETE | /friends/:userId | UUID |
| GET | /users | q: 2–100 ký tự; pagination |
| GET | /posts/:postId | UUID |
| DELETE | /posts/:postId | UUID |
| GET | /feed | pagination |

Pagination: limit mặc định 10, từ 1 đến 50; cursor tối đa 4096 ký tự. Chưa giải mã cursor vì helper chưa có logic.

## Hành vi hiện tại

- Thiếu/sai access token: 401 theo auth hiện có.
- Input sai cấu trúc/validation cơ bản: 400.
- Input hợp lệ và đã đăng nhập: **501 Not Implemented**, không trả success/dữ liệu giả.
- Exception filter hiện tại giữ envelope `success: false`, code `HTTP_ERROR` cho 501 và che thông báo 5xx. Chưa sửa filter dùng chung.
- Các hàm placeholder chỉ throw NotImplementedException, có output type để người triển khai tiếp nối. Tham số `_...` được cho phép chưa dùng bằng cấu hình ESLint ngay trong file khung, không nới lint toàn project.

Validation nghiệp vụ vẫn chưa có: trim/chuẩn hóa, body patch rỗng, ngày sinh tương lai, nội dung chỉ khoảng trắng, quyền sở hữu, privacy SQL, transition kết bạn, quota và xác minh Cloudinary. Không dùng khung làm API hoàn chỉnh hoặc production-ready.

## Chưa thực hiện

- SQL, schema, migration và kết nối DB mới; chỉ thêm alias transaction type từ Drizzle hiện có.
- Ký upload trực tiếp, xác minh và xóa ảnh bằng Cloudinary; upload qua backend
  đã có. Resend SDK chưa cài.
- Cleanup scheduler/command, webhook, realtime mới, sửa bài, API gửi mail/tạo notification công khai.
- Frontend, Swagger package hoặc thay auth contract.
- Gateway scaffold cũ được giữ nguyên, không coi là notifications realtime đã triển khai.

## Kiểm thử

- [ ] Giữ test auth/shared đã có; viết unit tests nghiệp vụ cho phần thay placeholder.
- [ ] Giữ guard/DTO/route/envelope e2e và thêm success/failure/ownership cho route đã hoàn thành.
- [ ] Chạy DB integration riêng cho lock/unique/rollback; không coi mock là bằng chứng persistence.
- [ ] Chạy external sandbox khi được phép; không gọi live provider trong unit tests.
- [ ] Ghi kết quả các lệnh bên dưới và `git diff --check`, nêu rõ phần chưa nghiệm thu.

- Các unit spec skeleton trong module chưa triển khai đã được xóa có chủ đích; cần viết tests nghiệp vụ thật khi triển khai. Test auth và các thành phần dùng chung vẫn được giữ.
- `test/api-skeleton.e2e-spec.ts` boot toàn AppModule, mock database và verifier; guard JWT thực tế vẫn kiểm tra Bearer header. Không kết nối DB/provider ngoài.
- Test mỗi route với thiếu auth và input hợp lệ trả 501; test DTO/path/query validation, route /me, parsing unreadOnly=false và nullable profile fields.
- Các test này chỉ chứng minh wiring/contract khung, không chứng minh bảo mật nghiệp vụ hoặc transaction thực tế.

```bash
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```
