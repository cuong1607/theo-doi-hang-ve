# Production: đồng bộ tối giản — kiểm tra một shop

Ngày 11/12/2026, giờ Việt Nam (UTC+7). Kết thúc kiểm tra khoảng 14:56.

## Trạng thái triển khai

- Supabase project `qjaopxeuftpsrcvrevyo`: migration `00086` đã áp dụng thành công.
- Production: https://theo-doi-hang-ve.vercel.app
- Bản cuối: `dpl_BGYLbd1Sx7uWpdkZ4N1hEUQ34DZn` (READY), build và health check đạt.
- Shop pilot: **congtrang carpet**, ID `a52ac737-6f1a-4af0-a9be-21d08b12196f`.
- 4 shop còn lại chưa kết nối. `SHOPEE_SYNC_SHOP_IDS` giới hạn worker chỉ chạy pilot.
- Cron `shopee-sync-scheduler` đã bật lại mỗi phút; worker 3, Ads tối đa 2.
- `SHOPEE_PRESERVE_HISTORY=true`: ngừng dọn lịch sử jobs/logs/snapshots/Ads theo giờ.
- Tất cả 9 trigger giá vốn đã tắt. Không chạy script purge, không DROP bảng.

## Kết quả chạy thật

| Luồng | Kết quả | Thời gian từ nhận việc đến hoàn tất | API |
|---|---|---:|---:|
| Đơn tối giản, khởi tạo hôm nay | success; 101 đơn đọc, 0 dòng lỗi | 12,57 giây | 5 |
| Đơn tối giản, lượt tăng dần tiếp theo | success; 11 đơn đọc, 0 dòng lỗi | 3,81 giây | 2 |
| Tổng quảng cáo hôm nay | success; 0 dòng lỗi | 2,70 giây | 1 |
| Chiến dịch quảng cáo hôm nay | success; 294 bản ghi, 0 dòng lỗi | 268,75 giây, gồm thời gian chủ động dừng lịch để vá giữ lịch sử | 6 |

Chiến dịch dùng 15,11 giây thực xử lý. Không dùng thời gian 268,75 giây để kết luận
SLO vì có khoảng dừng triển khai giữa hai phần việc. Chưa đo hiệu suất 5 shop cùng
kết nối, chưa có cơ sở cam kết p95 hoặc tốc độ cả ngày.

Mốc HOT tiến từ `2026-12-11T07:49:43Z` lên `2026-12-11T07:54:31Z`. Lượt thứ hai
chỉ đọc `07:39:43Z → 07:54:31Z`, có đúng khoảng chồng lấn 10 phút; không quét lại 48 giờ.

## Kiểm tra dữ liệu khách hàng

- Kiểm tra 126 dòng facts vừa thêm/cập nhật: 0 khóa thông tin khách hàng.
- Schema facts: 0 cột buyer/recipient/customer/phone/address/tracking/message_to_seller.
- Log mới của pilot: 0 khóa thông tin khách hàng theo danh sách kiểm tra.
- Snapshot phản hồi đơn nguyên bản mới: 0.
- Chỉ shop pilot có tác vụ mới trong khoảng kiểm tra.
- Thử ghi snapshot đơn bằng `service_role` với dữ liệu khách hàng GIẢ: bị chặn
  `raw_order_snapshot_disabled`; giao dịch probe đã rollback.
- Transport/reader/parser và đầu vào RPC cùng chọn các trường được phép; thông báo
  lỗi provider cho đơn không được chuyển nguyên văn sang log. Không gọi API vận đơn.
- Chỉ đọc số đếm/schema/metadata phục vụ audit; không xuất nội dung khách hàng.

Đây là kiểm tra dữ liệu **đồng bộ mới**. Không tuyên bố dữ liệu lịch sử cũ đã sạch;
người dùng yêu cầu giữ nguyên dữ liệu cũ, nên chưa chạy purge.

## Giữ dữ liệu cũ và sự cố phát hiện

| Dữ liệu cũ | Trước | Sau |
|---|---:|---:|
| Đơn chuẩn hóa cũ | 2.123 | 2.123 |
| Dòng hàng cũ | 2.642 | 2.642 |
| Snapshot đơn cũ | 2.121 | 2.121 |

Lượt scheduler đầu của bản đầu tiên vẫn có cơ chế housekeeping cũ và đã tự dọn
**10 dòng lịch sử tác vụ hết hạn**. Không có đơn, dòng hàng, snapshot, log hoặc
Ads theo giờ bị dọn trong lượt đó (retention các nhóm này đều bằng 0). Không thể
khẳng định 10 dòng lịch sử tác vụ còn nguyên hoặc đã được khôi phục.

Đã thông báo thiếu sót cho người dùng; thêm kiểm thử `history-hold.test.ts` và
triển khai bản giữ lịch sử làm mặc định trước khi khôi phục cron. Lượt kiểm tra
bản cuối trả HTTP 200, `pruned=0` và tất cả nhóm retention=0. Không chạy script
xóa snapshot/log cũ hoặc thao tác xóa bảng.

## Xác minh và theo dõi tiếp

139 kiểm thử đạt; ESLint/TypeScript đạt; PostgreSQL tạm đã kiểm tra migration,
luân phiên 5 shop, cap background, mốc chỉ tiến, đơn hủy và guard privacy. Hai bản
Vercel đều build thành công, bản cuối READY và health check OK.

Tại thời điểm kiểm tra 11/12, production ở chế độ **một shop pilot**.
Ngày 12/12, sau khi chủ hệ thống kết nối đủ 5 shop và yêu cầu kiểm tra đồng bộ,
đã mở allowlist sang đúng 5 shop; xem [báo cáo mở rộng](shopee-five-shop-health-2026-12-12.md).
Khi người dùng muốn mở rộng, kết nối các shop và nới allowlist có kiểm soát, sau đó
đo thời gian chờ/độ mới/rate limit. Giữ `SHOPEE_PRESERVE_HISTORY=true` cho đến khi
có yêu cầu dọn dữ liệu riêng.
