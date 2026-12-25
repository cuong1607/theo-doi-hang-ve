# Đồng bộ tối giản cho 5 shop

## Phạm vi bản thay đổi

Chỉ sử dụng Ads và `product_sales_facts_read` / `product_extra_info_read`.
Worker ứng dụng không còn tạo bộ xử lý đơn hàng, tài chính, hoàn trả và giá vốn cũ.
`SHOPEE_LEGACY_MODULES_ENABLED=true` không thể bật lại các module đó. Quyền và menu
giá vốn đã gỡ; migration tắt cả 9 trigger tính giá vốn tự động. (COST-VIEW-1: trang
`/inventory/costs` đã mở lại cho quản trị, **chỉ đọc**; giá vốn hiện tại lấy trực tiếp từ phiếu
nhập gần nhất, xem `src/lib/inventory-cost/purchase-cost.ts`. Trigger vẫn tắt.) Các bảng cũ được
giữ lại để kiểm tra phụ thuộc trước khi xóa, không dùng làm nguồn cho đồng bộ mới.

## Dữ liệu và bảo vệ thông tin khách hàng

- Request chi tiết đơn chỉ yêu cầu `item_list`, không yêu cầu người mua, người nhận,
  địa chỉ, ghi chú hoặc gói hàng/mã vận đơn.
- Shopee có thể trả trường mặc định ngoài yêu cầu. `order-privacy.ts` chọn từng
  trường được phép ngay ở transport; reader và parser áp dụng lại bộ lọc.
- Giữ mã đơn/dòng hàng, mã sản phẩm/phân loại, tên sản phẩm/phân loại, SKU, số lượng,
  đơn giá gốc/giảm, tiền tệ và metadata trạng thái/thời gian dùng để đồng bộ, tính
  doanh số và xử lý đơn hủy. Không có khách hàng hoặc mã vận đơn trong dữ liệu mới.
- Không lưu phản hồi đơn nguyên bản. Migration chặn ghi snapshot đơn ở DB, kể cả
  nếu code cũ chạy nhầm. Thông báo lỗi API đơn không lấy nội dung provider; giữ
  phân loại retry/rate limit. Bộ ghi facts chỉ chuyển các khóa được cho phép.
- Các snapshot, log và bảng lịch sử trước bản thay đổi **chưa bị xóa**. Không thể
  kết luận dữ liệu cũ sạch chỉ dựa trên bộ lọc của luồng mới. Dùng bước dọn riêng
  dưới đây sau khi kiểm tra phạm vi; không tải nội dung khách hàng ra để kiểm tra.

## Ưu tiên và chia lượt

1. Tổng quảng cáo hôm nay và doanh số tăng dần cùng nhóm ưu tiên cao (2–3).
2. Quảng cáo theo giờ là nhóm tiếp theo (4–5).
3. Ngày cũ, danh mục và tải lịch sử chạy nền, tối đa 1 tác vụ nền đang chạy.

Trong mỗi nhóm, PostgreSQL chọn shop lâu chưa được phục vụ trước, rồi mới xét
ưu tiên cụ thể/thời điểm chờ. Mỗi shop tối đa một tác vụ. Khi nhường lượt, trạng
thái lượt của shop đã được ghi nên shop lớn không nhận liên tục các lô trước shop
khác. Không ngắt tác vụ đang chạy giữa lệnh API; phần việc nền có ngân sách 8 giây,
luồng mới 10 giây và doanh số tối đa 3 API/lượt, sau đó lưu tiến độ và nhường lượt.

Mặc định bộ xử lý hiện đại chạy 3 tác vụ, Ads tối đa 2. Nếu có cấu hình rõ
`SHOPEE_SYNC_GLOBAL_WORKERS`, tôn trọng cấu hình đó. Khi có rate limit gần đây chỉ
chạy một bộ xử lý. Đây là giới hạn tác vụ, không phải cam kết số request/giây.

Các shop mặc định đến hạn cùng phút, có jitter 0–20 giây. `sync_slot` đã đặt thủ
công vẫn được tôn trọng; muốn bỏ giãn lịch cũ cần đưa nó về NULL. Doanh số lên lịch
10 phút; Ads giữ chu kỳ 15 phút. Không rút chu kỳ Ads dưới giới hạn đã kiểm chứng.

## Mốc đồng bộ và tính chính xác

- Lần đầu đọc các đơn được cập nhật từ đầu hôm nay theo giờ Việt Nam.
- Sau đó đọc từ `sales_hot_watermark_at` trừ 10 phút đến mốc bắt đầu đã đóng băng.
- Sau gián đoạn, cửa sổ một ngày được xử lý từ mới về cũ, không bỏ phần còn thiếu.
- Chỉ tiến mốc sau khi TẤT CẢ trang/chi tiết trong phạm vi đã lưu sạch lỗi; đơn thiếu
  trong phản hồi cũng là lỗi. Retry tiếp tục cùng cửa sổ, không kéo mốc đến hiện tại.
- Mốc ghi bằng GREATEST nên lượt hoàn tất muộn không kéo mốc lùi. Lượt backfill/cold
  không được đẩy mốc HOT. UI độ mới cũng dùng mốc HOT, không dùng thời điểm hoàn tất
  việc đọc lịch sử.
- COLD vẫn đọc cập nhật 8 ngày gần nhất để đối soát. Backfill 30 ngày giữ ở làn nền.
  Migration xóa dấu phủ lịch sử nếu đã ngừng HOT trên 8 ngày để báo cáo không giả
  định khoảng gián đoạn đã được phủ; lịch sử được tải lại ở nền.

## Đưa lên bản chạy

1. Kiểm tra trạng thái kết nối 5 shop, schema đã đến migration 00085. Lần audit
   gần nhất, cả 5 kết nối đều `disconnected`; chưa có bằng chứng đo tốc độ mới trên
   Shopee thật.
2. Tạm dừng scheduler và chờ worker cũ kết thúc. Áp dụng migration
   `00086_minimal_sales_fair_sync.sql`, sau đó triển khai application cùng bản này.
   Migration thêm cột/RPC nên phải có schema mới trước khi chạy application mới.
3. Cấu hình `SHOPEE_ADS_DATA_SOURCE=real`, `ADS_AUTO_SYNC_ENABLED=true`,
   `PRODUCT_SALES_SYNC_ENABLED=true`. Giữ `ADS_GLOBAL_API_CONCURRENCY=2`; có thể đặt
   `SHOPEE_SYNC_GLOBAL_WORKERS=3`. Không thay khóa/API hoặc tự kết nối lại shop.
4. Khôi phục scheduler, kiểm tra trạng thái kết nối và công tắc từng shop. Tác vụ
   cũ bị hủy, không được hồi sinh. Không có thao tác sửa chiến dịch Shopee.
5. Đo 24 giờ: thời gian chờ từng shop/nhóm, thời gian thực xử lý, số API, rate limit,
   watermark, lỗi/thiếu đơn và độ mới. Mục tiêu thử nghiệm: p95 chờ tác vụ hôm nay
   dưới 60 giây, không để tải lịch sử chiếm hết slot. Không hứa SLO trước khi đo.

## Giữ lịch sử trong production

`SHOPEE_PRESERVE_HISTORY=true` (mặc định) chặn dọn jobs, logs, snapshot API,
Ads theo giờ và snapshot extra-info sản phẩm. Chỉ cho phép dọn khi được duyệt riêng
và đặt cờ này thành false. Lần thử production đầu đã phát hiện cơ chế dọn cũ tự xóa
10 bản ghi lịch sử tác vụ hết hạn; không xóa đơn, dòng hàng hoặc snapshot đơn.
Bản sửa tiếp theo chặn cả việc dọn tự động này.

## Dọn code và database cũ

Không dùng `DROP ... CASCADE`: đơn hàng cũ nối với tài chính, hoàn trả, tồn tính giá
vốn, SKU/combo và các view/RPC. Chỉ xóa bảng sau khi liệt kê phụ thuộc và chứng minh
không còn đường dùng. Không xóa phiếu nhập, hóa đơn NCC, thanh toán, danh mục,
kết nối shop, Ads hoặc `shopee_product_sales_facts`.

`scripts/shopee/purge-legacy-order-snapshots.sql` là bước **tùy chọn có tính xóa dữ
liệu**, yêu cầu xác nhận riêng ở phiên SQL. Chạy truy vấn xem trước trước, xác nhận
phạm vi và chính sách lưu trữ, rồi mới chạy phần xóa. Nó chỉ dọn snapshot/log của
luồng cũ, chưa DROP bảng hoặc xóa dữ liệu đơn đã chuẩn hóa. Chưa chạy trên cloud.

## Kiểm tra

- `minimal-sync.test.ts`: API có PII, lỗi có PII vẫn giữ phân loại retry, không lưu
  vận đơn, cửa sổ tăng dần, resume, mốc đóng băng, không tiến mốc khi thiếu đơn.
- Kiểm thử planning/Ads/permissions/app shell và TypeScript/ESLint.
- `scripts/shopee/check-minimal-sync-sql.mjs <path-to-pglite/dist/index.js>`: migration
  và hàng đợi PostgreSQL độc lập trên dữ liệu giả, luân phiên 5 shop, giới hạn slot,
  chặn snapshot/legacy, mốc chỉ tiến, SKU/tiền, đơn hủy và trigger giá vốn đã tắt.
  Bộ kiểm tra dùng PGlite tạm thời; không cần hoặc đọc credentials cloud.
- Docker/Supabase local chưa chạy trong môi trường kiểm tra; bộ PostgreSQL tạm
  không thay thế kiểm tra tích hợp với toàn bộ schema/RLS trên staging.
