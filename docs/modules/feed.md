# Guide triển khai Feed

[Mục lục module](README.md)

## 1. Module dùng để làm gì?

Trả danh sách bài phù hợp để FE cuộn liên tục. Feed gọi PostsService kiểm tra
quyền và lấy dữ liệu; recommendation chỉ cung cấp ứng viên/thứ tự.
Ba nguồn dữ liệu của `/home`:

- Khách: `GET /public/posts`, chỉ lấy bài công khai theo thời gian.
- Thành viên: `GET /feed` lấy bài của bạn bè theo thời gian; `GET /feed/recommended` xếp hạng theo quan hệ, tương tác và độ mới. Thứ tự được lưu theo phiên 30 phút, quyền xem được kiểm tra lại mỗi trang. Xem [G8](../FULL_FEATURE_CONTRACTS.md#g8-recommended-feed-including-feed-07).
- `PUT /feed/hidden/:postId` ẩn một đề xuất của người dùng hiện tại; `DELETE` cùng đường dẫn để hoàn tác.

Giao diện tự tải tiếp khi đến gần cuối trang, giữ nút tải thủ công và dừng tự tải nếu cần thử lại. Bài vừa đăng xuất hiện ngay đầu tab Dành cho bạn; làm mới sẽ lấy thứ tự từ phiên mới của máy chủ.

## 2. Trình tự triển khai theo API

### API 1 — GET /feed

**Input:** Bearer token và query dưới đây, không nhận userId của người khác.

```json
{ "limit": 10, "cursor": null }
```

Query qua URL, bỏ cursor trang đầu; limit mặc định 10, tối đa 50.

**Output — HTTP `200 OK`:**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "<post-uuid>",
        "author": { "id": "<author-uuid>", "username": "an", "fullName": "Nguyễn An", "avatarUrl": null },
        "content": "Chào buổi sáng!", "privacy": "public", "reactionCount": 0, "commentCount": 0,
        "createdAt": "2026-11-11T08:00:00.000Z", "updatedAt": "2026-11-11T08:00:00.000Z",
        "permissions": { "canEdit": false, "canDelete": false }
      }
    ],
    "nextCursor": "<opaque-cursor>", "hasMore": true
  }
}
```

Checklist thiết kế ban đầu (tên hàm và phương án provider có thể khác mã hiện tại):

- [ ] Controller
  - [ ] Validate query, lấy viewer từ JWT rồi gọi `getFeed()`.
- [ ] Latest và cursor
  - [ ] Hoàn thành PostsService.listLatestVisible/listVisibleByIds và visibility trước.
  - [ ] Implement cursor version/kind/viewer/mode/session/asOf/after/sourceCursor, validate size/UUID/ngày; cursor hỏng/khác viewer trả 400.
  - [ ] `getLatestPage()` chốt asOf trang đầu, keyset createdAt/id; giữ mode/asOf xuyên trang.
- [ ] Recommendation
  - [ ] Chốt contract provider thật về timeout/batch/session/order/cursor/dedupe; không bịa URL hoặc fake provider.
  - [ ] `getRecommendedPage()` validate/bound candidate IDs, lọc trùng batch và recheck visibility qua PostsService.
  - [ ] Giữ thứ tự nguồn, refill có budget (đề xuất 3 batch/request), cursor đi đúng phần đã tiêu thụ, không bỏ ứng viên chưa trả.
  - [ ] Chặn cursor không tiến/loop/hasMore mâu thuẫn; trang ít hoặc rỗng vẫn có nextCursor nếu nguồn còn và cursor tiến hợp lệ.
  - [ ] Lỗi trang đầu có thể chọn latest; giữa phiên ranked trả 503, không đổi mode âm thầm.
- [ ] FE
  - [ ] Infinite scroll theo cursor tuần tự, không gọi song song cùng trang; dedupe theo postId.
  - [ ] Giữ danh sách khi trang sau lỗi, có retry/tải thêm; bỏ response cũ khi refresh/đổi tài khoản.
- [ ] Kiểm thử
  - [ ] Test latest nhiều trang/timestamp trùng, cursor khác viewer và bài đổi quyền/xóa/unfriend.
  - [ ] Test provider timeout/duplicate/loop, refill budget/order và không bỏ bài khi chạm page limit.
  - [ ] Test fallback trang đầu khác lỗi giữa session; dedupe một request không đủ chứng minh dedupe toàn phiên.

## 3. Nghiệm thu

- [ ] Cuộn nhiều trang không trùng/lộ bài sai quyền, lỗi không làm mất bài đã tải.
- [ ] Hoàn tất [checklist chung](README.md#checklist-hoàn-tất-mỗi-module), nêu rõ recommendation đã có provider thật hay mới latest.
