# Orange Social — Hướng dẫn cài đặt và vận hành

Hướng dẫn chạy toàn bộ hệ thống (Phụ lục D, IT4409 – Nhóm 16). Phiên bản đối chiếu: [backend NestJS `5573a4a`](https://github.com/orange-groups/orange-social-be/tree/5573a4a4cc8c1a04b4d89c717552ea4aaf314236) và [frontend React `17bd241`](https://github.com/orange-groups/orange-social-ui/tree/17bd241266c6bb3c08354f1da39a73b47accf6be).

Các lệnh dùng Bash trên Linux. Chỉ dùng cơ sở dữ liệu mới trên máy cá nhân cho phần cài đặt. Không dùng thông tin kết nối của bản triển khai để tạo dữ liệu mẫu hoặc chạy kiểm thử.

## 1. Chuẩn bị

- Git, Node.js 22, npm, PostgreSQL 18 và công cụ `psql`, `createdb`, `pg_dump`, `pg_restore`. Tài khoản PostgreSQL cục bộ cần quyền tạo cơ sở dữ liệu hoặc được cấp sẵn CSDL trống.
- ImageMagick (`identify`), FFmpeg (`ffmpeg`, `ffprobe`) cho kiểm tra tệp. Redis 6.2 trở lên hoặc Upstash REST cho các thao tác dùng mã một lần.
- Resend với địa chỉ gửi đã xác minh để nhận thư đăng ký và khôi phục mật khẩu. Cloudinary để thử tải ảnh, video. Có thể khởi động và kiểm tra `/health` trước khi kết nối các dịch vụ ngoài.

```bash
node -v
npm -v
psql --version
command -v git identify ffmpeg ffprobe
```

## 2. Lấy mã và cài phụ thuộc

```bash
mkdir orange-local
cd orange-local
git clone https://github.com/orange-groups/orange-social-be.git
git clone https://github.com/orange-groups/orange-social-ui.git
git -C orange-social-be switch --detach 5573a4a4cc8c1a04b4d89c717552ea4aaf314236
git -C orange-social-ui switch --detach 17bd241266c6bb3c08354f1da39a73b47accf6be
(cd orange-social-be && npm ci)
(cd orange-social-ui && npm ci)
```

Giữ hai kho cạnh nhau với đúng tên trên. Ở phiên bản này, `test/full-chat.e2e-spec.ts` của BE nạp `socket.io-client` từ `node_modules` của UI. Nếu kho riêng tư, cần đăng nhập GitHub bằng tài khoản đã được cấp quyền đọc.

## 3. Cấu hình môi trường

Từ `orange-local`, sao chép tệp mẫu một lần. Không ghi đè cấu hình đang dùng.

```bash
umask 077
cp -n orange-social-be/.env.example orange-social-be/.env
cp -n orange-social-ui/.env.example orange-social-ui/.env.local
```

Trong `orange-social-be/.env`, thay các phần đặt trong `<...>` trước khi chạy. Tạo **hai** chuỗi bí mật độc lập bằng trình quản lý mật khẩu. Mã hóa các ký tự đặc biệt của tên và mật khẩu theo quy tắc URL.

```dotenv
NODE_ENV=development
PORT=3000
FRONTEND_URL=http://localhost:5173
DATABASE_URL=postgresql://<user>:<password>@127.0.0.1:5432/orange_local
JWT_ACCESS_SECRET=<chuoi-ngau-nhien-thu-nhat>
JWT_REFRESH_SECRET=<chuoi-ngau-nhien-thu-hai>
SWAGGER_ENABLED=true
REDIS_URL=redis://127.0.0.1:6379
RESEND_API_KEY=<khoa-resend>
MAIL_FROM=<dia-chi-gui-da-xac-minh>
CLOUDINARY_CLOUD_NAME=<ten-cloud>
CLOUDINARY_API_KEY=<khoa-cloudinary>
CLOUDINARY_API_SECRET=<bi-mat-cloudinary>
```

Nếu dùng Upstash thay Redis cục bộ, để trống `REDIS_URL` rồi cấu hình `UPSTASH_REDIS_REST_URL` và `UPSTASH_REDIS_REST_TOKEN`. Để trống các khóa dịch vụ chưa dùng. Không đưa `.env` vào Git, bản chụp hoặc báo cáo.

Trong `orange-social-ui/.env.local` đặt:

```dotenv
VITE_ORANGE_API_BASE_URL=http://localhost:3000
```

Biến `VITE_*` được đóng gói vào trình duyệt. Chỉ đặt địa chỉ công khai ở đây. Không thêm `/api/v1` vào địa chỉ trên.

## 4. Tạo cơ sở dữ liệu cục bộ

Từ `orange-local`, chuyển vào BE. Ví dụ dùng PostgreSQL tại `127.0.0.1:5432`; thay tên tài khoản cho khớp với `DATABASE_URL`. Dùng lời nhắc mật khẩu của PostgreSQL hoặc `.pgpass` có quyền `0600`.

```bash
cd orange-social-be
export PGHOST=127.0.0.1 PGPORT=5432
read -rp 'Tên tài khoản PostgreSQL cục bộ: ' PGUSER
export PGUSER
createdb orange_local
```

Nếu báo `already exists`, dừng và kiểm tra. Chỉ chạy khối sau trên CSDL trống. Tệp nền là bản lược đồ dùng cho kiểm thử của dự án, có cột `refresh_token_hash`. Không nạp thêm lược đồ từ kho Database. `npm run migrate` tại `5573a4a` chỉ áp dụng 0007–0009, nên không đủ để tạo mới CSDL.

```bash
(
  set -e
  test "$(psql -X -At -d orange_local -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" = 0
  psql -X -v ON_ERROR_STOP=1 -d orange_local -f test/fixtures/full-baseline.sql
  for file in migrations/000[1-9]_*.sql; do
    psql -X -v ON_ERROR_STOP=1 -d orange_local -f "$file"
  done
  psql -X -d orange_local -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
)
```

Kết quả mong đợi: **24 bảng** trong `public`. Nếu có lỗi, kiểm tra tệp dừng đầu tiên và thử lại trên CSDL trống khác; không chạy lặp các migration cũ trên dữ liệu đang dùng.

## 5. Khởi động và kiểm tra

Mở hai terminal tại `orange-local`:

```bash
# Terminal 1
cd orange-social-be
npm run start:dev
```

```bash
# Terminal 2
cd orange-social-ui
npm run dev -- --port 5173 --strictPort
```

Mở [giao diện](http://localhost:5173), [trạng thái API](http://localhost:3000/health) và [Swagger](http://localhost:3000/docs). `/health` cần trả HTTP 200 và `data.status` là `ok`. Kiểm tra riêng chức năng đăng nhập, gửi thư và tải ảnh vì health check không xác nhận toàn bộ dịch vụ tích hợp.

## 6. Tài khoản và dữ liệu mẫu

Phiên bản này không có quy trình khởi tạo quản trị viên toàn hệ thống. Tạo tài khoản thành viên đầu tiên trên giao diện, xác minh email và đăng nhập. Không sửa trực tiếp quyền trong CSDL. Dùng tài khoản mới, chưa có bạn bè, làm chủ dữ liệu mẫu.

Trong thư mục BE, chạy lệnh dưới đây. Node.js nạp `.env` trước khi gọi script seed; đoạn kiểm tra chặn đích ngoài máy cục bộ và tên CSDL khác `orange_local`.

```bash
read -rp 'Email tài khoản thử đã kích hoạt: ' SEED_OWNER_EMAIL
export SEED_OWNER_EMAIL
node --env-file=.env -e '
  const url = new URL(process.env.DATABASE_URL);
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/orange_local") {
    throw Error("Kiểm tra lại CSDL mẫu");
  }
  require("node:child_process").execFileSync("npm", ["run","seed:social","--","--apply"], {stdio:"inherit"});
'
unset SEED_OWNER_EMAIL
```

Tải lại bảng tin và danh sách bạn bè. Nếu tài khoản không hoạt động hoặc trùng dữ liệu, kiểm tra email và trạng thái seed trước khi chạy lại.

### Dữ liệu mẫu cho bảng tin

`npm run seed:social -- --apply` đọc `DATABASE_URL` và `SEED_OWNER_EMAIL` từ môi trường. Chủ tài khoản phải tồn tại. Script tạo 20 hồ sơ mẫu, 60 bài công khai và các cặp bạn bè hai chiều, gồm 5 người kết bạn với chủ tài khoản. Email dùng miền `.test`, mật khẩu ngẫu nhiên không được lưu lại dưới dạng rõ. Chạy lại chỉ kiểm tra bộ dữ liệu hiện có, không đặt lại các thay đổi của người dùng. Nếu dữ liệu thiếu hoặc xung đột, giao dịch bị hủy.

Mặc định chỉ cho phép chạy trên máy cục bộ. Với Neon phải có phê duyệt cho đúng database và thêm `--confirm-neon`. Script không tự đọc file `.env`.

## 7. Kiểm thử

Trong UI: `npm run lint`, `npm run check:locales`, `node --test test/*.test.mjs`, `npm run build`. Trong BE: `npm test -- --runInBand` và `npm run build`.

Kiểm thử tích hợp cần **một cụm PostgreSQL riêng** ở `127.0.0.1:54937/postgres`. Ví dụ sau dùng Docker với cổng chỉ mở trên máy cục bộ. Không dùng lại cụm có dữ liệu thật. Chạy từ thư mục BE.

```bash
(
  set -e
  export POSTGRES_PASSWORD="$(node -p "require('node:crypto').randomBytes(24).toString('hex')")"
  cid=$(docker run -d --rm -e POSTGRES_PASSWORD -p 127.0.0.1:54937:5432 postgres:18)
  trap 'docker stop "$cid" >/dev/null' EXIT
  for i in {1..60}; do
    if docker exec "$cid" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
    sleep 1
  done
  docker exec "$cid" pg_isready -h 127.0.0.1 -U postgres
  export FULL_TEST_PG_URL="postgresql://postgres:${POSTGRES_PASSWORD}@127.0.0.1:54937/postgres"
  export G1_TEST_PG_URL="$FULL_TEST_PG_URL"
  npm run test:e2e -- --runInBand
)
```

Đối chiếu Bảng 8.3: 73 ca UI, 102 ca đơn vị BE, 270 ca tích hợp. Kiểm tra cả số ca bỏ qua (`skipped`). Xem [bộ kiểm thử tích hợp](test/) và [kiểm thử UI](https://github.com/orange-groups/orange-social-ui/tree/17bd241266c6bb3c08354f1da39a73b47accf6be/test).

## 8. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `ECONNREFUSED` khi truy cập CSDL | Kiểm tra `pg_isready`, cổng, tài khoản và tên CSDL trong `.env`. |
| Thiếu bảng, cột hoặc kiểu dữ liệu | Đối chiếu bước 4, tìm migration đầu tiên lỗi. Không dùng lệnh tạo mới trên production. |
| UI báo CORS hoặc không giữ phiên | Dùng `localhost` nhất quán cho UI và API; kiểm tra đúng cổng `FRONTEND_URL`, khởi động lại cả hai tiến trình. |
| Không nhận thư | Kiểm tra Redis, địa chỉ gửi, tên miền Resend và thư rác. Không ghi mã xác minh vào log. |
| Lỗi tải ảnh hoặc video | Kiểm tra Cloudinary, `identify`, `ffprobe`, `ffmpeg` và giới hạn tệp. |
| Thiếu `socket.io-client` | Kiểm tra thư mục UI nằm cạnh BE và đã chạy `npm ci` ở UI. |
| Jest bỏ qua nhiều ca | Cấp đủ hai biến kiểm thử và dùng đúng cụm tạm ở bước 7. |

## 9. Phát hành, sao lưu và phục hồi

1. Ghi lại SHA đang chạy, phiên bản CSDL và SHA dự kiến phát hành. Chạy kiểm thử, build cả hai kho và đọc các migration mới. Kiểm tra `.github/workflows/`, `railway.json` và `wrangler.jsonc` ở đúng phiên bản.
2. Sao lưu trước khi đổi lược đồ. Dùng hồ sơ kết nối PostgreSQL đã cấu hình trong `pg_service.conf` và `.pgpass` trên máy vận hành. `orange_source` là nguồn cần sao lưu, `orange_restore` là **CSDL trống khác** dành cho thử phục hồi. Xác nhận máy chủ và tên CSDL trước khi chạy.

```bash
(
  set -e
  umask 077
  file="orange-$(date -u +%Y%m%dT%H%M%SZ).dump"
  pg_dump -Fc -d 'service=orange_source' -f "$file"
  pg_restore --list "$file" >/dev/null
  pg_restore --exit-on-error --no-owner --no-privileges -d 'service=orange_restore' "$file"
  psql -X -d 'service=orange_restore' -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
)
```

3. Kiểm tra số bảng, số bản ghi quan trọng và thử đọc dữ liệu trên môi trường khôi phục tách biệt. Mã hóa và lưu bản sao ngoài máy chạy ứng dụng. Bản dump PostgreSQL không chứa tệp Cloudinary; cần chính sách sao lưu riêng cho media.
4. Triển khai BE lên Railway và UI lên Cloudflare theo cấu hình của từng kho. Cấp token qua kho bí mật của nền tảng. Kiểm tra các bước kiểm thử, migration và deploy thực sự hoàn tất trước khi xác nhận phát hành.
5. Kiểm tra `/health`, đăng nhập, đọc bảng tin, tải ảnh và gửi tin giữa hai tài khoản. Nếu có lỗi, tạm ngừng ghi khi cần, quay lại bản ứng dụng tương thích với lược đồ. Nếu phải phục hồi dữ liệu, đối chiếu các thay đổi phát sinh từ lúc sao lưu rồi mới chuyển kết nối sang CSDL đã kiểm chứng.

### Railway — `orange-social-be-v2`

- Dùng Node.js 22, `npm run build`, `node dist/main.js` và health check `/health`.
  Đặt `NODE_ENV=production`, `FRONTEND_URL` bằng origin HTTPS của frontend và
  cho domain Railway trỏ đến cùng cổng với `PORT`.
- Trong **Variables** của backend, đặt `DATABASE_URL=${{Postgres.DATABASE_URL}}`
  và `REDIS_URL=${{Redis.REDIS_URL}}` để sử dụng mạng riêng của Railway.
  Nếu `REDIS_URL` trống, xác minh email và khôi phục mật khẩu dùng
  `UPSTASH_REDIS_REST_URL` và `UPSTASH_REDIS_REST_TOKEN`. Khi Redis bị lỗi,
  backend giữ nguyên nhà cung cấp để tránh sử dụng lại mã một lần.
- V2 dùng cặp khóa JWT riêng. PostgreSQL là bản sao một lần từ Neon.
  Hai backend dùng chung Cloudinary và Resend; cần kiểm tra tham chiếu đến
  media ở cả hai database trước khi chạy tác vụ dọn dẹp.
- Cloudflare Worker `orange-social-api-v2` chuyển tiếp HTTP và WebSocket từ
  `https://orange-api.pandad.id.vn` đến Railway. Triển khai từ thư mục backend
  bằng `npx wrangler deploy --config deploy/cloudflare-api/wrangler.jsonc`.
  Chỉ thay `RAILWAY_HOST` khi chuyển sang một backend đã được kiểm thử.

### Health check

Đặt **Health Check Path** trên nền tảng triển khai là `/health`. `GET /health` và `HEAD /health`
trả HTTP 200 khi backend phản hồi, không yêu cầu đăng nhập và không lưu cache.
Endpoint chỉ kiểm tra tiến trình API, không gọi Neon hay dịch vụ bên ngoài.

```bash
curl -i http://localhost:3000/health
```

Ví dụ phản hồi `GET` ([OpenAPI](docs/health.openapi.yaml)):

```json
{"success":true,"data":{"status":"ok","timestamp":"2026-12-23T10:00:00.000Z"}}
```

## Checklist triển khai Orange Social

- [ ] Đọc [quy tắc dự án](AGENTS.md) và [checklist thực hiện task](docs/AGENT_GUIDE.md).
- [ ] Chọn module và làm theo [checklist triển khai từng module](docs/modules/README.md).
- [ ] Đối chiếu [API skeleton](docs/API_SKELETON.md) và [contract API chung](project-document.md).
- [ ] Chốt phạm vi, dependency và migration trước khi thay placeholder bằng logic thật.
- [ ] Ghi bằng chứng kiểm thử/nghiệm thu; không đánh dấu hoàn thành chỉ vì route/DTO đã có.

`PLAN.md` và `IMPLEMENTATION_PLAN.md` là checklist kế hoạch cục bộ khi có trong
workspace; tài liệu bàn giao trong `docs/` không phụ thuộc hai file này để build/test.
