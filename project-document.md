# Checklist triển khai contract API chung

## Cách nghiệm thu

Mỗi mục `[ ]` là bước cần kiểm tra khi triển khai/tích hợp, không khẳng định
chức năng đó chưa có code. Chỉ đánh dấu `[x]` sau khi ghi commit và bằng chứng
kiểm thử. Các JSON/giải thích bên dưới là contract tham chiếu; không bọc lại
response trong controller hoặc tự đổi contract đang chạy.

## Shared HTTP response format

- [ ] Đối chiếu `configureHttpApi`, interceptor và filter hiện có trước khi sửa endpoint.
- [ ] Cho controller trả domain data; interceptor bọc đúng một lớp `{ success, data }`.
- [ ] Giữ HTTP status có ý nghĩa; không biến lỗi thành 200.
- [ ] Test null/undefined, HEAD/204/304, StreamableFile/download và response tự ghi.
- [ ] Xác minh cookie/header vẫn được gửi đúng sau khi wrap JSON.

All JSON HTTP endpoints use the following envelopes. Controllers return domain
data without wrapping it; a global Nest interceptor wraps successful responses.
A global exception filter formats errors. HTTP status codes remain meaningful
(200/201 success, 400 validation, 401 unauthenticated, 403 forbidden, 404 missing,
409 conflict, 500 unexpected failure, 503 temporary dependency outage).

### Success

```json
{ "success": true, "data": { "accessToken": "...", "user": {} } }
```

An undefined result becomes `data: null`. HEAD/204/304 responses have no body.
Cookies and HTTP headers are not moved into the JSON body. Streams, downloads,
and handlers writing their own response must not be wrapped as JSON.

### Error

- [ ] Map exception thành `{ success: false, error: { code, message, details } }`.
- [ ] Giữ mã lỗi ổn định theo bảng dưới, không đưa SQL/params/stack/provider secrets vào response.
- [ ] Test lỗi auth, validation, route missing, conflict, lỗi ngoài dự kiến và dependency outage.

```json
{
  "success": false,
  "error": {
    "code": "SERVICE_UNAVAILABLE",
    "message": "Kết nối dịch vụ tạm thời gián đoạn. Vui lòng thử lại sau.",
    "details": null
  }
}
```

Codes are stable identifiers: `BAD_REQUEST`, `VALIDATION_ERROR`, `UNAUTHORIZED`,
`FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `TOO_MANY_REQUESTS`, `INTERNAL_SERVER_ERROR`,
`SERVICE_UNAVAILABLE`; other statuses use `HTTP_ERROR`. Do not expose SQL,
request parameters, stack traces, credentials, or provider responses.

### Validation

- [ ] Cấu hình ValidationPipe whitelist/forbidNonWhitelisted/transform theo setup thực tế.
- [ ] Map validation thành danh sách `{ field, message }`, nested field dùng dot path.
- [ ] Không trả target/value đầu vào; test nested/nullable/unknown field và dữ liệu không hợp lệ.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Dữ liệu không hợp lệ.",
    "details": [{ "field": "email", "message": "Email không hợp lệ." }]
  }
}
```

Nested fields use dot-separated paths. Only field names and validation messages
are returned; never the submitted values or validation targets.

## Frontend integration

- [ ] Đồng bộ BE và `orange-social-ui/src/lib/api-client.ts` trong cùng lần tích hợp contract.
- [ ] Unwrap `data` tập trung, giữ domain types của feature API.
- [ ] Ném ApiError có status/code/details/message và từ chối success sai envelope.
- [ ] Test login/register, validation error, response 204 và refresh/retry 401.
- [ ] Test lỗi 503 không xóa session hợp lệ hoặc khiến form báo thành công giả.

`orange-social-ui/src/lib/api-client.ts` unwraps `data` centrally. Feature API
functions continue returning domain types. Failed requests throw `ApiError` with
HTTP `status`, machine-readable `code`, validation `details`, and display
`message`. Update the BE and UI together: this changes the previous raw-response
contract. Responses without the envelope are rejected rather than accepted as
authenticated session data.

## Logging and temporary outages

- [ ] Log method/path không query/status/duration, không dump lỗi DB/provider thô.
- [ ] Map lỗi kết nối thành 503/Retry-After và log mã lỗi gọn.
- [ ] Chỉ xóa refresh cookie/session khi lỗi xác thực 401, không khi outage/network tạm thời.
- [ ] Test retry UI và đảm bảo không có unhandled rejection khi kiểm tra phiên thất bại.

Log method, path (without query), status, and duration. Error logs must not dump
raw database/provider errors. Connection failures return 503 with `Retry-After`.
An auth refresh outage must not invalidate cookies or discard a valid client
session; only an authentication failure (401) does that.

## Dependency security maintenance

- [ ] Kiểm tra version thực tế và sao lưu lockfile có thay đổi local trước khi cập nhật.
- [ ] Giữ NestJS 11; đối chiếu các override/resolution với advisory và Node version được hỗ trợ.
- [ ] Giữ minimatch 3 cho consumers legacy; test riêng các override glob/minimatch vượt major.
- [ ] Đồng bộ lockfile npm/Yarn, không trộn package manager trong một lần cài.
- [ ] Chạy production audit; rà soát full audit thay vì dùng `audit fix --force`.
- [ ] Kiểm tra lại advisory deepmerge và gỡ exception khi upstream có bản vá đã được kiểm chứng.
- [ ] Audit default branch sau tích hợp; không coi fix trên feature branch là đã đóng alert main.

Thông tin audit dưới đây là mốc kiểm tra trước đó, không phải xác nhận audit
vừa chạy lại ở lần cập nhật tài liệu này.

Security updates on `feature/auth-login` retain NestJS 11 and require
`@nestjs/platform-express >=11.2.9` (Multer 2.5.0). npm `overrides` and Yarn 1
`resolutions` enforce patched transitive dependencies: body-parser 2.4.x,
qs 6.17.x, fast-uri 3.1.9+, glob 14.0.4+, and minimatch 11.0.5+ for consumers
previously using minimatch 7–10. Legacy minimatch 3 consumers are intentionally
left on their own compatible release. Glob/minimatch overrides cross major
versions; build and test compatibility was checked on Node 22.22.1. Keep these
exceptions until upstream tools adopt patched ranges, then remove them after
auditing again. Use a supported Node 20 or Node 22+ release, not Node 21.

Both lockfiles are maintained because the repository currently includes npm and
Yarn workflows. Do not mix package managers within one install or run
`npm audit fix --force` blindly.

Validation: production-only npm audit reports zero advisories after these
updates. The full audit still reports one underlying Low advisory,
`GHSA-gcqx-w48m-w2h4` in deepmerge 4.3.1, propagated to eight dev dependency
entries via Jest and fork-ts-checker-webpack-plugin/Nest CLI. No upstream patched
deepmerge release was available when checked. Do not downgrade Jest/Nest CLI to
obsolete majors merely to hide this warning. Keep build/test configuration
trusted; omit dev dependencies from production runtime installations. Recheck
this exception when a patched upstream release becomes available.

Audit the default branch separately: fixes on a feature branch do not clear
Dependabot alerts on `main` until integrated there.

## Checklist bàn giao

- [ ] Chạy BE build/unit/e2e và lint TS thay đổi; ghi lệnh/kết quả.
- [ ] Chạy UI build/lint/locale và kiểm thử contract client; ghi giới hạn chưa test live.
- [ ] Chạy `git diff --check`, kiểm tra secret và các thay đổi ngoài scope.
- [ ] Ghi người thực hiện, commit, migration/config cần áp dụng và phần chưa nghiệm thu.
- [ ] Chỉ commit/push hoặc chạy server/migration khi được yêu cầu tương ứng.
