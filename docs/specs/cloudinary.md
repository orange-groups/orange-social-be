# Đặc tả chức năng — Upload avatar qua Cloudinary

## 1. Mục đích và phạm vi

Đặc tả mô tả **hành vi mong muốn** khi người dùng upload và thay ảnh đại diện. Đây không phải checklist lập trình, hướng dẫn SDK hoặc bằng chứng tính năng đã triển khai.

Cloudinary là nhà cung cấp lưu ảnh của module Media; Profile chịu trách nhiệm gắn ảnh vào hồ sơ. Không tạo một module nghiệp vụ Cloudinary riêng chỉ vì có tài liệu này.

Phạm vi: avatar công khai, upload trực tiếp từ FE lên Cloudinary bằng chữ ký BE cấp. Không bao gồm ảnh bìa, ảnh bài viết, video hoặc media riêng tư trong chat.

Tài liệu dành cho dev nằm riêng tại [guide Media](../modules/media.md) và [guide Profile](../modules/profile.md).

## 2. Thành phần và khái niệm

| Thành phần/khái niệm | Vai trò |
| --- | --- |
| Người dùng | Chọn ảnh, yêu cầu thay hoặc xóa avatar |
| FE | Hiển thị preview, gửi file trực tiếp tới Cloudinary, yêu cầu BE lưu avatar |
| BE | Xác thực, cấp chữ ký, xác minh ảnh, lưu liên kết và kiểm soát cleanup |
| Cloudinary | Lưu file, trả metadata và URL ảnh, thực hiện xóa tài nguyên |
| Database ứng dụng | Theo dõi chủ sở hữu, lượt upload và ảnh đang được sử dụng |
| uploadId | ID lượt upload trong ứng dụng, dùng khi yêu cầu hoàn tất |
| publicId | Định danh ảnh trên Cloudinary do BE lựa chọn |
| Complete | Bước BE xác minh ảnh và chính thức gắn ảnh vào hồ sơ |

**Upload lên Cloudinary thành công không đồng nghĩa thay avatar thành công.** Avatar chỉ được coi là đã thay sau khi BE hoàn tất lưu hồ sơ.

## 3. Điều kiện bắt đầu

- Người dùng đã đăng nhập và có quyền cập nhật avatar của chính mình.
- Cloudinary được cấu hình nhận signed upload cho avatar. Avatar có thể được xem công khai bằng URL; quyền xem Public không cho phép tự do upload.
- BE có khả năng lưu lượt upload và xác minh ảnh từ Cloudinary.
- Định dạng, dung lượng, quota và hạn hoàn tất phải được thống nhất trước nghiệm thu. Các giá trị đề xuất nằm ở mục 10.

## 4. Luồng chính

```text
Người dùng / FE               BE                         Cloudinary
       |                      |                              |
       | Chọn ảnh, xem trước  |                              |
       |-- Xin chữ ký ------->|                              |
       |                      | Xác thực, kiểm tra quota      |
       |                      | Tạo lượt upload pending       |
       |<-- uploadId, params, signature ---------------------|
       |                      |                              |
       |-- File + tham số + chữ ký -------------------------->|
       |<-------------------------- Kết quả upload -----------|
       |                      |                              |
       |-- Complete(uploadId)>|                              |
       |                      | Kiểm tra lượt upload          |
       |                      |-- Đọc metadata ảnh ---------->|
       |                      |<-- Metadata ------------------|
       |                      | Xác minh, lưu avatar mới       |
       |                      | Đánh dấu ảnh cũ cần cleanup    |
       |<-- avatarUrl đã lưu --|                              |
       | Hiển thị avatar mới  |                              |
```

### Bước 1 — Chọn ảnh

FE cho phép chọn file và hiển thị preview. FE kiểm tra sơ bộ định dạng/dung lượng để phản hồi sớm, nhưng kết quả này không thay thế kiểm tra của BE và Cloudinary. Preview chưa phải avatar đã lưu.

### Bước 2 — Xin quyền upload

FE gọi `POST /media/upload-signature` với Bearer token và `{ "purpose": "avatar" }`.

BE xác thực người dùng, kiểm tra mục đích/hạn mức và tạo lượt upload **pending**. BE tự chọn publicId và ký bộ tham số; không cho FE tùy ý khai chủ sở hữu hoặc publicId.

Thành công trả 201, gồm uploadId, uploadUrl, apiKey công khai, params, signature, completeBefore và constraints. params chứa timestamp, public_id, upload_preset và overwrite=false. API Secret không bao giờ được trả cho FE.

### Bước 3 — Upload file lên Cloudinary

FE gửi file trực tiếp tới uploadUrl cùng api_key, signature và đúng params được cấp. File không đi qua BE, app Bearer token không được gửi sang Cloudinary.

Cloudinary kiểm tra yêu cầu theo chữ ký/preset và trả kết quả upload. Sau bước này, file có thể đã tồn tại và truy cập công khai trên Cloudinary, nhưng avatar trong hồ sơ vẫn chưa thay đổi. Trạng thái ứng dụng vẫn là **pending** cho đến khi complete thành công.

### Bước 4 — Yêu cầu hoàn tất

FE gọi `POST /profile/me/avatar/complete` với Bearer token và `{ "uploadId": "<uuid>" }`. Không dùng URL do FE gửi làm bằng chứng ảnh hợp lệ.

BE tìm lượt upload và kiểm tra:

- Thuộc đúng người dùng, đúng purpose avatar, trong hạn và trạng thái cho phép.
- Tài nguyên thực sự tồn tại theo publicId đã lưu, thông qua metadata lấy trực tiếp từ Cloudinary.
- Định danh tài nguyên, loại image, định dạng, dung lượng và kích thước đáp ứng chính sách đã duyệt; URL hiển thị là HTTPS từ provider.

### Bước 5 — Lưu avatar

Sau xác minh, BE kiểm tra lại trạng thái và lưu nguyên tử trong database:

1. Chuyển lượt upload sang **attached**.
2. Cập nhật liên kết avatar đang dùng và avatarUrl của user.
3. Đánh dấu ảnh cũ được quản lý là cần cleanup, nếu không còn sử dụng.

Chỉ trả complete thành công (200, avatarUrl) sau khi lưu hồ sơ thành công. FE dùng kết quả này cập nhật avatar; khi tải lại trang, hồ sơ vẫn trả ảnh mới. Không xóa ảnh cũ trên Cloudinary trước khi avatar mới được lưu.

### Bước 6 — Cleanup sau đó

Cleanup dọn ảnh cũ không còn dùng và ảnh upload bị bỏ lại. Cleanup chỉ xóa tài nguyên có thể xác định ownership và không còn được hồ sơ tham chiếu. Lỗi xóa ảnh cũ không đảo ngược avatar mới đã lưu.

## 5. Dữ liệu theo dõi và vòng đời

**Thiết kế dữ liệu đề xuất, chưa phải xác nhận schema đã được áp dụng:**

- Bảng mới `media_uploads`: lưu owner, purpose, publicId unique, assetId, resourceType, secureUrl, trạng thái, timestamp/hạn, attachedAt và lỗi cleanup gọn.
- Cột mới `users.avatar_upload_id`: tham chiếu lượt upload đang làm avatar.
- Giữ `users.avatar_url` để tương thích auth/FE và các ảnh cũ.

Cloudinary lưu file; bảng ứng dụng xác định **file thuộc ai, đã được sử dụng chưa và có được phép xóa không**. Chỉ có URL không đủ quản lý an toàn vòng đời này.

| Trạng thái | Ý nghĩa |
| --- | --- |
| pending | Đã cấp quyền upload, chưa gắn vào hồ sơ; file có thể chưa hoặc đã tồn tại trên Cloudinary |
| attached | Đã hoàn tất và đang được gắn theo liên kết hồ sơ |
| cleanup_pending | Đã đủ điều kiện nghiệp vụ để đưa vào diện dọn, còn phải kiểm tra thời điểm và tham chiếu |
| deleting | Cleanup đã nhận xử lý; không được gắn ảnh này vào hồ sơ |
| deleted | Đã xác nhận tài nguyên được xóa hoặc không còn tồn tại |

Luồng thông thường:

```text
pending → attached → cleanup_pending → deleting → deleted
pending ───────────→ cleanup_pending → deleting → deleted
```

Nhánh thứ hai áp dụng cho lượt upload bị bỏ lại/hết hạn sau thời gian an toàn. Cleanup lỗi phải giữ khả năng retry, không đánh dấu deleted giả.

## 6. Luồng thay và xóa avatar

**Thay avatar:** avatar cũ vẫn là ảnh chính trong lúc chọn/upload/xác minh ảnh mới. Chỉ chuyển sang ảnh mới khi complete lưu thành công. Ảnh cũ được quản lý sẽ được dọn sau đó nếu không còn tham chiếu.

**Xóa avatar:** người dùng gọi `DELETE /profile/me/avatar`. BE xóa URL/liên kết avatar trong hồ sơ và đánh dấu tài nguyên được quản lý để cleanup; trả avatarUrl=null. Gọi lại vẫn giữ kết quả không có avatar.

**Ảnh legacy:** ảnh cũ chỉ có avatarUrl vẫn hiển thị bình thường. Không tự xóa ảnh đó trên Cloudinary nếu chưa xác định ownership và tài nguyên tương ứng, kể cả khi đã thay/xóa URL trong hồ sơ.

## 7. Tình huống lỗi và thử lại

| Tình huống | Hành vi mong muốn |
| --- | --- |
| Chưa đăng nhập/token không hợp lệ | Từ chối API BE, không cấp upload mới |
| Sai purpose hoặc vượt quota | Không cấp chữ ký; thông báo lỗi tương ứng |
| Cấu hình/provider không khả dụng | Không trả thành công giả; giữ avatar hiện tại |
| Upload Cloudinary lỗi/bị hủy | Không complete thành công; lượt pending được xét cleanup sau thời gian an toàn |
| Upload xong nhưng người dùng đóng trang | Avatar cũ giữ nguyên; file chưa gắn được theo dõi để dọn |
| Complete sai owner/hết hạn/ảnh không hợp lệ | Không thay avatar; không tin metadata/URL do FE tự khai |
| Không đọc được metadata tạm thời | Không lưu avatar chưa xác minh; có thể thử lại trong hạn cho phép |
| Database lưu avatar thất bại | Không có thay đổi một phần; avatar cũ giữ nguyên, file mới vẫn được theo dõi |
| Complete đã lưu nhưng FE mất response | FE đọc lại hồ sơ hoặc retry; cùng upload còn gắn đúng hồ sơ trả kết quả hiện tại |
| Complete lại upload đã bị thay/xóa | Không hồi sinh ảnh cũ; trả xung đột trạng thái |
| Hai lần thay avatar đồng thời | Không có liên kết dở dang/ảnh đang dùng bị cleanup; thứ tự commit hợp lệ quyết định trạng thái cuối |
| Cleanup provider lỗi | Retry sau; không rollback avatar mới đã lưu |

Lỗi API BE giữ envelope lỗi chung của ứng dụng; không trả provider secret, token, stack trace hoặc lỗi nội bộ nhạy cảm. Lỗi upload trực tiếp Cloudinary do FE xử lý riêng, không mặc định có envelope của BE.

## 8. Bất biến an toàn

- Chỉ BE giữ API Secret; mọi actor/ownership xác định từ credential đã xác minh.
- Upload và complete là hai bước riêng; chữ ký hợp lệ không chứng minh bytes của file hợp lệ.
- Chữ ký không phải vé dùng một lần. `completeBefore` là hạn hoàn tất của ứng dụng, **không thu hồi chữ ký tại Cloudinary**.
- Chỉ dọn pending sau cửa sổ hiệu lực/replay thực tế của provider cộng buffer đã xác minh; không mặc định đợi hai giờ là đủ.
- Không xóa ảnh đang được dùng, ảnh đang được attach hợp lệ hoặc tài nguyên legacy không rõ ownership.
- Không giữ transaction DB trong lúc gọi mạng Cloudinary; khi lưu phải kiểm tra lại trạng thái để tránh race với cleanup/thay avatar.
- Avatar Public không phù hợp ảnh riêng tư trong chat; các loại media đó cần đặc tả quyền truy cập riêng.

## 9. Tiêu chí nghiệm thu chức năng

- Chọn ảnh → xin chữ ký → upload → complete → tải lại vẫn thấy avatar mới.
- Upload hoàn thành nhưng chưa complete không đổi avatar trong hồ sơ.
- Chỉ đúng chủ sở hữu hoàn tất được lượt upload hợp lệ; ảnh sai chính sách bị từ chối.
- Upload/complete thất bại không làm mất avatar cũ; retry không gắn lại ảnh đã bị thay/xóa.
- Xóa avatar có thể gọi lại an toàn; ảnh đang dùng không bị cleanup khi có thao tác đồng thời.
- Ảnh bị bỏ lại/ảnh cũ được quản lý có đường cleanup và retry; không xóa nhầm tài nguyên legacy.
- Thay/xóa avatar được phản ánh nhất quán ở profile và `/auth/me`.
- FE không nhận Secret và không gửi Bearer token ứng dụng sang Cloudinary.

## 10. Tham số còn cần chốt

Các giá trị dưới đây là **đề xuất**, không khẳng định đã được thực thi:

| Tham số | Đề xuất/trạng thái |
| --- | --- |
| Định dạng | JPEG/PNG/WebP; không SVG/video |
| Dung lượng | Tối đa 2 MB |
| Quota chữ ký | 5 lần/phút và 30 lần/ngày/user |
| Hạn complete | Đề xuất 15 phút; độc lập với hiệu lực chữ ký Cloudinary |
| Giới hạn pixel | Cần chốt và xác minh khả năng thực thi phía provider/BE |
| Thời gian an toàn và lịch cleanup | Cần kiểm chứng provider và thống nhất vận hành |
| Schema/migration và SDK | Duyệt riêng trước triển khai; không tự áp dụng DB remote |
