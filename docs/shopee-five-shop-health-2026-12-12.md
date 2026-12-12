# Kiểm tra production 5 shop — 12/12/2026

Mọi thời điểm trong tài liệu dùng UTC+7.

## Phát hiện và khắc phục

Lúc 14:51, cả 5 shop đã connected, bật đồng bộ Ads/doanh số và không bị pause.
Tuy nhiên cấu hình rollout `SHOPEE_SYNC_SHOP_IDS` vẫn giới hạn ở shop pilot
congtrang carpet. Scheduler bỏ qua 4 shop; mỗi shop có 10 jobs pending, chưa
có doanh số hoặc Ads ngày 12/12. Không phải lỗi đăng nhập lại Shopee.

Đã cập nhật allowlist production sang đúng 5 shop hiện có và triển khai lại:
`dpl_9c8R32m87V7wyfjFpb1JdiGYk9u6`, READY, alias chính đang trỏ bản này.
Không đổi khóa/token, không tăng mức đồng thời, không sửa chiến dịch quảng cáo.
Giữ lịch sử và các bộ lọc dữ liệu tối giản hiện có; không chạy migration hay
script xóa dữ liệu.

## Bằng chứng kiểm tra

- Từ tick 14:53, worker nhận jobs của các shop vừa mở; scheduler skippedShops=0.
- Ads hôm nay đã có ở cả 5 shop; 4 shop mới có số liệu trong 14:53:12–14:53:34.
- CTV và RUGLUX hoàn tất HOT doanh số với watermark 14:53:27 / 14:53:25.
- Hai shop lớn tải lần đầu theo checkpoint; HOMIES hoàn tất 14:57:30 (1.308
  đơn được liệt kê), congtrangbedding hoàn tất 14:58:30 (1.205 đơn được liệt kê).
  Các shop nhỏ đã hoàn tất trước, không phải chờ hai shop lớn.
- Worker dùng 3 bursts, mỗi shop tối đa 1 job; quan sát thấy 2 HOT doanh số
  chạy cùng 1 job COLD Ads, phù hợp giới hạn nền tối đa 1.
- Tại 15:02:36 chưa có job báo lỗi mới hoặc log rate-limit trong lượt mở rộng.
- Không có job thuộc module đơn/tài chính cũ bắt đầu từ 14:53; không có snapshot
  order/escrow/return/return_logistics/income/payout mới trong lượt này.
- Trong 24 giờ trước có 3 log partial của shop pilot, gần nhất 00:30; các lượt
  sau đã thành công. Không dùng lỗi cũ làm bằng chứng sự cố hiện tại.

## Chu kỳ kế tiếp và trạng thái chốt 15:02:36

Tick 15:00 đã lên lịch HOT Ads/doanh số cho đủ 5 shop, không có lỗi enqueue.
Lượt lên lịch đồng thời HOT/COLD Ads mất khoảng 20 giây, lên lịch doanh số
thêm 6 giây; worker tiếp tục xử lý ở tick 15:01. Không coi đây là bằng chứng
đạt mục tiêu chờ p95 dưới 60 giây. Cả 5 shop đã hoàn tất lượt HOT doanh số
kế tiếp; không còn job pa_hot đang chờ/chạy.

| Shop | Watermark doanh số | Ads hôm nay cập nhật |
| --- | --- | --- |
| congtrang carpet | 15:01:19 | 15:02:22 |
| congtrangbedding | 15:01:25 | 15:01:19 |
| CTV Bedding & decor Store | 15:01:33 | 15:02:33 |
| HOMIES Bedding & Décor Store | 15:01:33 | 15:01:18 |
| RUGLUX | 15:01:14 | 15:01:22 |

Cả 5 kết nối vẫn connected. Backfill, metadata và Ads chiến dịch còn việc
nền; tổng Ads shop hôm nay đã có đủ. Không mô tả toàn bộ lịch sử/chiến dịch
là hoàn tất chỉ dựa vào tổng Ads. Lượt chốt vẫn không có job module cũ hoặc
snapshot đơn/tài chính mới từ 14:53.

Đây là quan sát khởi động sau mở rộng, chưa đủ chứng minh độ ổn định 24 giờ
hoặc cam kết p95 thời gian chờ. Doanh số giữ lịch 10 phút; Ads HOT giữ 15 phút.
Backfill lịch sử chạy nền nên hàng đợi nền còn việc không đồng nghĩa dữ liệu
hôm nay bị lỗi.
