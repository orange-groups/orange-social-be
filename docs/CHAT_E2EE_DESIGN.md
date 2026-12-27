# Orange Social – Thiết kế mã hóa đầu cuối cho chat 1–1

**Trạng thái: thử nghiệm cục bộ, chưa phát hành.** Phạm vi đầu tiên là tin nhắn văn bản mới giữa hai tài khoản bạn bè. Mỗi tài khoản có thể có nhiều thiết bị. Không coi ảnh, tệp, cuộc gọi hoặc tin cũ là đã được mã hóa đầu cuối.

Áp dụng `0010_auth_sessions.sql` trước khi chạy backend mới. Đăng ký và đăng nhập tạo `sid` riêng, refresh giữ `sid` và đổi `jti`. Cookie cũ được chuyển một lần khi refresh. JWT cũ không có `sid` chỉ dùng cho API cũ đến khi hết hạn. Logout thu hồi một phiên; thay đổi `tokenVersion` vô hiệu hóa mọi phiên. Không rollback ứng dụng về bản chỉ kiểm tra `tokenVersion` khi còn JWT mới đang hoạt động.

### Thử nghiệm duyệt thiết bị

Sau `0011_chat_devices.sql`, đặt `CHAT_DEVICE_PILOT=true` ở API thử nghiệm và `VITE_CHAT_DEVICE_PILOT=true` ở UI. Mặc định tắt. Cờ này chỉ bật quản lý thiết bị; chat v1 chưa được bảo vệ bởi MLS.

- `GET /chat/devices` trả `current`, `devices`, `requests` của tài khoản. `POST /chat/devices` nhận `{publicKey,label}` và cấp thử thách theo phiên, có hiệu lực 5 phút. Thiết bị ký trên khóa Ed25519 cục bộ.
- `POST /chat/device-requests/:id/decision` nhận `{action,signature}`. `prove` chứng minh sở hữu khóa, `cancel` hủy, `approve` hoặc `reject` cần phiên khác đã được duyệt. `revoke` dùng ID máy đích và thu hồi cả phiên đã liên kết. Khóa và chữ ký dùng base64url không padding. Nội dung ký UTF-8 JSON theo thứ tự `["orange-device-v1",action,userId,id,publicKey,label,expiresAt,signerDeviceId]`; dùng chuỗi rỗng cho signer khi prove/cancel; bỏ label và expiresAt khi revoke. Nhãn do client khai báo, phải đối chiếu mã yêu cầu trên hai máy.
- Mỗi phiên có một yêu cầu, giao dịch khóa theo tài khoản. Thay đổi phiên bản mật khẩu vô hiệu hóa cả quyền duyệt lẫn yêu cầu. Giới hạn thử nghiệm 32 khóa/tài khoản kể cả đã thu hồi. Chưa hỗ trợ thay danh tính khi mất hết khóa. Chưa dùng chữ ký này làm chứng thư MLS.

## 1. Trải nghiệm người dùng

An mở Orange trên máy tính, Bình dùng điện thoại. Khi Bình đăng nhập trên laptop mới, Orange hỏi trên điện thoại đang đăng nhập: **“Cho phép Chrome trên laptop này nhận tin nhắn và đồng bộ lịch sử?”** Bình kiểm tra thông tin rồi chọn **Cho phép** hoặc **Từ chối**. Không cần PIN, quét QR hay nhập lại mật khẩu khi phiên tin cậy còn hiệu lực. Mở lại Orange trên chính trình duyệt đã được duyệt thì không cần xác nhận thêm.

| Vị trí | Hiển thị và hành vi |
|---|---|
| Đầu hội thoại | Khóa và dòng “Mã hóa đầu cuối” chỉ khi đã có phiên hợp lệ. Tách trạng thái “Đã đối chiếu danh tính” khỏi trạng thái mã hóa. Nhấn vào để xem mã an toàn và các thiết bị. |
| Mốc chuyển đổi | “Tin nhắn từ đây được mã hóa đầu cuối. Tin nhắn trước đó vẫn được lưu theo cách cũ.” |
| Thiết bị chưa được duyệt | “Mở Orange trên thiết bị đang dùng để xác nhận.” Hiển thị thời gian còn lại, Hủy và Gửi lại sau khi hết hạn. Không hiển thị nội dung hoặc cho gửi bản rõ. |
| Khóa danh tính thay đổi | Hiện cảnh báo, tạm dừng gửi và yêu cầu đối chiếu lại. Không coi đăng nhập thành công là đã xác minh khóa. |
| Có tin nhưng thiếu lịch sử | “Mở Orange trên thiết bị còn lưu tin nhắn để tiếp tục đồng bộ.” |
| Cài đặt → Bảo mật → Tin nhắn | Thiết bị tin cậy, lần hoạt động gần nhất, yêu cầu đang chờ và thu hồi thiết bị. |

## 2. Mô hình tin cậy và lựa chọn kỹ thuật

Đề xuất **MLS 1.0 (RFC 9420)**: một nhóm kỹ thuật cho mỗi hội thoại hai tài khoản, mỗi thiết bị là một thành viên MLS riêng. Một trình duyệt có nhiều tab vẫn chỉ là một thiết bị. Chỉ ứng dụng khách xử lý khóa riêng, mã hóa, xác thực và giải mã. NestJS làm nhiệm vụ chuyển tiếp, lưu bản mã, xác thực đăng nhập, kiểm tra quan hệ và thứ tự. HTTPS/WSS vẫn bắt buộc.

Chưa chọn thư viện sản xuất. Thử nghiệm OpenMLS qua WebAssembly trước khi chốt. Điều kiện: phiên bản được duy trì, có đánh giá bảo mật phù hợp, chạy được trên trình duyệt mục tiêu, lưu trạng thái an toàn, qua kiểm thử tương thích và phục hồi khi đóng tab đột ngột. Dùng thành phần đã được đánh giá cho quản lý danh tính, ký duyệt và chuyển lịch sử; không tự xây giao thức từ ECDH/AES.

| Dữ liệu | Trình duyệt | Máy chủ |
|---|---|---|
| Nội dung, bản nháp, xem trước | Giải mã khi hiển thị, tìm kiếm cục bộ | Không gửi vào API, log, analytics hay thông báo |
| Khóa thiết bị và trạng thái MLS | Kho riêng theo tài khoản và thiết bị trong IndexedDB, mã hóa bằng khóa bảo vệ cục bộ; ưu tiên khóa Web Crypto không xuất được | Chỉ nhận chứng thư công khai, KeyPackage, bản tin giao thức và các gói chuyển lịch sử đã mã hóa có thời hạn |
| Metadata | Dùng để đồng bộ | Biết hai tài khoản, thiết bị, thời điểm, kích thước, thứ tự, đã đọc, đang gõ và trạng thái online |

E2EE không ngăn người nhận chụp ảnh, thiết bị bị chiếm quyền, XSS hay máy chủ phân phối JavaScript độc hại. Hạn chế script bên thứ ba trên trang chat, dùng CSP nghiêm ngặt, kiểm soát phụ thuộc và bản phát hành. Không lưu khóa trong localStorage, JWT hoặc cookie. Khi đăng xuất, khóa kho cục bộ, xóa dữ liệu giải mã trong bộ nhớ; trên máy dùng chung cho phép xóa thiết bị cùng dữ liệu cục bộ. Chỉ mở kho sau khi xác thực đúng chủ tài khoản và cơ chế mở khóa thiết bị.

## 3. Tin cậy thiết bị và khôi phục

1. **Thiết bị đầu tiên:** tạo danh tính tài khoản và chứng thư thiết bị ở máy người dùng bằng thành phần quản lý danh tính của SDK. Tải dữ liệu công khai lên server. Lưu dấu vân tay của đối phương từ lần đầu trên thiết bị; lần đầu chưa đối chiếu vẫn có rủi ro thay khóa. Mã QR đối chiếu được tạo từ danh tính hai bên theo cơ chế của SDK.
2. **Thêm thiết bị:** máy mới đăng nhập, tạo cặp khóa riêng, chứng minh sở hữu khóa và yêu cầu phê duyệt trong 5 phút. Orange thông báo cho các phiên tin cậy cùng tài khoản, hiển thị trình duyệt, hệ điều hành, thời điểm và dấu nhận diện yêu cầu trên cả hai máy. Khi người dùng chọn Cho phép, máy cũ ký duyệt đúng tài khoản, khóa công khai mới, mã yêu cầu một lần và thời hạn. Máy mới không thể tự duyệt. Chỉ chấp nhận quyết định đầu tiên khi cả hai phiên còn hợp lệ, thiết bị duyệt chưa bị thu hồi và yêu cầu chưa hết hạn. Hủy, từ chối hoặc hết hạn thì không chuyển khóa hay lịch sử. Các client kiểm tra chuỗi tin cậy trước khi xử lý Add/Welcome.
3. **Đồng bộ lịch sử:** MLS chỉ cấp quyền từ lúc tham gia. Máy cũ có thể chuyển bản lưu lịch sử cục bộ đã mã hóa cho máy mới qua kênh ghép đôi đã xác thực. Không sao chép trạng thái MLS đang hoạt động, khóa gửi hay bộ đếm sang máy mới. Không dùng lại trạng thái cũ sau phục hồi.
4. **Thu hồi:** API ngừng cấp dữ liệu và nhận lệnh từ thiết bị bị thu hồi. Tạm ngừng gửi trong từng hội thoại bị ảnh hưởng cho đến khi một thiết bị còn tin cậy hoàn tất Remove/Commit và chuyển sang epoch mới. Máy bị thu hồi vẫn có thể giữ nội dung đã đọc trước đó. Nếu không còn thiết bị hợp lệ, yêu cầu thiết lập lại và đối chiếu danh tính.
5. **Điều kiện về phiên:** `AuthSessionService` quản lý phiên riêng từng thiết bị để đăng nhập mới không làm mất khả năng gia hạn phiên duyệt. Ràng buộc phiên với khóa máy; không dùng JWT làm khóa giải mã. Phiên hết hạn có thể đăng nhập lại trên máy còn khóa. Khi đổi hoặc đặt lại mật khẩu, hủy các yêu cầu đang chờ và kiểm tra lại phiên trước khi cho duyệt. Không có bản sao lưu độc lập trong thiết kế này.

| Tình huống | Đọc lại được gì? |
|---|---|
| Quên mật khẩu, còn thiết bị tin cậy | Đặt lại mật khẩu qua email rồi mở kho trên thiết bị cũ. Email chỉ khôi phục tài khoản. |
| Thiết bị cũ tạm thời ngoại tuyến | Đợi thiết bị trực tuyến và gửi lại yêu cầu nếu hết hạn. Không tự động cấp quyền. |
| Mất mọi thiết bị còn khóa hoặc xóa toàn bộ kho khóa | Không thể khôi phục lịch sử E2EE. Sau khi người dùng xác nhận mất lịch sử và xác thực lại, tạo danh tính mới, cảnh báo đối phương và bắt đầu phiên mới. |
| Hủy kết bạn hoặc chặn | Cấm gửi mới theo quyền hiện có. Lịch sử đã giải mã trên thiết bị không thể thu hồi từ xa. |

## 4. Luồng gửi, nhận và mất xác nhận

```mermaid
sequenceDiagram
  participant A as Trình duyệt An
  participant S as NestJS
  participant DB as PostgreSQL
  participant B as Thiết bị Bình
  A->>A: Tạo requestId, mã hóa một lần và lưu hàng đợi
  A->>S: chat:send (requestId, gói MLS)
  S->>DB: Kiểm tra quyền, lưu bản mã và sequence trong giao dịch
  DB-->>S: Commit thành công
  S-->>B: chat:changed (không có nội dung)
  alt Nhận được xác nhận
    S-->>A: id, sequence, createdAt
  else Không có xác nhận sau 5 giây
    A->>S: POST /chat/messages với nguyên gói đã lưu
    S->>DB: Tra requestId và đối chiếu gói
    S-->>A: Kết quả của lần ghi trước nếu trùng khớp
  end
  B->>S: GET lịch sử sau mốc đã đồng bộ
  S-->>B: Các gói theo thứ tự
  B->>B: Xác thực, giải mã, lưu bản cục bộ và cập nhật mốc
```

- Giữ luồng hiện tại trong `useChatOutbox.ts`, `ChatRealtime.tsx` và `chat.service.ts`. Dùng khóa ghi theo nhóm giữa các tab, giao dịch IndexedDB lưu đồng thời trạng thái MLS mới, bản lưu cục bộ của người gửi và gói chờ gửi. Chỉ gửi sau khi ghi thành công. Lỗi lưu thì dừng, nạp lại trạng thái đã lưu. Không cần giải mã lại bản mã do chính thiết bị gửi.
- Dùng `requestId` và định danh hội thoại, thiết bị, người gửi, người nhận, phiên bản làm dữ liệu được xác thực theo SDK. `sequence` do server cấp sau khi ghi, chỉ dùng sắp xếp, không thay thế kiểm tra chống phát lại của MLS. Mất ACK phải gửi lại đúng byte cũ. Nếu cùng ID nhưng thay đổi gói, trả 409. Khi chưa biết kết quả ghi, tra lại trước khi quyết định mã hóa tin mới.
- Mỗi thay đổi thành viên có phiên bản danh sách thiết bị và epoch. Server tuần tự hóa Commit, không chấp nhận hai Commit cùng epoch cha. Client kiểm chứng độc lập chữ ký, thành viên và lịch sử phiên. Khi thiết bị thay đổi, từ chối gói mới thuộc epoch cũ; chỉ tạo yêu cầu mới sau khi xác định gói cũ chưa ghi và đồng bộ xong. Không hạ cấp về bản rõ.
- Khi nối lại, xử lý các sự kiện quản lý nhóm bị thiếu trước tin phụ thuộc vào chúng. Lưu mốc đã xử lý cùng trạng thái giải mã. Phân biệt mốc đọc tin của người dùng với mốc đồng bộ của mỗi thiết bị. Không đưa gói quản lý vào số chưa đọc hay dòng xem trước.

## 5. Hợp đồng dự kiến và dữ liệu

Các tên dưới đây là **đề xuất**, chưa có migration. Thêm hợp đồng v2, giữ v1 để đọc lịch sử cũ. Tất cả đường dẫn yêu cầu JWT, kiểm tra sở hữu thiết bị, bằng chứng nắm khóa theo SDK và quyền hội thoại. Không tin `senderId` do client cung cấp.

| Thành phần | Thay đổi |
|---|---|
| `chat_devices` | `device_id`, `user_id`, chứng thư công khai, bằng chứng phê duyệt, trạng thái và thời điểm thu hồi. Không lưu khóa riêng. |
| `chat_key_packages` | Gói công khai theo thiết bị, hạn dùng, trạng thái đã cấp. Lấy gói một lần bằng giao dịch. |
| `chat_conversations` | Thêm chế độ, `group_id`, `epoch`, phiên bản thiết bị, mốc chuyển đổi. Cặp tài khoản vẫn duy nhất. |
| `chat_messages` | `id=requestId`, `sequence`, `sender_device_id`, `encryption_version`, `epoch`, `ciphertext` kiểu `bytea`. Ràng buộc loại trừ: v1 chỉ có `content`; v2 chỉ có bản mã. Không ghi bản rõ vào cột phụ. |
| `chat_group_events` | Lưu thứ tự thay đổi nhóm, Commit và Welcome theo thiết bị đích. Giữ đủ để thiết bị offline bắt kịp hoặc yêu cầu tham gia lại. |
| `chat_device_requests` | ID yêu cầu, tài khoản, phiên và khóa công khai máy mới, thời hạn, trạng thái, thiết bị quyết định và bằng chứng ký duyệt. Mỗi yêu cầu chỉ được xử lý một lần. |

- `POST /chat/devices`, `GET /chat/devices`, `DELETE /chat/devices/:id`: quản lý thiết bị. `POST /chat/device-requests/:id/decision` nhận quyết định từ phiên tin cậy. Socket báo có yêu cầu; API kiểm tra lại phiên, thiết bị, chữ ký và trạng thái trong giao dịch. Cấp và nhận KeyPackage chỉ cho đúng bên được phép.
- `POST /chat/with/:userId/encryption`: tạo hoặc lấy định danh nhóm khi người dùng bắt đầu mã hóa, không tạo hội thoại trống chỉ vì mở trang. Nếu hai phía khởi tạo đồng thời, chỉ một nhóm thắng theo khóa cặp; bên còn lại đồng bộ nhóm đó.
- `POST /chat/groups/:id/commits`, `GET /chat/groups/:id/events?after=...`: cập nhật, lấy bù trạng thái và Welcome. Kiểm tra phiên bản trước khi ghi. Không cho người ngoài hai tài khoản tham gia.
- `chat:send` và `POST /chat/messages` dùng cùng DTO v2: `{receiverId, requestId, senderDeviceId, groupId, epoch, encryptionVersion:2, ciphertext}`. Bản mã truyền dưới dạng base64, giới hạn dung lượng sau giải mã base64. Từ chối DTO trộn `content` và `ciphertext`. ACK đối chiếu ID, thiết bị, hội thoại và gói đã lưu thay cho `ack.content === payload.content`.
- Sửa cả `GET /chat/conversations`, `GET /chat/with/:userId` và `GET /chat/conversations/:id/messages`: trả dữ liệu theo phiên bản. Tin mới nhất chỉ hiển thị sau khi giải mã cục bộ; nếu chưa có khóa thì hiện “Tin nhắn được mã hóa”. Socket `chat:changed`, `chat:typing`, `chat:presence` và API đánh dấu đã đọc không mang nội dung.
- Giữ giới hạn 60 tin/phút/tài khoản, thêm giới hạn theo cặp và dung lượng. Quy tắc cũ “5 tin giống nhau/10 giây” không thể kiểm tra trên server với E2EE. Không gửi hash bản rõ để so sánh. Giữ giới hạn 5.000 ký tự tại FE; BE chỉ xác minh kích thước gói. Người dùng có thể chủ động chọn tin để báo cáo và xác nhận nội dung sẽ được chia sẻ.

## 6. Phát hành và nghiệm thu

1. **Thử nghiệm cục bộ:** kiểm tra SDK trên Chrome, Safari và Firefox với hai tài khoản, ba thiết bị, nhiều tab, mất mạng và đóng trình duyệt. Xác nhận có thể lưu và phục hồi trạng thái nguyên tử. Chưa chạy migration production.
2. **Thử nghiệm nội bộ:** bật theo cờ tính năng cho hội thoại mới, mỗi bên một thiết bị. Cảnh báo rõ rủi ro mất lịch sử trước khi bật. Đối chiếu mã an toàn, thử retry qua REST và kiểm tra DB, log, thông báo, danh sách chat không chứa chuỗi thử nghiệm.
3. **Đa thiết bị:** thử duyệt bằng phiên cũ sau khi gia hạn, từ chối, tự duyệt, yêu cầu hết hạn, hai quyết định đồng thời, đổi khóa giữa lúc chờ và đồng bộ lịch sử bị gián đoạn. Kiểm tra thiết bị đã thu hồi không đọc được tin sau khi đổi epoch.
4. **Khôi phục và mở rộng:** kiểm tra quên mật khẩu, mất phiên nhưng còn khóa, mất toàn bộ thiết bị. Chỉ phát hành rộng sau đánh giá bảo mật. Tin cũ giữ nguyên nhãn v1. Nếu phải tắt tính năng, dừng gửi v2, giữ khả năng đọc cục bộ; không tự chuyển hội thoại v2 về v1.

Tham chiếu: [RFC 9420](https://www.rfc-editor.org/rfc/rfc9420), [RFC 9750 – kiến trúc MLS](https://www.rfc-editor.org/rfc/rfc9750), [hợp đồng chat Orange hiện tại](FULL_FEATURE_CONTRACTS.md#g6-chat-including-chat-09).
