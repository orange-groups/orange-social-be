# Orange Social — Checklist triển khai chi tiết để duyệt

> **Trạng thái: CHỜ DUYỆT — chưa triển khai.**
>
> Tài liệu này chi tiết hóa `PLAN.md`, tập trung backend theo module → API → hàm → dữ liệu → kiểm thử. Chỉ xuất tài liệu; chưa cho phép tạo file code, cài package, sửa schema hoặc chạy migration. Đường dẫn file, tên hàm và contract mới dưới đây đều là đề xuất.

## Bảng theo dõi triển khai

`[ ]` = chưa nghiệm thu; `[x]` chỉ dùng sau khi có bằng chứng code/test.
Các mục chờ duyệt vẫn chờ duyệt sau khi chuyển định dạng. Không tự triển khai
toàn bộ checklist; mỗi lượt cần xác nhận module/scope. Contract và ví dụ bên
dưới là tham chiếu cho checklist, không phải kết quả thực thi.

| Gói việc | Điều kiện bắt đầu | Tham chiếu |
| --- | --- | --- |
| G0 Nền tảng/DB | Duyệt scope, DB thật và migration | Mục 2–3 |
| G1 Notifications | Cursor và schema target/dedupe được chốt | Mục 6 |
| G2 Friends/Users | G1, lock/unique pair và dữ liệu được xác nhận | Mục 7–8 |
| G3 Profile/Posts | Quan hệ thật, visibility và DTO được chốt | Mục 5, 9 |
| G4 Media/Avatar | SDK/preset/quota/schema được duyệt | Mục 4–5 |
| G5 Mail | Duyệt chuyển provider và sender sandbox | Mục 11 |
| G6 Feed | Posts read thật và contract provider | Mục 10 |
| G7 UI/Nghiệm thu | API từng lát cắt đã có success/failure thật | Mục 13, 16 |

### G0 — Chuẩn bị

- [ ] Hoàn tất phiếu duyệt mục 17; chốt scope tùy chọn, không suy diễn đã duyệt.
- [ ] Audit schema/DDL/dữ liệu thật; lập migration DB-01…DB-04 để review, chưa chạy remote.
- [ ] Implement/test pagination types và encode/decode cursor theo kind/filter/viewer.
- [ ] Kiểm tra envelope/status/auth/UUID/ISO và graph module không vòng import.

### G1 — Notifications (N-01…N-04)

- [ ] Implement repository hỗ trợ caller transaction, dedupe và self suppression.
- [ ] Implement list/count/read/read-all với ownership, cursor và readThrough rõ ràng.
- [ ] Test legacy actor/target, retry, read-all cạnh tranh create, unique và rollback trên DB cô lập.

### G2 — Friends và Users (F-01…F-07, U-01)

- [ ] Implement lockPair/transition và unique pending pair theo quyết định DB đã duyệt.
- [ ] Implement send/accept/reject/cancel/unfriend và notification atomic.
- [ ] Implement list requests/friends, relationship/count và batch relationship cho search.
- [ ] Implement users search allowlist/parameterized/keyset, không trả email/ngày sinh.
- [ ] Test duplicate/chéo/accept-vs-unfriend, sai actor, rollback, wildcard và không N+1.

### G3 — Profile và Posts (P-01…P-03, B-01…B-04)

- [ ] Implement profile read/PATCH allowlist, missing/null, ngày sinh riêng tư và UTC.
- [ ] Implement create/detail/list/delete bài text; actor từ token, groupId null.
- [ ] Dùng chung visibility SQL cho mọi read path; only_me/friends/public đúng quyền.
- [ ] Implement batch/latest reads cho feed và keyset ổn định.
- [ ] Test owner/friend/stranger, soft-delete/unfriend và DTO không lộ private fields.

### G4 — Media và Avatar (M-01, P-04…P-05)

- [ ] Duyệt/cấu hình signed preset, SDK, quota, giới hạn và cửa sổ replay thực tế.
- [ ] Implement reserve/sign/metadata verification với session ownership và timeout.
- [ ] Implement complete/remove avatar atomic; khóa user/session cùng thứ tự, cleanup sau commit.
- [ ] Implement cleanup bounded/lease/retry, không xóa legacy/asset còn được tham chiếu.
- [ ] Test sandbox giới hạn/overwrite/replay và DB integration quota/attach-vs-cleanup.

### G5 — Mail/Resend

- [ ] Duyệt SDK/sender/domain và dựng MailService có logic/test thật trước khi nối auth.
- [ ] Implement template/escaping/timeout/idempotency và mapping lỗi an toàn.
- [ ] Nối recovery, giữ digest/TTL/cooldown/revoke session; thu hồi token nếu gửi lỗi.
- [ ] Test chống enumeration, provider failure, reset hết hạn/dùng lại và sandbox được phép.
- [ ] Chỉ gỡ SMTP sau khi kiểm tra hết consumers và regression pass.

### G6 — Feed (FEED-01)

- [ ] Implement latest/asOf/keyset và cursor bound viewer/mode.
- [ ] Chốt và nối recommendation thật, batch IDs/visibility và session order/dedupe.
- [ ] Implement refill budget, cursor progress và fallback trang đầu; giữa phiên lỗi trả 503.
- [ ] Test nhiều trang, đổi quyền, provider timeout/loop/duplicate và không bỏ ứng viên.

### G7 — UI và nghiệm thu

- [ ] Nối từng API qua client chung; upload ngoài không gửi bearer app sang Cloudinary.
- [ ] Hoàn thành form/profile/avatar/friends/posts/feed/notifications theo mục 13.
- [ ] Test loading/empty/error/success, retry, stale response, cleanup timer/object URL và đa ngôn ngữ.
- [ ] Hoàn thành các mục kiểm thử dưới đây, ghi bằng chứng và giới hạn chưa nghiệm thu.

## 1. Cơ sở thiết kế và các điều chỉnh so với bản thảo trước

Đã đối chiếu code hiện tại:

- Backend NestJS, database thực tế là PostgreSQL + **Drizzle**, không triển khai bằng Prisma.
- Schema nằm ở `orange-social-be/src/database/schema.ts`.
- Guards dùng chung nằm trong `src/common/guards/`; giữ `JwtAuthGuard`, không thêm role/permission framework.
- Auth đã có đăng ký, đăng nhập, refresh, logout, me, forgot/reset password. Không viết lại các API này.
- Profile, friends, posts, feed, notifications, media đã có scaffold; tái sử dụng file hiện có, không scaffold lại.
- `users` dùng `fullName` (tối đa 150 ký tự), không dùng `displayName` như ví dụ API trước.
- `friend_requests` dùng `receiverId`, không dùng `recipientId`. Notifications vẫn dùng `recipientId`.
- Privacy hiện có: `public | friends | only_me`; không đổi `only_me` thành `private`.
- Notifications hiện có `content`, `link`, `isRead`; chưa có target, readAt hoặc deduplicationKey.
- `FRONTEND_URL` là cấu hình chung cho link email, CORS và origin guard.
- Cloudinary được chọn; FE upload trực tiếp với chữ ký BE cấp. Không nhận multipart ảnh qua backend trong luồng chính.

Không coi schema TypeScript là bằng chứng DB remote đã đồng bộ. Trước triển khai phải xác nhận DDL/migration thực tế và dữ liệu hiện có; không tự chạy migration lên DB remote.

## 2. Quy ước API và cấu trúc dùng chung

### 2.1 HTTP

- Route dưới đây chưa thêm `/api/v1`, vì bootstrap hiện chưa đặt global prefix. Không đổi route auth đang chạy.
- Mọi API nghiệp vụ mới yêu cầu `Authorization: Bearer <accessToken>` qua `JwtAuthGuard`.
- Các auth endpoint public/cookie tiếp tục giữ guard và hành vi hiện tại.
- ID của bảng hiện có là UUID; mọi path/body ID phải validate UUID. Ví dụ `userId`, `postId` trong tài liệu là ký hiệu, không phải UUID hợp lệ.
- Timestamps UTC ISO 8601. Các trường không có giá trị trả `null`, không tùy tiện bỏ trường.
- Controller trả domain response; interceptor hiện tại tự bọc, không bọc hai lần.

```json
{
  "success": true,
  "data": {}
}
```

**Mọi output được nêu ở phần API là giá trị bên trong `data`.** `POST` tạo tài nguyên trả 201; POST hành động trả 200 bằng `@HttpCode(200)`. DELETE trong kế hoạch trả 200 cùng kết quả, không dùng 204 có body.

Lỗi giữ envelope hiện có:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Dữ liệu không hợp lệ.",
    "details": null
  }
}
```

- 400: DTO/cursor không hợp lệ; 401: chưa xác thực; 403: không có quyền thao tác.
- 404: tài nguyên không tồn tại hoặc bài viết không được phép xem (tránh lộ dữ liệu).
- 409: xung đột trạng thái; 429: quá hạn mức; 503: dịch vụ ngoài không khả dụng.
- Mã lỗi cụ thể đối chiếu exception filter đang có; không tự đổi toàn bộ mã lỗi auth.

### 2.2 Types response dùng chung

```ts
type UserSummary = {
  id: string;
  username: string;
  fullName: string;
  avatarUrl: string | null;
};

type Page<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
};

type Relationship = {
  status: 'self' | 'none' | 'outgoing_request' | 'incoming_request' | 'friends';
  requestId: string | null;
};
```

`UserSummary` chỉ chuyển sang shared nếu thực sự dùng nhiều module; types nghiệp vụ khác ở module sở hữu. Public DTO không xuất kiểu Drizzle.

### 2.3 Pagination

- Query: `limit?: number` mặc định 10, từ 1 đến 50; `cursor?: string`, giới hạn độ dài và validate sau giải mã.
- Dùng truy vấn keyset, không fetch hết bảng. Sắp xếp xác định bằng thời gian + UUID; lấy `limit + 1` khi áp dụng được.
- Cursor opaque cho FE, có version và loại danh sách/filter. Không chứa secret; giải mã không thay thế kiểm tra quyền.
- Không chấp nhận cursor của danh sách/filter khác; cursor hỏng trả 400.
- File dự kiến: `common/dto/cursor-pagination.dto.ts`, `common/types/page.ts`, `common/utils/cursor.ts`.
- Hàm: `encodeCursor(payload)`, `decodeCursor(value, expectedKind)`; validate từng payload riêng theo feature.
- Không tạo base repository hoặc generic CRUD service.

### 2.4 Quy tắc file

- `dto/`: class validate input và kiểu response; không chứa query DB.
- `types/`: kiểu nội bộ, contract service không gắn HTTP.
- `repositories/`: truy vấn DB phức tạp/tái sử dụng hoặc cần transaction; chỉ tạo khi có lý do nêu dưới đây.
- `controller`: map request → service; `service`: quyền, quy tắc, transaction; `repository`: truy vấn.
- Import `AuthModule` cho module cần guard. Giữ guard xác thực không global để tránh vô tình khóa auth public.
- Không thêm Passport strategy khi hiện tại không dùng Passport.

## 3. Database và migration cần duyệt trước

### DB-01 — Media upload sessions

Thêm bảng đề xuất `media_uploads` để theo dõi upload và dọn rác:

| Trường | Ý nghĩa |
| --- | --- |
| id UUID PK | uploadId do BE tạo |
| owner_id UUID FK users | Chủ sở hữu |
| purpose | avatar; cover là tùy chọn |
| public_id TEXT UNIQUE | Định danh Cloudinary do BE chọn |
| asset_id TEXT nullable UNIQUE | Định danh tài nguyên đã xác minh |
| resource_type | image |
| status | pending, attached, cleanup_pending, deleting, deleted |
| secure_url TEXT nullable | URL đã xác minh, không lấy tùy ý từ FE |
| signature_timestamp | Timestamp ký upload |
| expires_at | Hạn hoàn tất ở ứng dụng, không phải cam kết Cloudinary hết nhận chữ ký |
| created_at, attached_at, updated_at | Theo dõi và xử lý lặp |
| last_cleanup_error nullable | Mã lỗi gọn, không lưu secret/payload nhạy cảm |

Index theo owner + created_at để tính quota; theo status + thời gian để cleanup. `users.avatar_url` vẫn giữ để không phá auth response. Lưu thêm `users.avatar_upload_id` nullable FK để xác định ảnh đang được tham chiếu; ảnh bìa tương tự nếu duyệt.

Ảnh URL cũ chưa có upload record vẫn hiển thị bình thường; không tự xóa tài nguyên cũ không xác định được ownership.

### DB-02 — Pending friendship pair

- Unique hiện tại `(sender_id, receiver_id)` chỉ chặn trùng cùng chiều.
- Thêm unique index pending trên cặp không thứ tự `LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id)`.
- Trước migration: tìm các lời mời pending ngược chiều đã tồn tại, báo nhóm chọn cách giải quyết; không tự xóa dữ liệu.
- Friendship MVP đề xuất lưu **hai hàng đối xứng** `(A,B)` và `(B,A)` trong transaction. Kiểm tra dữ liệu hiện có trước khi áp dụng; nếu đang theo mô hình khác phải chốt lại.

### DB-03 — Notification target và chống trùng

- Giữ `content`, `link`, `isRead`; không thêm `readAt` trong MVP để tránh migration không cần thiết.
- Thêm `target_type`, `target_id` nullable để hỗ trợ record cũ; type là friend_request/user/post, ID UUID khi có.
- Thêm `deduplication_key` nullable và unique index `(recipient_id, deduplication_key)` cho giá trị khác null.
- Đọc record cũ không có target vẫn trả được; FE không điều hướng nếu không có target hợp lệ.
- Không đổi `link` thành nguồn điều hướng tùy ý do client cung cấp. Các notification mới dùng target do BE dựng.

### DB-04 — Index theo truy vấn

- Đánh giá thêm `(created_at, id)` cho bài không bị xóa và `group_id IS NULL`, `(author_id, created_at, id)` cho profile.
- Pagination notification/request cần index thời gian + id phù hợp với user/filter.
- Chỉ thêm index khi truy vấn thực tế cần; không sửa hàng loạt schema ngoài scope.
- Không thêm DDL mới vào `DrizzleService.onModuleInit()`; các thay đổi mới đi qua migration SQL được review. Không tự refactor DDL auth cũ trong task này.

## 4. Module media — Cloudinary signed upload

### 4.1 File dự kiến

Tái sử dụng `media.module.ts`, `media.controller.ts`, `media.service.ts`. Thêm khi triển khai:

- `dto/create-upload-signature.dto.ts`, `dto/upload-signature-response.dto.ts`.
- `types/media.types.ts` cho verified asset, upload session, mục đích.
- `cloudinary.service.ts`: SDK, ký, tra cứu metadata, xóa tài nguyên.
- `repositories/media-upload.repository.ts`: quota, trạng thái và cleanup có điều kiện.
- `media-cleanup.service.ts`: dọn tài nguyên có retry; không đăng ký endpoint cleanup public.
- Tests service/SDK adapter/repository integration.

Dependency mới đề xuất: `cloudinary`. Chưa cài cho tới khi duyệt.

### 4.2 API M-01 — Cấp chữ ký

`POST /media/upload-signature` → **201** vì tạo lượt upload.

Input:

```json
{ "purpose": "avatar" }
```

Output:

```json
{
  "uploadId": "<uuid>",
  "uploadUrl": "https://api.cloudinary.com/v1_1/<cloud-name>/image/upload",
  "apiKey": "<public-api-key>",
  "params": {
    "timestamp": 1794268800,
    "public_id": "orange-social/avatars/<user-id>/<random-uuid>",
    "upload_preset": "avatar_signed",
    "overwrite": false
  },
  "signature": "<signature>",
  "completeBefore": "2026-11-10T08:15:00.000Z",
  "constraints": { "maxBytes": 2097152, "formats": ["jpg", "png", "webp"] }
}
```

`completeBefore` là hạn hoàn tất theo ứng dụng; FE gửi `params` đúng tên key lên Cloudinary cùng file, api_key và signature. Response `constraints` chỉ hướng dẫn FE; storage và BE phải thực thi độc lập.

Hàm và trình tự:

1. `MediaController.createUploadSignature(currentUser, dto)` gọi service.
2. `MediaService.createUploadSignature(userId, purpose): UploadSignatureResponse`:
   - Kiểm tra dịch vụ được cấu hình, purpose được hỗ trợ.
   - `MediaUploadRepository.reserveUpload(userId, purpose, now)` thực hiện transaction: khóa hàng user, kiểm tra quota, tạo pending session. Đề xuất 5 lần/phút và 30 lần/ngày/user; không dùng counter trong RAM khi deploy nhiều instance.
   - Tạo publicId duy nhất do BE chọn, không nhận publicId từ FE tại bước này.
   - `CloudinaryService.signImageUpload(params)` dùng `api_sign_request`; tham số phải giống bộ gửi đi.
3. Không có secret, chữ ký hoặc token trong log. Lỗi cấu hình trả 503; vượt quota trả 429.

### 4.3 Các hàm nội bộ

| Hàm | Nhiệm vụ |
| --- | --- |
| `CloudinaryService.getImage(publicId)` | Gọi API metadata phía server với timeout; trả kiểu đã narrow |
| `CloudinaryService.destroyImage(publicId)` | Xóa đúng tài nguyên đã theo dõi; missing được coi là đã xóa |
| `MediaService.verifyProfileUpload(userId, uploadId, purpose)` | Kiểm tra ownership, hạn, trạng thái; tra cứu đúng publicId đã lưu; kiểm tra image, JPEG/PNG/WebP, <=2 MB, HTTPS URL và assetId |
| `MediaService.attachVerifiedUpload(tx, userId, uploadId, purpose)` | Dùng transaction đã mở bởi profile; khóa/recheck session; chuyển pending → attached, trả metadata |
| `MediaService.scheduleCleanup(tx, uploadId)` | Đánh dấu cleanup_pending, không gọi Cloudinary khi transaction đang mở |
| `MediaCleanupService.cleanupBatch(limit)` | Claim batch nhỏ, kiểm tra không còn tham chiếu rồi xóa; ghi trạng thái/retry |
| `MediaUploadRepository.claimCleanupBatch(limit, now)` | Claim atomic; loại tài nguyên đang được profile tham chiếu |
| `MediaUploadRepository.finishCleanup(id, outcome)` | Mark deleted hoặc lưu lỗi để retry; khôi phục claim hết lease nếu worker chết |

Kết quả xác minh ngoài transaction không thay thế việc recheck session trong transaction. Nếu request complete lặp cho upload đang gắn đúng profile thì trả kết quả hiện tại; nếu đã bị thay thế/xóa thì trả 409, không gắn lại ảnh cũ.

### 4.4 Cloudinary và cleanup

- Signed preset do nhóm tạo: signed-only, định dạng và dung lượng như trên, giới hạn pixel đề xuất tối đa 16 triệu pixel nếu khả thi. Xác minh cấu hình thực tế của preset trước khi bật upload.
- Không ký tham số tùy ý từ client; `overwrite: false`; không hỗ trợ SVG/video/remote URL upload trong UI.
- Chữ ký không ký bytes của file và không phải vé dùng một lần. Cần kiểm thử tham số ngoài bộ ký, khả năng replay và giới hạn thực tế theo SDK/provider trước khi nghiệm thu.
- Đề xuất hết hạn complete sau 15 phút; **không xóa publicId quá sớm khi chữ ký Cloudinary còn có thể được replay**. Chốt mốc cleanup an toàn theo cửa sổ hiệu lực thực tế của nhà cung cấp, cộng buffer; ban đầu đề xuất tối thiểu 2 giờ, phải xác minh trước triển khai.
- Không xóa ảnh bị loại ngay rồi cho phép cùng publicId được replay tạo lại ảnh mồ côi; giữ record theo dõi và dọn lại sau cửa sổ an toàn.
- Cleanup và attach khóa cùng session, dùng trạng thái deleting để ngăn gắn ảnh đang bị xóa. Không giữ DB lock trong network call Cloudinary.
- MVP vận hành cleanup bằng lệnh nội bộ theo lịch được nhóm chạy; Vercel không dùng setInterval làm scheduler đáng tin cậy. Cron tự động chỉ thêm khi có yêu cầu vận hành và xác thực riêng.
- Không triển khai webhook hoặc API media công khai tổng quát trong MVP.

### 4.5 Tests

Quota đồng thời, ownership, purpose sai, file quá lớn/sai format, giả URL/asset, timeout metadata, complete lặp, hai upload thay avatar đồng thời, cleanup cạnh tranh attach, replay sau hạn và xóa ảnh cũ thất bại.

## 5. Module profile

### 5.1 Contract

```ts
type ProfileResponse = UserSummary & {
  bio: string | null;
  coverUrl: string | null;
  friendCount: number;
  relationship: Relationship;
  createdAt: string;
};

type MyProfileResponse = ProfileResponse & { dateOfBirth: string | null };
// dateOfBirth: YYYY-MM-DD; dữ liệu riêng, không trả trên profile người khác.
```

Email tiếp tục lấy từ `/auth/me`; không trả password/hash/tokenVersion/storage secret hoặc upload ID nội bộ trong public profile.

### 5.2 API và hàm

| ID | API | Input | Success | Controller → Service |
| --- | --- | --- | --- | --- |
| P-01 | `GET /profile/me` | Không body | 200 `MyProfileResponse` | `getMe()` → `getMyProfile(userId)` |
| P-02 | `GET /profile/:userId` | UUID path | 200 `ProfileResponse` | `getById()` → `getProfile(viewerId, userId)` |
| P-03 | `PATCH /profile/me` | `UpdateProfileDto` | 200 `MyProfileResponse` | `updateMe()` → `updateProfile(userId, dto)` |
| P-04 | `POST /profile/me/avatar/complete` | `{ "uploadId": "<uuid>" }` | 200 `{ "avatarUrl": "https://..." }` | `completeAvatar()` → `completeAvatarUpload(userId, uploadId)` |
| P-05 | `DELETE /profile/me/avatar` | Không body | 200 `{ "avatarUrl": null }` | `deleteAvatar()` → `removeAvatar(userId)` |

Định nghĩa route `/me` trước `/:userId`. Ảnh bìa là tùy chọn: nếu duyệt thêm API complete/delete cover tương ứng, dùng lại media purpose cover, không nhân đôi nghiệp vụ.

`UpdateProfileDto` ví dụ:

```json
{ "fullName": "Nguyễn Văn A", "bio": "Sinh viên CNTT", "dateOfBirth": "2003-05-20" }
```

- fullName tùy chọn nhưng nếu gửi phải là string trim dài 1–150, không null.
- bio tùy chọn, null để xóa; trim rỗng chuẩn hóa thành null, tối đa 200.
- dateOfBirth tùy chọn, null để xóa; ngày lịch hợp lệ YYYY-MM-DD, không ở tương lai. Lưu/mapping ngày UTC nhất quán vì cột hiện tại là timestamp.
- Body rỗng trả 400. Không nhận username, email, avatarUrl, coverUrl hoặc userId trong PATCH này.

### 5.3 Hàm nội bộ và file

- `ProfileService.getProfile(viewerId, targetId)`: chọn cột công khai, bỏ user soft-delete; gọi `FriendsService.getRelationship` và `countFriends`. Cùng user trả relationship self, không lộ dateOfBirth qua API public.
- `getMyProfile(userId)`: thêm dateOfBirth cho chủ hồ sơ.
- `updateProfile(userId, dto)`: normalize và update allowlist, không `.set(body)` trực tiếp; cập nhật updatedAt.
- `completeAvatarUpload(userId, uploadId)`: verify qua media ngoài transaction; mở transaction, khóa user trước session, recheck và attach; cập nhật avatar URL/upload reference; đánh dấu ảnh cũ cleanup trong cùng transaction. Trả thành công sau commit, cleanup lỗi không đảo hồ sơ đã lưu.
- `removeAvatar(userId)`: khóa user/session cùng thứ tự, set reference/URL null và schedule cleanup; gọi lại vẫn thành công.
- Query profile đơn giản có thể nằm trong service; chưa tạo ProfileRepository chỉ để bọc một query.
- Files mới: `dto/update-profile.dto.ts`, `dto/profile-response.dto.ts`, `dto/complete-profile-image.dto.ts`, tests. Sửa scaffold hiện có và module imports `AuthModule`, `FriendsModule`, `MediaModule`, `DatabaseModule`.
- Tests: cập nhật/null/thiếu trường, ngày sai, private field leak, soft-delete, upload của người khác và đồng bộ `/auth/me` sau thay tên/ảnh.

## 6. Module notifications

Triển khai trước friends để friends sử dụng contract ổn định. Notifications không import Friends/Posts, không tạo vòng phụ thuộc.

### 6.1 Contract

```ts
type NotificationResponse = {
  id: string;
  type: 'friend_request_received' | 'friend_request_accepted';
  actor: UserSummary | null;
  content: string;
  target: { type: 'friend_request' | 'user' | 'post'; id: string } | null;
  isRead: boolean;
  createdAt: string;
};
```

Actor bị xóa thì null; record cũ có type khác cần mapper tương thích, không làm lỗi toàn bộ list. Bổ sung type notification khác khi module phát sinh đã được duyệt.

### 6.2 API

| ID | API | Input | Success | Controller → Service |
| --- | --- | --- | --- | --- |
| N-01 | `GET /notifications` | limit, cursor, unreadOnly boolean mặc định false | 200 `Page<NotificationResponse>` | `list()` → `listForUser(userId, query)` |
| N-02 | `GET /notifications/unread-count` | Không | 200 `{ "unreadCount": 3 }` | `unreadCount()` → `countUnread(userId)` |
| N-03 | `PATCH /notifications/read-all` | Không | 200 `{ "updatedCount": 3, "readThrough": "<ISO>" }` | `readAll()` → `markAllRead(userId)` |
| N-04 | `PATCH /notifications/:notificationId/read` | UUID path | 200 `{ "id": "<uuid>", "isRead": true, "unreadCount": 2 }` | `readOne()` → `markRead(userId, id)` |

Query `unreadOnly` parse rõ string true/false; không dùng Boolean('false'). Count là số tại thời điểm truy vấn, không bảo đảm snapshot tuyệt đối trước notification đồng thời; FE định kỳ đối chiếu lại.

### 6.3 Hàm nội bộ

| Hàm | Nhiệm vụ |
| --- | --- |
| `create(input, tx?)` | Contract export cho module khác: recipientId, actorId nullable, type, content, target, deduplicationKey; không phải HTTP API |
| `createInTransaction(tx, input)` | Insert với transaction caller, chống trùng theo khóa và bỏ qua self-notification; trả `{id, created}` hoặc null nếu self |
| `listForUser(userId, query)` | Filter chủ sở hữu/unread, paginate createdAt + id, map actor an toàn |
| `countUnread(userId)` | Đếm trực tiếp từ isRead, không thêm counter dễ lệch trong MVP |
| `markRead(userId, id)` | Update có điều kiện recipientId; gọi lại giữ đúng trạng thái; không sở hữu trả 404 |
| `markAllRead(userId)` | Chốt thời điểm DB, update unread trước hoặc bằng mốc đó; dùng predicate UPDATE nguyên tử, notification sau đó vẫn chưa đọc |

Tách `NotificationsRepository` vì cần cùng query được dùng với DB/transaction, upsert chống trùng và pagination. Transaction type đặt ở database như contract nội bộ, không xuất qua DTO HTTP.

Files mới: `dto/list-notifications.dto.ts`, `dto/notification-response.dto.ts`, `types/create-notification.types.ts`, `repositories/notifications.repository.ts`, tests. Export `NotificationsService` từ module; không export repository cho module khác gọi trực tiếp.

MVP dùng HTTP + polling FE, chưa triển khai gateway scaffold/realtime. Nếu bổ sung sau, chỉ phát sau commit; lỗi emit không thay đổi thành công nghiệp vụ.

Tests: cùng key chỉ một record, key khác cho hành động mới, self suppression, ownership, lặp mark-read, read-all đồng thời và pagination.

## 7. Module friends

### 7.1 Response types

```ts
type FriendRequestResponse = {
  id: string; senderId: string; receiverId: string;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt: string; updatedAt: string;
};
type FriendRequestItem = { id: string; user: UserSummary; createdAt: string };
type FriendItem = UserSummary & { friendsSince: string };
```

### 7.2 API

| ID | API | Input | Success | Controller → Service |
| --- | --- | --- | --- | --- |
| F-01 | `POST /friends/requests` | `{ "receiverId": "<uuid>" }` | 201 `FriendRequestResponse` | `sendRequest()` → `sendRequest(senderId, receiverId)` |
| F-02 | `GET /friends/requests` | direction incoming/outgoing bắt buộc, limit, cursor | 200 `Page<FriendRequestItem>` | `listRequests()` → `listRequests(userId, query)` |
| F-03 | `POST /friends/requests/:requestId/accept` | UUID path | 200 `{ "requestId": "<uuid>", "status": "accepted", "friend": UserSummary }` | `accept()` → `acceptRequest(userId, requestId)` |
| F-04 | `POST /friends/requests/:requestId/reject` | UUID path | 200 `{ "requestId": "<uuid>", "status": "rejected" }` | `reject()` → `rejectRequest(userId, requestId)` |
| F-05 | `DELETE /friends/requests/:requestId` | UUID path | 200 `{ "requestId": "<uuid>", "status": "cancelled" }` | `cancel()` → `cancelRequest(userId, requestId)` |
| F-06 | `GET /friends` | limit, cursor | 200 `Page<FriendItem>` | `listFriends()` → `listFriends(userId, query)` |
| F-07 | `DELETE /friends/:userId` | UUID path | 200 `{ "userId": "<uuid>", "relationship": "none" }` | `unfriend()` → `removeFriend(userId, targetId)` |

Danh sách requests chỉ trả pending; `user` là người đối diện. Hủy bạn lặp trả none. Gửi trùng/có lời mời ngược/đã là bạn trả 409 kèm thông điệp rõ; không tự accept khi gửi chéo. Request bị chuyển trạng thái khác trả 409; accept lặp khi vẫn là bạn trả kết quả đã accepted, không tạo lại notification. Không hồi sinh quan hệ đã unfriend bằng accept lại request cũ.

### 7.3 Hàm và transaction

- `getRelationship(viewerId, targetId): Relationship`: self, friends, incoming, outgoing, none. Dùng cho profile/users.
- `areFriends(a,b,tx?): boolean`, `countFriends(userId): number`: contract export dùng trong profile/visibility.
- `sendRequest`: chặn self và user soft-delete; transaction khóa hai hàng user theo UUID tăng dần, kiểm tra quan hệ/pending, insert request; gọi `NotificationsService.createInTransaction` cho receiver trong cùng transaction.
- `acceptRequest`: đọc xác định hai bên, khóa hai user theo cùng thứ tự, khóa/recheck request; xác minh người nhận; update pending → accepted; insert hai friendship rows; tạo notification cho sender trong cùng transaction.
- `rejectRequest`, `cancelRequest`: cùng quy tắc khóa, kiểm tra đúng bên và transition pending; không gửi thông báo.
- `removeFriend`: khóa cặp theo thứ tự, xóa cả hai chiều trong transaction; không sửa lịch sử request accepted, không thông báo.
- Không chỉ check bằng SELECT rồi INSERT ngoài transaction. Tất cả đường ghi quan hệ tuân theo cùng thứ tự khóa; unique pair là lớp bảo vệ bổ sung.
- Không giữ network call trong transaction; tạo notification chỉ là ghi DB.

`FriendsRepository` dự kiến có: `lockPair(tx,a,b)`, `findPendingPair`, `findRequestForUpdate`, `insertRequest`, `transitionRequest`, `insertFriendshipPair`, `deleteFriendshipPair`, `listPendingRequests`, `listFriends`, `getRelationship`, `countFriends`. Các hàm nhận tx nội bộ khi thao tác atomic; không public repository cho module khác.

Files mới: DTO create/list/response, `types/friends.types.ts`, `repositories/friends.repository.ts`, tests; module import Auth, Database, Notifications và export FriendsService.

Tests: self, user missing/deleted, gửi trùng/chéo đồng thời, sai người accept/reject/cancel, hai request accept, accept-vs-unfriend, notification rollback khi transaction fail, hai hàng đối xứng và keyset pagination.

## 8. Module users — tìm người để kết bạn

### API U-01

`GET /users?q=nguyen&limit=10&cursor=...` → 200 `Page<UserSummary & { relationship: Relationship }>`.

- q trim 2–100 ký tự; tìm trên fullName/username, không tìm công khai theo email.
- Nếu q rỗng/thiếu trả 400 trong MVP, tránh vô tình mở danh sách toàn bộ tài khoản.
- Sắp xếp ổn định theo createdAt DESC, id DESC; cursor ràng buộc với q đã chuẩn hóa.
- Không trả tài khoản soft-delete, email hoặc ngày sinh. Có thể loại bản thân khỏi kết quả.

Hàm:

- `UsersController.search(query,currentUser)` → `UsersService.searchUsers(viewerId,query)`.
- `searchUsers`: query có limit, escape ký tự wildcard nếu tìm chuỗi literal, join/batch trạng thái quan hệ; không gọi getRelationship từng user gây N+1.
- `FriendsService.getRelationships(viewerId, targetIds)` bổ sung batch contract, phục vụ search.
- DTO: `search-users.dto.ts`, `user-search-response.dto.ts`; chỉ tách repository khi query join/batch đủ phức tạp.
- Tests: q sai, case-insensitive, SQL injection/wildcard, không lộ private fields, quan hệ đúng, pagination.

## 9. Module posts

### 9.1 Contract

```ts
type PostResponse = {
  id: string;
  author: UserSummary;
  content: string | null; // tương thích record cũ/media; bài text mới bắt buộc có content
  privacy: 'public' | 'friends' | 'only_me';
  reactionCount: number;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
  permissions: { canEdit: boolean; canDelete: boolean };
};
```

MVP tạo bài cá nhân `groupId = null`; loại bài group khỏi các read path mới cho đến khi có kiểm tra membership. Không tự thêm hỗ trợ group chỉ vì schema có cột.

### 9.2 API

| ID | API | Input | Success | Controller → Service |
| --- | --- | --- | --- | --- |
| B-01 | `POST /posts` | content bắt buộc, privacy tùy chọn mặc định public | 201 `PostResponse` | `create()` → `createTextPost(userId,dto)` |
| B-02 | `GET /posts/:postId` | UUID path | 200 `PostResponse` | `getOne()` → `getVisiblePost(viewerId,postId)` |
| B-03 | `GET /posts?authorId=<uuid>` | authorId bắt buộc, limit, cursor | 200 `Page<PostResponse>` | `listByAuthor()` → `listVisibleByAuthor(viewerId,authorId,query)` |
| B-04 | `DELETE /posts/:postId` | UUID path | 200 `{ "id": "<uuid>", "deleted": true }` | `remove()` → `deleteOwnPost(userId,postId)` |
| B-05 tùy chọn | `PATCH /posts/:postId` | content và/hoặc privacy | 200 `PostResponse` | `update()` → `updateOwnPost(userId,postId,dto)` |

**Điều chỉnh route so với bản thảo:** danh sách bài profile thuộc Posts (`GET /posts?authorId=...`), không đặt trong ProfileController, tránh để profile sở hữu query bài viết.

Input tạo ví dụ:

```json
{ "content": "Xin chào mọi người!", "privacy": "friends" }
```

Validate content string sau trim 1–5.000 ký tự, giữ xuống dòng bên trong; không nhận authorId/groupId/media/count do client tự khai. Privacy phải dùng enum hiện có. Bài `friends` cho tác giả và bạn bè; `only_me` chỉ tác giả; `public` cho user đã đăng nhập trong API MVP.

### 9.3 Hàm và query ownership

- `createTextPost`: xác định author từ token, insert, map author an toàn.
- `getVisiblePost`: áp dụng quyền ở SQL cùng điều kiện bài/tác giả chưa xóa, groupId null; thiếu quyền trả 404.
- `listVisibleByAuthor`: cùng predicate quyền, keyset createdAt + id; profile user không tồn tại trả 404.
- `deleteOwnPost`: update có điều kiện authorId + deletedAt null; soft-delete. Retry bởi chính tác giả trả deleted true; người khác không được xóa dù biết ID.
- `updateOwnPost` tùy chọn: allowlist, ownership predicate trong UPDATE; không sửa thời gian tạo.
- `PostsRepository.buildVisibilityPredicate(viewerId)`: một nguồn SQL predicate cho public/friends/only_me, dùng EXISTS với friendship, không query N+1.
- `listVisibleByIds(viewerId, ids)`: lấy nhiều bài theo quyền, map kết quả về thứ tự ứng viên, bỏ bài mất quyền; export qua PostsService cho feed.
- `listLatestVisible(viewerId, page)`: truy vấn keyset cho feed fallback; không export repository cho feed.
- `toPostResponse(record, viewerId)`: whitelist output, tính permissions; UI permissions không thay thế kiểm tra server.

Files: DTO create/list/response và update nếu duyệt; `types/post.types.ts`; `repositories/posts.repository.ts` để dùng chung predicate giữa detail/profile/feed. Không import FeedModule vào PostsModule.

Tests: content rỗng/quá dài, ba privacy, bạn bè vs người lạ, unfriending làm mất quyền ngay, owner/nonowner, soft-delete, group bị loại, SQL paging, batch lấy theo IDs giữ thứ tự và không lộ hash/email.

## 10. Module feed và contract gợi ý

Hiện chưa thấy module gợi ý riêng trong danh sách module. **Không tự bịa endpoint hoặc giả định có hệ thống AI đang hoạt động.** Thiết kế adapter để tích hợp contract của thành viên phụ trách sau khi duyệt.

### API FEED-01

`GET /feed?limit=10&cursor=...` → 200 `Page<PostResponse>`.

Viewer lấy từ token. Không nhận userId để đọc feed người khác.

### File và hàm

- Tái sử dụng feed controller/module/service.
- `dto/feed-query.dto.ts`, `types/recommendation-provider.ts`, `utils/feed-cursor.ts`.
- `FeedController.list()` → `FeedService.getFeed(viewerId,query)`.
- `RecommendationProvider.getCandidates({ viewerId, limit, cursor, session })` là **contract nội bộ chờ thống nhất**, trả `{ postIds, nextCursor, hasMore, session }`; candidate IDs phải được validate và giới hạn batch.
- `LatestPostsProvider` hoặc nhánh latest trong service: nguồn dự phòng thật từ PostsService, không phải dữ liệu giả.
- `FeedService.getRecommendedPage`: lấy ứng viên theo thứ tự, loại trùng, gọi batch `PostsService.listVisibleByIds`, refill có giới hạn để bù bài bị lọc.
- `FeedService.getLatestPage`: gọi `PostsService.listLatestVisible`; chốt `asOf` từ trang đầu và dùng `(createdAt,id)` ổn định.
- `encodeFeedCursor`, `decodeFeedCursor`: payload gồm version, viewer binding, mode latest/recommended, session/asOf và vị trí nguồn. Validate mode, version, thời gian, ID, kích thước.

### Quy tắc ổn định

- Adapter gợi ý phải có session/thứ tự cố định và cursor tăng tiến; chốt cách chống trùng xuyên trang ở nguồn, không chỉ dùng Set trong một request.
- Feed kiểm tra quyền **sau gợi ý**, mọi lần đọc; không tin module gợi ý là bộ lọc quyền.
- Đề xuất tối đa 3 batch refill/request; nếu hết budget mà nguồn chưa hết thì có thể trả ít bài nhưng vẫn có nextCursor. Cursor tiến qua phần ứng viên đã duyệt, không bỏ những ứng viên hợp lệ chưa trả.
- Provider trả cursor không tiến phải phát hiện để tránh vòng lặp; cùng session không trả lại postIds đã duyệt theo contract.
- Nếu gợi ý lỗi ngay trang đầu: chọn latest, cursor khóa mode latest cho các trang sau.
- Nếu lỗi giữa phiên recommended: trả 503 để FE retry/refresh; **không âm thầm đổi mode** vì dễ trùng hoặc bỏ bài.
- Nếu provider chưa có, chỉ chạy latest và ghi đúng giới hạn trong báo cáo; chưa đạt yêu cầu “feed từ module gợi ý” cho tới khi adapter thật được tích hợp.
- Không tạo public HTTP API recommendations chỉ để feed nội bộ gọi qua mạng.

Tests: stable paging, provider trùng/mất quyền/bài xóa, refill budget, cursor malformed/khác viewer, provider loop/timeout, fallback trang đầu, lỗi giữa phiên, đổi quyền sau trang đầu.

## 11. Mail/Resend và auth hiện có

### Phạm vi file

- Thêm module nhỏ `src/modules/mail/` với `mail.module.ts`, `mail.service.ts`, `types/mail.types.ts`, tests. Đây là tích hợp dùng lại, không có controller gửi email public.
- AuthModule import MailModule; PasswordRecoveryService gọi MailService thay cho nodemailer.
- Đề xuất thêm package `resend`; chưa gỡ nodemailer cho đến khi xác nhận không còn nơi dùng và test tương thích.
- Không sửa cơ chế issueTokens, cookie, tokenVersion hoặc refresh trong task email.

### API giữ nguyên

| API | Input | Success |
| --- | --- | --- |
| `POST /auth/forgot-password` | `{ "email": "user@example.com" }` | 200 `{ "message": "Nếu email đã đăng ký, bạn sẽ nhận được link đặt lại mật khẩu." }` |
| `POST /auth/reset-password` | `{ "token": "<64 lowercase hex>", "newPassword": "<12–72 ký tự, <=72 byte>" }` | 200 `{ "message": "Đặt lại mật khẩu thành công." }` |

### Hàm

- `MailService.sendPasswordReset({ to, resetUrl, requestId })`: dựng text/HTML từ template nội bộ; dữ liệu được escape; trả `{providerMessageId}`. Không trả email provider ID/token qua API auth.
- `MailService.sendTransactionalEmail(input)` private: kiểm tra config, gọi Resend với timeout, kiểm tra cả lỗi HTTP/SDK trả về; retry nếu có phải dùng idempotency key ổn định trong cùng lần gửi.
- `PasswordRecoveryService.forgotPassword(email)`: giữ normalize, cooldown Redis, token random 32 byte, hash token key, TTL 15 phút, tạo URL từ FRONTEND_URL; gọi mail thay transport.sendMail.
- Khi gửi thất bại, thu hồi reset token vừa tạo. Không log reset URL/token và không để provider error lọt ra client.
- Chống enumeration: thành công trả cùng thông báo cho email có/không tồn tại; lỗi gửi riêng của một địa chỉ cũng không trả thông điệp tiết lộ. Lỗi hạ tầng kiểm tra trước tra cứu tài khoản có thể trả 503 chung. Log nội bộ đã che dữ liệu; timing vẫn là giới hạn cần đánh giá và có rate limit.
- `resetPassword`: giữ kiểm tra token dùng một lần, hash mật khẩu, tăng tokenVersion và xóa refreshTokenHash. Giữ giới hạn hiện tại: nếu DB ghi thất bại sau consume token, người dùng phải xin link mới.

Config mới: `RESEND_API_KEY`, `MAIL_FROM`, `FRONTEND_URL`; Redis giữ nguyên. Sau khi chuyển xong mới bỏ tài liệu/config SMTP không còn dùng. Người gửi phải được Resend cho phép; kiểm tra domain/tài khoản thử nghiệm.

Tests: Resend success/error/timeout, unknown email phản hồi chung, token cleanup, idempotency, token hết hạn/dùng lại, session revocation; unit test không gửi email thật.

## 12. Bản đồ phụ thuộc module

```text
Auth → Database, Mail
Media → Auth, Database, Cloudinary integration
Notifications → Auth, Database
Friends → Auth, Database, Notifications
Users → Auth, Database, Friends
Profile → Auth, Database, Friends, Media
Posts → Auth, Database
Feed → Auth, Posts, RecommendationProvider (khi có contract thật)
```

Posts dùng SQL visibility qua repository của chính nó và bảng friendship, không gọi ngược Profile/Feed. Friend nghiệp vụ vẫn thuộc FriendsService; đọc membership trong predicate SQL để tránh N+1 không chuyển quyền ghi sang posts.

`tx` nội bộ được truyền qua contract rõ ràng tới Notifications/Media khi cần atomic; không để module khác thao tác trực tiếp repository của chúng. Không dùng forwardRef để che vòng phụ thuộc.

## 13. FE cần tích hợp sau khi BE được duyệt

Chưa tạo file FE trong giai đoạn duyệt này. Cấu trúc hiện tại có auth/feed/landing/social; khi triển khai phải đọc code trước khi chọn giữ hay tách feature, không di chuyển hàng loạt.

| Luồng | API/hàm FE dự kiến | Yêu cầu |
| --- | --- | --- |
| Profile | `getMyProfile`, `getProfile`, `updateProfile`; `useProfile`, `useUpdateProfile` | Form fullName/bio/ngày sinh riêng; giữ input khi lỗi; đồng bộ auth user/header |
| Avatar | `requestUploadSignature`, `uploadImageToCloudinary`, `completeAvatarUpload`, `removeAvatar`; `useAvatarUpload` | Validate sơ bộ, progress nếu dùng transport hỗ trợ, cancel, preview cleanup; gửi chính xác params ký; không lưu URL upload trực tiếp vào profile |
| Bạn bè | `sendFriendRequest`, `acceptFriendRequest`, `rejectFriendRequest`, `cancelFriendRequest`, `getFriendRequests`, `getFriends`, `removeFriend`; `useFriendRelationship` | Trạng thái hai chiều đúng; reload sau mutation; xử lý 409 bằng tải lại |
| Tìm người | `searchUsers`; `useUserSearch` | Debounce/cancel request cũ; không tìm theo email công khai |
| Bài text | `createPost`, `getPost`, `getProfilePosts`, `deletePost`; `useCreatePost` | Giữ draft khi lỗi, tránh bấm lặp; permissions chỉ phục vụ hiển thị |
| Feed | `getFeedPage`; `useInfiniteFeed` | Gộp theo ID, cursor tuần tự, retry, reset session khi refresh/đổi tài khoản; chống stale response |
| Thông báo | `getNotifications`, `getUnreadCount`, `markNotificationRead`, `markAllNotificationsRead`; `useNotifications` | Poll đề xuất 30–60 giây khi tab hoạt động; không poll khi logout; cleanup timer; resync khi focus |

FE hiện chưa có TanStack Query trong package đã khảo sát: tái sử dụng hooks/client hiện tại, không tự thêm dependency. API request đi qua client dùng chung; upload Cloudinary là request ngoài có chủ đích, không gửi Authorization bearer của app sang Cloudinary.

## 14. Danh sách thay đổi cấu hình và dependency chờ duyệt

| Mục | Đề xuất |
| --- | --- |
| Cloudinary | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_AVATAR_UPLOAD_PRESET` |
| Resend | `RESEND_API_KEY`, `MAIL_FROM` |
| URL FE | Giữ một `FRONTEND_URL`; local .env.development, production hosting env/.env.production |
| Redis | Giữ Upstash config hiện có cho recovery; upload quota ưu tiên DB transaction để giảm hạ tầng mới |
| Package | Thêm cloudinary/resend sau duyệt; gỡ nodemailer chỉ khi không còn sử dụng |
| Migration | Media uploads + avatar reference, unordered pending pair, notification target/dedupe, index cần thiết |
| Cleanup | Lệnh nội bộ theo lịch, batch giới hạn; tự động hóa cron là tùy chọn riêng |

Không đọc/ghi secret vào Markdown, không commit file env thật. Production dùng HTTPS; khả năng cookie cross-site giữa domain FE/BE phải kiểm tra với cấu hình SameSite hiện tại, không tự đổi cookie/CORS ngoài scope.

## 15. Thứ tự thực hiện sau khi được duyệt

- [ ] Chốt contract và trạng thái DB thật; duyệt migration, package, quota và preset Cloudinary.
- [ ] Tạo type/pagination helpers cần dùng thực tế và tests; không tạo skeleton trống.
- [ ] Hoàn thành Notifications persistence/service/API.
- [ ] Hoàn thành Friends/search users và notification cùng transaction.
- [ ] Hoàn thành Profile text/private fields và Posts + visibility.
- [ ] Hoàn thành Media signed upload/complete avatar/cleanup và test sandbox.
- [ ] Sau duyệt chuyển Resend, giữ auth contract và test sandbox email.
- [ ] Hoàn thành Feed latest/contract gợi ý thật/paging ổn định.
- [ ] Tích hợp FE theo từng luồng và chỉnh UI phục vụ demo.
- [ ] Kiểm thử tích hợp, cập nhật OpenAPI/API docs/env example; kiểm tra Swagger dependency trước khi đề xuất package.

Mỗi bước là thay đổi nhỏ có diff và test, không triển khai toàn bộ một lượt. Migration phải xin phép riêng trước khi chạy vào DB remote.

## 16. Checklist kiểm thử và nghiệm thu

- [ ] Chạy BE: `npm run build`, `npm test -- --runInBand`, `npm run test:e2e -- --runInBand`.
- [ ] Chạy `npx eslint <các-file-thay-đổi>`; không --fix toàn repo hoặc sửa user work ngoài scope.
- [ ] Chạy FE build/lint và locale check khi thay chuỗi đa ngôn ngữ.
- [ ] Chạy DB integration riêng: rollback, khóa friends, unique pair, complete-vs-cleanup và cursor nhiều trang; không chỉ mock.
- [ ] Chạy contract tests: status/envelope một lớp, UUID/query validation, private fields và missing auth 401.
- [ ] Chạy sandbox Cloudinary/Resend được phép: file sai/oversize, timeout/rate limit; unit tests không gọi production.
- [ ] Chạy demo A sửa profile/avatar → đăng bài → gửi B → B chấp nhận → thông báo → cuộn feed → sai quyền.
- [ ] Xác minh auth API và công việc chưa commit của người dùng không bị ghi đè; ghi bằng chứng nghiệm thu.

## 17. Phiếu duyệt trước khi viết code

- [ ] Duyệt phạm vi backend và thứ tự module ở mục 15.
- [ ] Duyệt tên field `fullName`, `receiverId`, `privacy`, `isRead` theo schema hiện có (thay các ví dụ cũ).
- [ ] Duyệt ngày sinh chỉ xuất hiện ở hồ sơ bản thân; không sửa email/username/mật khẩu qua profile.
- [ ] Duyệt privacy public/friends/only_me và loại bài group khỏi read path mới.
- [ ] Duyệt Cloudinary signed upload, avatar 2 MB, JPEG/PNG/WebP, quota 5/phút + 30/ngày là đề xuất ban đầu.
- [ ] Duyệt upload session DB, avatar reference, cleanup và cơ chế vận hành trước deploy.
- [ ] Duyệt friendship lưu hai chiều, khóa cặp và unordered pending unique index; xác nhận dữ liệu hiện có.
- [ ] Duyệt notification polling MVP, ghi cùng transaction, chưa realtime.
- [ ] Duyệt Resend và hai package đề xuất; xác nhận tài khoản/domain.
- [ ] Chốt người cung cấp module gợi ý và contract session/cursor; latest chỉ là fallback hoặc giai đoạn tạm.
- [ ] Chọn có làm ảnh bìa/sửa bài trong lượt này không (mặc định chưa làm).
- [ ] Duyệt tạo file code sau khi đọc tài liệu; chưa chạy migration remote khi chưa có xác nhận riêng.

**Cho tới khi nhận được duyệt, chỉ cập nhật tài liệu theo góp ý; không tạo các file triển khai được liệt kê ở trên.**
