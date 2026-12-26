<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Checklist triển khai Orange Social

- [ ] Đọc [quy tắc dự án](AGENTS.md) và [checklist thực hiện task](docs/AGENT_GUIDE.md).
- [ ] Chọn module và làm theo [checklist triển khai từng module](docs/modules/README.md).
- [ ] Đối chiếu [API skeleton](docs/API_SKELETON.md) và [contract API chung](project-document.md).
- [ ] Chốt phạm vi, dependency và migration trước khi thay placeholder bằng logic thật.
- [ ] Ghi bằng chứng kiểm thử/nghiệm thu; không đánh dấu hoàn thành chỉ vì route/DTO đã có.

`PLAN.md` và `IMPLEMENTATION_PLAN.md` là checklist kế hoạch cục bộ khi có trong
workspace; tài liệu bàn giao trong `docs/` không phụ thuộc hai file này để build/test.

## Project setup

```bash
$ yarn install
```

### Dữ liệu mẫu cho bảng tin

`npm run seed:social -- --apply` đọc `DATABASE_URL` và `SEED_OWNER_EMAIL` từ môi trường. Chủ tài khoản phải tồn tại. Script tạo 20 hồ sơ mẫu, 60 bài công khai và các cặp bạn bè hai chiều, gồm 5 người kết bạn với chủ tài khoản. Email dùng miền `.test`, mật khẩu ngẫu nhiên không được lưu lại dưới dạng rõ. Chạy lại chỉ kiểm tra bộ dữ liệu hiện có, không đặt lại các thay đổi của người dùng. Nếu dữ liệu thiếu hoặc xung đột, giao dịch bị hủy.

Mặc định chỉ cho phép chạy trên máy cục bộ. Với Neon phải có phê duyệt cho đúng database và thêm `--confirm-neon`. Script không tự đọc file `.env`.

## Compile and run the project

```bash
# development
$ yarn run start

# watch mode
$ yarn run start:dev

# production mode
$ yarn run start:prod
```

## Run tests

```bash
# unit tests
$ yarn run test

# e2e tests
$ yarn run test:e2e

# test coverage
$ yarn run test:cov
```

Một nửa bộ e2e (các suite dùng cơ sở dữ liệu cô lập) chỉ chạy khi có
PostgreSQL tạm trên `127.0.0.1:54937`; nếu thiếu, chúng **bị bỏ qua chứ không
báo lỗi**. Chạy đầy đủ 28 suite / 270 test:

```bash
initdb -D /tmp/orange-pg/data -U postgres --auth=trust -E UTF8
pg_ctl -D /tmp/orange-pg/data -l /tmp/orange-pg/pg.log \
  -o "-p 54937 -k /tmp/orange-pg -c listen_addresses=127.0.0.1" start

FULL_TEST_PG_URL=postgres://postgres@127.0.0.1:54937/postgres \
G1_TEST_PG_URL=postgres://postgres@127.0.0.1:54937/postgres \
  npm run test:e2e
```

Workflow `deploy-railway.yml` dựng sẵn service PostgreSQL này và **fail nếu còn
bất kỳ test nào bị bỏ qua**.

## Migrations

`npm run migrate` tự quét thư mục `migrations/`, áp dụng theo thứ tự tên tệp và
ghi lại vào bảng `schema_migrations`. Thêm tệp `.sql` mới là đủ — không cần sửa
script. Lần chạy đầu trên một cơ sở dữ liệu đã migrate bằng tay, script dò các
đối tượng mốc (`BASELINE_SENTINELS`) để nhận diện `0001`–`0009` đã áp dụng và
không chạy lại.

## Deployment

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

Đặt **Health Check Path** trên Render là `/health`. `GET /health` và `HEAD /health`
trả HTTP 200 khi backend phản hồi, không yêu cầu đăng nhập và không lưu cache.
Endpoint chỉ kiểm tra tiến trình API, không gọi Neon hay dịch vụ bên ngoài.

```bash
curl -i http://localhost:3000/health
```

Ví dụ phản hồi `GET` ([OpenAPI](docs/health.openapi.yaml)):

```json
{"success":true,"data":{"status":"ok","timestamp":"2026-12-23T10:00:00.000Z"}}
```

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ yarn install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
