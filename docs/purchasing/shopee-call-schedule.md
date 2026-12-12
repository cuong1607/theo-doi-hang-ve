# Lịch gọi hàng Shopee → GMF

Giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7), hằng ngày, bắt đầu **13/12/2026**.

| Bắt đầu quét | SKU | Phạm vi gọi |
| --- | --- | --- |
| 06:20 | tham_bali_to + tham_cuu_to | Tổng hợp toàn bộ đơn đủ điều kiện đầu ngày |
| 11:30 | tham_bali_to + tham_cuu_to | Chỉ số lượng chưa gọi trong ngày |
| 14:00 | tham_bali_to | Chỉ số lượng chưa gọi trong ngày |
| 14:45 | tham_bali_to | Chỉ số lượng chưa gọi trong ngày |

Mỗi lượt đọc trực tiếp đủ 5 shop, chỉ READY_TO_SHIP / PROCESSED; giữ phạm vi
quét 90 ngày của bản thử. Tiếp tục bỏ Cừu 40×40/40×60. Không dùng OpenAI,
không lưu thông tin khách hàng. Đây là giờ bắt đầu quét; gửi text vào nhóm GMF
duy nhất sau khi đọc và kiểm tra dữ liệu xong. Không gửi tin trống khi không có
hàng mới.

## Ngày gọi hàng và chống trùng

Ngày gọi bắt đầu lúc 06:20. Cùng một ngày dùng daily ledger chung cho các lượt
tự động và thủ công. Sáng hôm sau, các đơn còn đủ điều kiện được tổng hợp lại;
không bị ledger hôm trước chặn. Các lượt sau trừ đúng số lượng đã gửi trong
ngày, kể cả hai SKU ở buổi sáng và chỉ Bali ở buổi chiều. Tăng số lượng chỉ gọi
phần tăng. Khóa dòng gồm cả shop, mã đơn và định danh sản phẩm/phân loại.

Chỉ sau khi mọi phần tin được Zalo chấp nhận mới finalize ledger trong một
transaction. Timeout/mất xác nhận gửi chuyển uncertain và dừng; không tự gửi
lại tin chưa rõ kết quả. Lượt cùng ngày/khung giờ chỉ có duy nhất một run,
kể cả khi cron gọi lặp, worker khởi động lại hoặc request bị mất phản hồi.

## Chạy nền

Migration 00089 tạo native pg_cron `purchasing-shopee-calls` mỗi phút. Hàm cron
chỉ gọi app khi đến lượt hoặc có công việc tiếp tục; trước ngày kích hoạt và
khi mọi lượt trong ngày đã xong thì trả not_due. URL được suy ra từ origin
scheduler Shopee đang có trong Vault, dùng secret nội bộ hiện hữu; không tải
hoặc in giá trị secret ra ngoài. Probe chỉ đọc cấu hình, không tạo run/gửi tin.

Endpoint `/api/internal/purchasing/shopee-call` xác thực Bearer trước khi chạy
`after()`. Mỗi burst giữ lease lịch 90 giây, thực hiện các bước trong ngân sách
35 giây và lưu checkpoint; tick sau tiếp tục. Không cần mở trình duyệt. Các
lượt đến hạn được xử lý theo thứ tự; lúc dịch vụ gián đoạn không tạo bản trùng.
Tài khoản chủ lịch phải còn active admin ở mỗi tick.

Bản nháp chưa gửi của ngày gọi cũ được đổi trạng thái cancelled khi bắt đầu
ngày mới, giữ nguyên text/lịch sử. Bản đã gửi một phần hoặc uncertain không
bị hủy để nhường chỗ: dừng và yêu cầu đối chiếu. Bản nháp thủ công trong cùng
ngày có thể tạm giữ lịch; giao diện hiển thị `manual_run_pending` để xử lý.

Lỗi tạm thời thử lại có khoảng chờ, tối đa 3 lỗi liên tiếp. Mẫu không nhận diện
hoặc gửi chưa rõ kết quả dừng ngay, không tự bỏ dòng để gửi thiếu. Không có
thao tác sửa đơn, thanh toán hoặc thay đổi quảng cáo.

## Migration và kiểm chứng

Migration thêm call_date/source/slot/SKU vào run, tạo daily ledger, bảng trạng
thái lịch và slot. Backfill daily ledger từ các run sent; giữ lifetime ledger
và mọi bản gọi cũ. RLS và quyền server-only áp dụng cho cả bảng/RPC mới.

Tests: giờ UTC/VN, ranh giới 06:20, bật từ ngày sau, bốn khung giờ, chỉ Bali buổi
chiều, không xác thực/đưa Cừu vào lượt Bali, bỏ trùng cùng ngày và gọi lại ngày
mới. SQL trên PostgreSQL tạm kiểm tra daily ledger qua hai ngày, finalize lặp,
unique slot và constraint cấm Cừu vào slot chiều. Callback cron kiểm tra bằng
HTTP giả: không gọi sớm, suy ra đúng URL, truyền đúng Bearer và probe.

## Kích hoạt production ngày 12/12/2026

- Migration 00089 đã áp dụng, application commit `6a50270` đã deploy READY.
- Đã bật `enabled=true`, `enabled_from_date=2026-12-13`, chủ lịch là tài khoản
  active admin đã thực hiện bản gọi hàng thử thành công.
- Native cron active, chạy mỗi phút; lần kiểm tra 16:40:00 có status succeeded.
- Probe qua chính hàm cron dùng Vault nhận HTTP 200, không timeout; ứng dụng
  trả enabled=true, bắt đầu 13/12 và đúng các SKU của bốn lượt. Gọi endpoint
  không có xác thực trả 401. Probe không quét đơn/gửi tin.
- Hàm cron thường trả not_due trong ngày 12/12; scheduled runs vẫn 0, tin sent
  vẫn 2. Daily ledger đã chuyển đúng 105 khóa / 110 sản phẩm của bản thử ngày
  12/12, không mất lịch sử hoặc gửi lại khi bật lịch.
- 21 unit tests liên quan đạt, TypeScript/ESLint đạt; SQL tests ledger cũ,
  daily ledger và callback giả trên PostgreSQL tạm đều đạt.

Lượt hẹn thực tế đầu tiên là 06:20 ngày 13/12; kiểm chứng kích hoạt không được
coi là đã quan sát một báo cáo tự động tương lai gửi thành công.
