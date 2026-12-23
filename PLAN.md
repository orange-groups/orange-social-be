# Checklist tổng thể Orange Social — phạm vi đồ án môn học

## Theo dõi triển khai

`[ ]` là chưa nghiệm thu, không khẳng định chưa có code. Chỉ đổi sang `[x]`
khi có commit, kết quả kiểm tra và bằng chứng phù hợp. Không đánh dấu hoàn tất
vì route/DTO đã tồn tại hoặc unit mock đã pass. Các mục bên dưới là kế hoạch,
không tự cấp phép cài package, đổi provider hoặc chạy migration remote.

### C0 — Khảo sát và duyệt đầu vào

- [ ] Đối chiếu code/schema/API/FE client, phân biệt chức năng thật với scaffold trả 501.
- [ ] Chốt deadline, người phụ trách, phạm vi bắt buộc và tùy chọn.
- [ ] Chốt profile editable/private fields và privacy hiện có; giữ contract đang chạy.
- [ ] Xác nhận DB thật và quy trình migration; duyệt schema/index/data conflict trước khi áp dụng.
- [ ] Duyệt Cloudinary, preset/quota/sandbox và chuyển SMTP sang Resend như đề xuất; chưa duyệt thì giữ provider hiện tại.
- [ ] Chốt owner và contract recommendation session/cursor; không bịa endpoint.

### C1 — Nền tảng và nghiệp vụ

- [ ] Hoàn thành cursor helpers, validation, envelope và kiểm tra auth cho API mới.
- [ ] Hoàn thành notifications persistence/read/unread, legacy mapping và transaction contract.
- [ ] Hoàn thành vòng đời friends, lock/unique pair và notification cùng transaction.
- [ ] Hoàn thành tìm người dùng và batch relationship, không lộ dữ liệu riêng.
- [ ] Hoàn thành profile text/private fields và đồng bộ `/auth/me`.
- [ ] Hoàn thành create/detail/author-list/delete bài text và visibility dùng chung.
- [ ] Hoàn thành signed upload, verify/attach avatar, quota và cleanup an toàn.
- [ ] Sau duyệt, tích hợp MailService/Resend; giữ token/cooldown/revoke session và chống enumeration.
- [ ] Hoàn thành feed latest/pagination ổn định; ghi rõ đây chưa phải recommendation.
- [ ] Tích hợp recommendation thật, visibility recheck, refill giới hạn và fallback đúng phiên.

### C2 — Tích hợp UI

- [ ] Nối profile/ảnh đại diện vào API thật, giữ form và ảnh cũ khi request lỗi.
- [ ] Nối friends/search/notifications; đồng bộ trạng thái, count và polling cleanup.
- [ ] Nối post composer/detail/delete; giữ draft khi lỗi và tránh submit lặp.
- [ ] Hoàn thành infinite scroll: cursor tuần tự, dedupe, retry và chống stale response khi đổi tài khoản.
- [ ] Đồng bộ header/avatar và loading/empty/error/success; kiểm tra responsive/accessibility.
- [ ] Chỉ bổ sung realtime/cover/edit-post khi được chốt scope riêng.

### C3 — Kiểm thử và bàn giao

- [ ] Chạy kiểm tra BE/UI có trong package.json và ghi lệnh/kết quả thực tế.
- [ ] Chạy DB integration cho concurrency/unique/rollback; không coi mock là bằng chứng DB.
- [ ] Kiểm thử sandbox ảnh/email đã được phép, không dùng tài khoản production trong unit test.
- [ ] Chạy kịch bản demo A/B và sai quyền ở mục 12; không chiếu token/secret.
- [ ] Cập nhật tài liệu API/env example, giới hạn còn lại và checklist từng module.
- [ ] Ghi commit/người thực hiện/bằng chứng nghiệm thu; chỉ commit/push khi được yêu cầu.

Chi tiết API/hàm: [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
Checklist theo module đã track: [docs/modules/README.md](docs/modules/README.md).
Các phần tiếp theo giữ mô tả phạm vi, ràng buộc và tiêu chí tham chiếu cho từng mục.

## 1. Mục tiêu và giới hạn

Hoàn thiện các luồng sử dụng chính của mạng xã hội: cập nhật hồ sơ, kết bạn, đăng bài text, xem bảng tin và nhận thông báo. Ưu tiên luồng chạy hoàn chỉnh, phân quyền đúng và demo ổn định hơn số lượng tính năng.

**Đính chính:** mục “cập nhật bio” trong ghi chú được hiểu là **cập nhật profile**, không chỉ chỉnh sửa đoạn giới thiệu.

Đây là kế hoạch đề xuất, chưa xác nhận tính năng nào đã triển khai. Trước khi viết code phải đối chiếu API, schema và module hiện có; không thay đổi hợp đồng đang chạy một cách ngầm định.

Không mở rộng sang microservices, message broker, machine learning, video hoặc thiết kế lại toàn bộ ứng dụng.

## 2. Tổng quan phạm vi

| Hạng mục | Phạm vi bắt buộc | Phần có thể làm sau |
| --- | --- | --- |
| Lưu trữ ảnh | Tích hợp dịch vụ, upload avatar | Ảnh bìa nếu chưa có, ảnh bài viết |
| Email | Chuyển cơ chế gửi hiện có sang Resend | Queue, thống kê email |
| Profile | Xem và sửa thông tin hồ sơ được cho phép | Trường hồ sơ nâng cao |
| Kết bạn | Gửi, hủy, chấp nhận, từ chối, danh sách, hủy kết bạn | Gợi ý bạn bè, nhóm bạn |
| Bài viết | Đăng text, xem, xóa bài của mình | Sửa bài nếu thiếu thời gian, media |
| News feed | Tích hợp module gợi ý, phân trang, infinite scroll | Xếp hạng nâng cao |
| Thông báo | Lưu DB, danh sách, chưa đọc/đã đọc, gọi qua service | Realtime nếu chưa có hạ tầng |
| Giao diện | Nhất quán các màn hình phục vụ luồng chính | Redesign toàn bộ, animation |

## 3. Lưu trữ ảnh

### Phạm vi

- Dũng phụ trách đăng ký dịch vụ và bàn giao cấu hình bằng kênh riêng.
- Lựa chọn dịch vụ sau khi kiểm tra điều kiện tài khoản, hạn mức và cách triển khai; Cloudinary là một phương án để cân nhắc.
- FE upload trực tiếp lên dịch vụ bằng signed upload; backend cấp chữ ký và xác minh tài nguyên trong module media hoặc phần tích hợp hiện có. Không chuyển file ảnh qua backend Vercel.
- Ưu tiên avatar; ảnh bìa làm nếu profile hiện tại đã hỗ trợ hoặc nhóm chốt là bắt buộc.
- Lưu URL và định danh tài nguyên bên nhà cung cấp để phục vụ thay/xóa ảnh.
- Secret chỉ nằm ở backend, không đưa vào frontend hoặc Git.

### Luồng

1. Người dùng chọn ảnh trên FE.
2. FE kiểm tra sơ bộ loại file, kích thước và hiển thị preview.
3. FE yêu cầu BE cấp thông tin/chữ ký upload. BE xác thực, kiểm tra quyền và quota, tạo lượt upload gắn với user và mục đích avatar/ảnh bìa.
4. BE quyết định định danh, đường dẫn và các tham số được ký; FE upload trực tiếp lên storage bằng thông tin được cấp.
5. FE gửi định danh tài nguyên/lượt upload về BE để yêu cầu cập nhật hồ sơ, không gửi URL tùy ý làm nguồn tin cậy.
6. BE đối chiếu lượt upload và metadata thực tế từ nhà cung cấp: đúng tài khoản storage, chủ sở hữu, mục đích, loại và dung lượng file. Chỉ sau khi hợp lệ mới cập nhật tham chiếu ảnh trong DB.
7. FE hiển thị hồ sơ mới.

Upload thành công không đồng nghĩa cập nhật DB chắc chắn thành công: cần xử lý dọn ảnh mới bị bỏ lại khi cập nhật thất bại. Chỉ xử lý xóa ảnh cũ sau khi hồ sơ đã tham chiếu ảnh mới thành công.

### Chống lạm dụng và giới hạn

- Không dùng unsigned upload preset công khai không được kiểm soát. API secret chỉ ở BE; cloud name/API key công khai không thay thế chữ ký hoặc quyền truy cập.
- Giới hạn thực thi ở storage và kiểm tra lại khi hoàn tất ở BE, không chỉ kiểm tra FE: đề xuất JPEG/PNG/WebP, tối đa 2 MB; không SVG. Giới hạn kích thước pixel nếu nhà cung cấp hỗ trợ.
- Chốt cấu hình theo khả năng thực tế của dịch vụ: chữ ký không mặc nhiên bảo đảm mọi giới hạn file; dùng preset/policy được bảo vệ và kiểm tra metadata phía server.
- Không ký nguyên bộ tham số FE gửi; không cho FE chọn tài nguyên người khác để ghi đè hoặc xóa.
- Rate limit cấp chữ ký theo user, đề xuất 5 lần/phút, kèm quota upload theo ngày và giới hạn tổng tài khoản; chốt giá trị theo hạn mức dịch vụ.
- Giới hạn thời gian hiệu lực theo cơ chế nhà cung cấp. Không giả định chữ ký là vé dùng một lần: đánh dấu hoàn tất lượt upload một cách atomic để tránh gắn lại tài nguyên, nhưng vẫn phải kiểm soát khả năng upload lại tại storage.
- Không cho dùng tài nguyên của user khác, lượt upload hết hạn hoặc sai mục đích để cập nhật profile. Chỉ lưu URL chuẩn được xác minh/tạo từ metadata nhà cung cấp.
- Có tác vụ hoặc quy trình dọn ảnh upload không được gắn vào profile sau khoảng thời gian đã chốt; dọn ảnh cũ sau khi thay thành công. Việc dọn chỉ nhắm vào tài nguyên được hệ thống theo dõi và chưa được tham chiếu.
- Bật theo dõi dung lượng, cảnh báo quota/chi phí nếu nhà cung cấp hỗ trợ. Không coi signed upload là cơ chế chống tiêu quota tuyệt đối.
- Giữ phạm vi đồ án: signed upload, kiểm tra tài nguyên khi hoàn tất, rate limit, giới hạn storage và dọn ảnh; chưa cần hệ thống xử lý media phân tán.

### Contract backend cần có

- API yêu cầu signed upload: nhận mục đích upload; trả định danh lượt upload, URL upload, tham số được ký và thông tin thời hạn theo nhà cung cấp.
- API hoàn tất/cập nhật ảnh profile: nhận định danh lượt upload và tài nguyên; BE tự xác minh rồi trả URL ảnh hồ sơ đã cập nhật.
- API xóa ảnh profile: kiểm tra chủ sở hữu, cập nhật hồ sơ và xử lý xóa tài nguyên phù hợp.
- Route và DTO cụ thể sẽ chốt theo contract hiện tại; không giữ phương án multipart qua BE làm luồng chính.

### Nghiệm thu

- Đổi avatar và tải lại trang vẫn thấy ảnh mới.
- File không hợp lệ bị từ chối; lỗi upload không làm mất avatar cũ.
- Không thể đổi ảnh của người khác.
- FE có trạng thái đang tải/lỗi và giải phóng object URL dùng cho preview.
- Không thể dùng URL tùy ý, tài nguyên user khác, lượt upload sai mục đích hoặc chưa xác minh để thay avatar.
- Xin chữ ký vượt hạn mức bị từ chối; file vượt giới hạn bị chặn; hoàn tất lặp không gây cập nhật sai hoặc xóa nhầm ảnh đang dùng.
- Có kiểm tra dọn ảnh upload bỏ lại; mock storage trong test tự động, kiểm thử tích hợp riêng bằng tài khoản thử nghiệm.

## 4. Chuyển email sang Resend

### Phạm vi

- Kiểm tra cơ chế gửi email đang dùng và các luồng đang gọi nó.
- Thay phần gửi email bằng Resend, giữ nguyên nghiệp vụ xác thực nếu không có yêu cầu thay đổi.
- Ưu tiên luồng quên mật khẩu; xác thực email đăng ký chỉ đưa vào nếu thuộc yêu cầu hiện tại.
- Auth quản lý mã/token, thời hạn, số lần thử; phần mail chỉ dựng nội dung và gửi.
- Chuẩn bị API key, người gửi và xác minh domain/tài khoản theo điều kiện của dịch vụ.

### Xử lý bắt buộc

- Có timeout và phản hồi hợp lý khi gửi thất bại.
- Giới hạn gửi lại, mã hết hạn và mã đã sử dụng.
- Không tiết lộ email có tài khoản hay không qua phản hồi quên mật khẩu.
- Không log mã, token hoặc API key.

### Nghiệm thu

Nhận được email trong luồng thật, dùng được mã/link, từ chối mã hết hạn hoặc dùng lại. Unit test mock dịch vụ ngoài, không phụ thuộc tài khoản production.

## 5. Cập nhật profile

### Mục tiêu

Người dùng xem và cập nhật hồ sơ cá nhân, không giới hạn ở bio.

### Bước chốt phạm vi trước triển khai

Kiểm kê các trường trong schema và API hiện tại, lập danh sách trường được xem và được sửa. Các trường dưới đây là ứng viên, **không mặc định là schema đã có**:

| Nhóm | Đề xuất |
| --- | --- |
| Tên hiển thị | Xem và sửa nếu hợp đồng hiện có cho phép |
| Giới thiệu/bio | Xem, sửa, xóa nội dung |
| Avatar | Thay qua luồng upload ảnh |
| Ảnh bìa | Làm nếu được chốt trong phạm vi |
| Thông tin cá nhân khác | Chỉ dùng trường đã có và thống nhất mức độ công khai |
| Email, mật khẩu, định danh đăng nhập | Không sửa chung trong form profile; giữ luồng tài khoản/xác thực riêng |

### Nghiệp vụ

- Chỉ chủ hồ sơ được cập nhật.
- Backend lấy danh tính từ phiên đăng nhập; không tin user ID tự khai trong body.
- DTO chỉ cho phép các trường được sửa, tránh cập nhật hàng loạt trường nhạy cảm.
- Kiểm tra độ dài, định dạng và nullability theo từng trường.
- Phân biệt trường không gửi với trường được gửi rỗng để xóa.
- Bio là plain text; đề xuất giới hạn 200 ký tự, cần thống nhất FE/BE.
- Dữ liệu công khai trên trang cá nhân phải được tách khỏi dữ liệu riêng của chủ tài khoản.

### FE

- Hiển thị hồ sơ bản thân và hồ sơ người khác theo quyền.
- Form được điền dữ liệu hiện tại, có Lưu/Hủy và báo lỗi theo trường.
- Không mất nội dung đang nhập khi lưu thất bại.
- Cập nhật các vị trí đang hiển thị tên/avatar sau khi lưu, tránh dữ liệu cũ ở header hoặc trang cá nhân.
- Nếu tên/avatar đang được nhúng trong dữ liệu bài viết đã tải, xác định cách đồng bộ hoặc tải lại dữ liệu liên quan.

### Nghiệm thu

- Sửa các trường đã chốt, tải lại trang vẫn đúng.
- Xóa được trường tùy chọn theo contract.
- Dữ liệu sai bị từ chối rõ ràng.
- Không sửa được hồ sơ người khác hoặc trường không được phép.
- Trang cá nhân công khai không lộ thông tin riêng.

## 6. Kết bạn

### Chức năng

- Gửi và hủy lời mời đã gửi.
- Xem lời mời nhận được, chấp nhận hoặc từ chối.
- Xem danh sách bạn bè và hủy kết bạn.
- Hiển thị đúng nút quan hệ trên profile.

| Trạng thái từ phía người đang xem | Hành động |
| --- | --- |
| Chưa có quan hệ | Kết bạn |
| Đã gửi lời mời | Hủy lời mời |
| Nhận lời mời | Chấp nhận / Từ chối |
| Đã là bạn | Hủy kết bạn |

### Ràng buộc

- Không gửi cho chính mình; không tạo lời mời trùng hoặc ngược chiều.
- Chỉ người nhận được chấp nhận/từ chối; chỉ người gửi được hủy lời mời.
- Lời mời chéo hiển thị như lời mời đang chờ chấp nhận, không tạo bản ghi thứ hai.
- Dùng ràng buộc DB và transaction phù hợp để ngăn dữ liệu trùng khi request đồng thời.
- Nếu hệ thống có block thì phải tôn trọng trạng thái đó.
- Gửi lời mời và chấp nhận tạo thông báo; không cần thông báo khi từ chối/hủy.

### Nghiệm thu

Hai tài khoản thực hiện được toàn bộ vòng đời; trạng thái hai bên đúng; người thứ ba không thể xử lý lời mời của họ; request lặp không tạo quan hệ trùng.

## 7. Bài viết text

### Phạm vi

- Tạo bài text, xem trên profile/feed và xem chi tiết.
- Xóa bài của mình; sửa bài là phần bổ sung nếu đủ thời gian.
- Không nhận nội dung chỉ có khoảng trắng.
- Đề xuất tối đa 5.000 ký tự, thống nhất FE/BE trước triển khai.
- Giữ xuống dòng và render như text, không thực thi HTML.
- Backend xác định tác giả từ phiên đăng nhập.

Nếu chưa có quyền riêng tư, có thể chốt public cho MVP. Nếu project đã có public/friends/private thì giữ nguyên và áp dụng quyền trên feed, trang cá nhân, chi tiết và các tương tác liên quan.

### Nghiệm thu

- Đăng xong thấy bài mới, tải lại vẫn còn.
- Gửi lỗi giữ nội dung đang nhập; tránh gửi lặp do bấm nhiều lần.
- Chỉ chủ bài được sửa/xóa.
- Bài bị xóa không còn xuất hiện sau khi làm mới danh sách; link cũ báo không còn khả dụng.

## 8. News feed và module gợi ý

### Trách nhiệm

```text
FE → Feed module → Module gợi ý lấy ứng viên/thứ tự
                 → Kiểm tra quyền xem và bài còn tồn tại
                 → Trả dữ liệu bài viết + cursor
```

- Module gợi ý chọn ứng viên và thứ tự ưu tiên.
- Feed điều phối, bảo đảm quyền truy cập và trả dữ liệu cho FE.
- FE không gọi từng bài riêng sau khi nhận danh sách ID.
- Không cần thuật toán ML; nếu chưa có gợi ý, có thể dùng quy tắc bài bạn bè/bài công khai và độ mới, nhưng phải mô tả đúng trong báo cáo.

### Contract cần thống nhất

- Input: người dùng, giới hạn trang, cursor hoặc ngữ cảnh phiên.
- Output module gợi ý: ID hay dữ liệu bài, thứ tự và thông tin trang tiếp.
- Thành phần sở hữu cursor và bảo đảm thứ tự ổn định.
- Cách xử lý ứng viên bị xóa, không có quyền xem, thiếu dữ liệu hoặc dịch vụ lỗi.
- Phản hồi feed đề xuất gồm `items`, `nextCursor`, `hasMore`; đối chiếu envelope hiện có trước khi áp dụng.

### Phân trang

- Giới hạn kích thước trang ở BE; không lấy toàn bộ feed rồi cắt trong bộ nhớ.
- Nếu sắp theo thời gian, dùng thứ tự xác định như `createdAt + id`.
- Nếu sắp theo điểm, cố định thứ tự trong phiên bằng snapshot/thời điểm xếp hạng hoặc cơ chế tương đương đã thống nhất.
- Không dùng cursor thời gian đơn thuần cho danh sách sắp theo điểm thay đổi.
- Sau khi lọc quyền, ít bài hơn limit không tự động có nghĩa là hết nguồn ứng viên.
- Đề xuất fallback về bài mới nhất được phép xem khi module gợi ý lỗi.

### Infinite scroll FE

- Tải trang đầu; gần cuối thì lấy trang tiếp bằng IntersectionObserver hoặc cơ chế hiện có.
- Không gửi đồng thời nhiều request cho cùng một trang.
- Gộp theo ID để tránh bài trùng.
- Request của phiên feed cũ không được ghi đè phiên mới sau refresh/đổi tài khoản.
- Trang tiếp lỗi vẫn giữ bài đã tải và có nút thử lại.
- Dừng khi hết dữ liệu; có loading, empty, error và nút tải thêm dự phòng.

### Nghiệm thu

Có dữ liệu đủ nhiều trang; cuộn không trùng bài; không lộ bài sai quyền; lỗi trang sau không làm mất danh sách; làm mới lấy được bài mới.

## 9. Thông báo dùng chung giữa các module

### Nguyên tắc

Độc lập về trách nhiệm, không cần tách ứng dụng. Các module gọi hợp đồng của notifications, không tự ghi bảng hoặc tự phát socket thông báo.

```text
Friends / Comments / Reactions
              ↓
     NotificationsService
              ├─ Lưu database
              └─ Phát realtime nếu có
```

Notifications module export provider cần thiết; chiều phụ thuộc rõ ràng, tránh import vòng. Tên phương thức, DTO và event cụ thể được chốt sau khi kiểm tra code hiện tại.

### Dữ liệu yêu cầu tạo thông báo

- Người nhận, người thực hiện, loại thông báo.
- Loại/ID đối tượng liên quan để điều hướng.
- Khóa chống lặp khi nghiệp vụ cần xử lý lại an toàn.
- Danh tính và người nhận được xác định từ nghiệp vụ phía server, không cho client tùy ý tạo thông báo cho người khác.

### Chức năng

- Danh sách thông báo của chính mình, có phân trang.
- Số chưa đọc; đánh dấu một hoặc tất cả đã đọc.
- Bấm thông báo mở đối tượng liên quan.
- Ưu tiên lời mời kết bạn và chấp nhận kết bạn.
- Chỉ tích hợp comment/reaction nếu các module này đã chạy.
- Không tự thông báo cho chính mình.

### Tính nhất quán và lỗi

- Lưu DB trước khi phát realtime.
- Nếu cần bảo đảm hành động và thông báo cùng tồn tại trong một DB, phối hợp ghi trong transaction phù hợp.
- Nếu chọn lưu best-effort sau hành động, phải ghi rõ giới hạn có thể mất thông báo; không nuốt lỗi im lặng.
- Lỗi phát socket không làm mất thông báo đã lưu hoặc biến hành động đã thành công thành thất bại giả.
- Reconnect phải tải lại danh sách/count để khôi phục trạng thái.
- Chỉ chủ thông báo được đọc/đánh dấu; cập nhật lặp không được làm count âm.
- Đối tượng bị xóa hoặc mất quyền xem phải có thông báo phù hợp khi điều hướng.
- Khóa chống lặp phải phân biệt lần xử lý lại với một hành động mới hợp lệ.

### Nghiệm thu

Lời mời tạo đúng thông báo; đọc cập nhật badge; tải lại không mất dữ liệu; người khác không truy cập được. Nếu chưa có socket, polling là phương án MVP, realtime không phải điều kiện bắt buộc.

## 10. Giao diện

Không redesign toàn bộ. Chỉnh nhất quán trong lúc tích hợp từng tính năng:

- Feed và form đăng bài.
- Profile và form cập nhật hồ sơ.
- Danh sách bạn bè/lời mời.
- Danh sách thông báo và badge.
- Header, avatar, input, button và post card dùng chung khi thực sự tái sử dụng.
- Responsive ở mobile/desktop, nhãn truy cập được và thao tác bàn phím cơ bản.
- Đủ loading/empty/error/success; không để nút giả trong luồng demo.

Giữ stack hiện có; không thêm UI framework hoặc thư viện quản lý state chỉ để làm mới giao diện.

## 11. Trình tự triển khai

### Giai đoạn 0 — Khảo sát và chốt hợp đồng

- Kiểm kê tính năng đã chạy, tính năng scaffold và phần còn thiếu.
- Đối chiếu schema, DTO, auth, HTTP client và socket hiện tại.
- Chốt trường profile được sửa/công khai, quyền riêng tư bài viết và contract feed–gợi ý.
- Đăng ký dịch vụ ảnh và chuẩn bị tài khoản/domain Resend sớm.

### Giai đoạn 1 — Hồ sơ và nội dung cơ bản

- Cập nhật profile theo trường đã thống nhất.
- Đăng/xem/xóa bài text.
- Thay tích hợp email sang Resend.
- Tích hợp upload avatar khi cấu hình dịch vụ đã sẵn sàng.

### Giai đoạn 2 — Quan hệ và thông báo

- Hoàn thành vòng đời kết bạn.
- Notifications service, persistence, danh sách và read/unread.
- Tích hợp thông báo lời mời/chấp nhận.

### Giai đoạn 3 — Bảng tin

- Tích hợp module gợi ý và fallback đã chốt.
- Phân trang ổn định, kiểm tra quyền.
- Infinite scroll, thử lại và chống bài trùng.

### Giai đoạn 4 — Hoàn thiện demo

- Đồng bộ giao diện các màn hình chính.
- Realtime nếu hạ tầng sẵn có và còn thời gian.
- Kiểm thử tích hợp, quyền truy cập và tình huống lỗi.
- Chuẩn bị dữ liệu demo và tài liệu cấu hình, không chứa secret.

Không ấn định thời gian/người phụ trách ngoài phần đăng ký ảnh của Dũng khi chưa biết nhân lực và deadline. Ước lượng sau giai đoạn khảo sát.

## 12. Kiểm thử và điều kiện hoàn thành

- Chạy script lint/build/test thực tế trong từng repository; ghi lại lệnh và kết quả.
- Test nghiệp vụ quan trọng: profile sai quyền, kết bạn trùng/chéo, người thứ ba chấp nhận, xóa bài người khác, đọc thông báo người khác.
- Test phân trang: nhiều trang, bản ghi trùng, dữ liệu thay đổi và trang sau thất bại.
- Mock Resend/storage trong unit test; kiểm tra tích hợp thật bằng tài khoản thử nghiệm riêng khi được phép.
- Migration nếu có phải được review, không tự chạy lên DB remote chưa xác nhận.
- Tài liệu hóa biến môi trường, contract thay đổi và giới hạn còn lại.

### Kịch bản demo

1. A đăng nhập, sửa profile và avatar; tải lại để kiểm tra lưu bền vững.
2. A đăng bài text.
3. A gửi lời mời cho B.
4. B mở thông báo và chấp nhận.
5. A nhận thông báo chấp nhận và thấy trạng thái bạn bè.
6. B mở feed, cuộn qua nhiều trang và mở chi tiết bài.
7. B đánh dấu thông báo đã đọc, badge cập nhật đúng.
8. Thử thao tác sai quyền: B không thể sửa profile hoặc xóa bài của A.
9. Demo email quên mật khẩu; không chiếu token/secret trong log hoặc cấu hình.

## 13. Các quyết định còn cần chốt

- Deadline, số thành viên và phân công từng module.
- Danh sách trường profile được sửa và phạm vi công khai.
- Dịch vụ ảnh, hạn mức file và có bắt buộc ảnh bìa hay không.
- Trạng thái domain/người gửi Resend.
- Quyền riêng tư bài viết hiện tại.
- Module gợi ý đã có đến đâu; ai sở hữu cursor/thứ tự phiên feed.
- Socket đã hoạt động hay chọn polling cho thông báo MVP.
- Cách bảo đảm nhất quán giữa hành động nghiệp vụ và bản ghi thông báo.
