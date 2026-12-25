# Tự lấy phí từ Shopee (FEES-1)

Thay cho việc tải file Salework mỗi tuần: hệ thống đọc phí của các đơn Shopee đã trả tiền,
ghép với giá vốn theo mã hàng, rồi tính lại lãi từng sản phẩm. Chỉ đọc.

## Lời gọi tới Shopee

Chỉ đọc, ba đường dẫn, mỗi đường dẫn một kiểu gọi, kiểm tra trước mỗi lần gọi (`fee-reader.ts`):

| Đường dẫn | Dùng để | Tình trạng |
| --- | --- | --- |
| `/api/v2/payment/get_escrow_list` | danh sách đơn đã trả tiền, 100 đơn một trang | `GET`, đã chạy trên production (12/2026) |
| `/api/v2/payment/get_escrow_detail_batch` | phí của 20 đơn một lần | `POST` với danh sách đơn trong nội dung gửi, vẫn là lệnh đọc; bị từ chối thì đọc từng đơn |
| `/api/v2/payment/get_escrow_detail` | phí của một đơn | `GET`, đã chạy trên production |

Cách đọc 20 đơn bị từ chối, hoặc lỗi 3 lần, thì lượt đó tự chuyển sang đọc từng đơn; tab Kết nối phí Shopee ghi rõ lý do. Tên khách, mã số thuế,
cách thanh toán bị bỏ ngay khi nhận, không lưu và không ghi log.

## Lịch

- Bật từng shop ở `/shopee/margins` (quyền `channel:manage`), mặc định tắt.
- Lần đầu đọc đơn trả tiền trong 44 ngày, sau đó mỗi ngày một lần lúc 05:00. Loại việc
  `order_fees_read`, độ ưu tiên 8: quảng cáo và đơn hôm nay chạy trước.
- Tắt toàn bộ: `SHOPEE_FEE_SYNC_ENABLED=false`.
- Trên 5% số đơn không đọc được thì lượt đọc báo lỗi và giữ nguyên số liệu cũ.

## Công thức

    giá trị đã đặt = tổng giá món sau giảm giá của shop
    giá trị bán    = giá trị đã đặt − hoàn tiền
    tiền nhận      = escrow_amount_after_adjustment + tiền tự nạp ví quảng cáo

Tiền nhận chia theo giá trị từng món, riêng phí tiếp thị liên kết Shopee đã ghi theo món. Quà
tặng giá 0 tính vào giá vốn của món đi kèm. Đơn hoàn tiền: hàng coi như về lại kho, không tính
giá vốn.

Lãi tính trên đơn đặt từ 43 đến 14 ngày trước. Ngày đặt lấy từ mã đơn, có thể lệch một ngày.

**Chưa kiểm chứng:** danh sách đơn đã trả tiền có thể thiếu đơn giao không thành. Vì vậy tỉ lệ đơn
thất thu không bao giờ thấp hơn tỉ lệ trong file Salework (nếu file mới hơn 90 ngày).

## Giá vốn

Shopee không có giá vốn, nên lấy từ Kế toán (FEES-3, migration 00094). **Chỉ đọc:** migration chỉ thêm view và hàm
SELECT, không thêm trigger, không ghi vào phiếu nhập, hóa đơn, công nợ, sản phẩm hay sổ giá vốn.

- `accounting_product_costs`: giá vốn hiện tại theo lần nhập gần nhất, cùng quy tắc VAT với trang Giá vốn sản phẩm
  (`src/lib/inventory-cost/purchase-cost.ts`; sửa một nơi thì phải sửa cả hai). Combo = tổng thành phần, thiếu giá một thành phần thì coi là chưa có.
- Khớp với đơn Shopee theo thứ tự: phân loại đã nối tay, mã hàng trùng nhau (không phân biệt hoa thường), phân loại đã nối tự động, mã theo
  bảng của Salework. Mã trùng hai sản phẩm thì không đoán.
- Mã có tên họa tiết sau dấu cách (`tham_2mx3m hoa_ 17_2mx3m`) mà không khớp đủ mã thì lấy giá của mã gốc trước dấu cách (FEES-4,
  migration 00095), với điều kiện mã gốc là mã của đúng một sản phẩm đang dùng. Giá nhập tay cho mã đầy đủ được ưu tiên hơn.
- Tab Giá vốn (`shopee_cost_coverage`) cho biết phần lấy từ Kế toán và các mã chưa lấy được, kèm lý do.

Mã nào Kế toán chưa có giá thì mới dùng bảng `shopee_sku_costs`, theo mã hàng, dùng chung mọi shop:

- không bắt buộc: tải file Đơn hàng Salework một lần: lấy giá gần nhất của từng mã, và mã Salework của từng phân loại;
- mã chưa có giá hiện ở `/shopee/margins` để nhập tay. Giá nhập tay không bị file ghi đè.

## Trang "Kết quả kinh doanh" (`/shopee/margins`, FEES-2)

Bố cục theo Salework Finance, năm tab: Kết quả kinh doanh, Thống kê sản phẩm, Giá vốn, Chi phí khác,
Kết nối phí Shopee. Hàm `shopee_business_days` trả một dòng cho mỗi shop mỗi ngày đặt đơn, `business.ts` cộng lại:

    Doanh thu  = giá trị sản phẩm − phí nền tảng (gồm thuế) − tiếp thị liên kết − voucher shop − chênh lệch vận chuyển
    Chi phí    = giá vốn + quảng cáo + chi phí khác
    Lợi nhuận  = Doanh thu − Chi phí

- **Hoàn thành:** đơn Shopee đã trả tiền, dùng phí thật.
- **Chờ xử lý / Dự kiến:** đơn chưa trả tiền, lấy từ dữ liệu đơn hàng và ước tính theo tỉ lệ phí gần
  đây của shop. Chưa trừ các đơn có thể bị hoàn.
- Như Salework, toàn bộ tiền quảng cáo trong kỳ được trừ vào phần Hoàn thành. Chi phí theo tháng
  cũng vậy.
- **Chi phí khác** (`shopee_operating_costs`): lương, mặt bằng… theo tháng, hoặc đóng gói theo đơn.
  Khoản tháng chia đều theo ngày, đủ tháng thì đúng số đã nhập. Khoản chung chia cho các shop theo
  giá trị bán trong kỳ đang xem, kể cả shop chưa có phí.
- **% doanh thu** (`shopee_other_cost_settings`, một dòng): điền thì chi phí khác = % × doanh thu cho mọi shop và mọi
  kỳ, danh sách khoản chi vẫn được giữ nhưng không cộng. Để trống thì dùng tổng các khoản chi.
- **ROAS hòa vốn:** nếu có % thì trừ đúng % doanh thu của từng sản phẩm. Nếu không, `otherCostRates` lấy các khoản của tháng này chia cho giá trị bán 30 ngày qua, ra tỉ lệ
  của từng shop. Trang Quảng cáo, Thống kê sản phẩm và "Việc tuần này" trừ tỉ lệ này; ở "Việc tuần này" nó
  thay cho mức tạm tính 6,6%. Không tính (giữ như khi chưa nhập) nếu có khoản tháng chung mà một shop chạy quảng cáo
  chưa có đơn hàng, hoặc chưa đủ 14 ngày đơn. Doanh số 30 ngày được nhớ 30 phút trên mỗi máy chủ để
  trang Quảng cáo không phải tính lại mỗi lần mở.
- Shop chưa có tỉ lệ phí bị bỏ khỏi tổng và được nêu tên. Phần chưa có giá vốn được báo bằng %.
- Khác Salework: chưa có Ví Shopee.

## Lưu trữ

Migration `00093_shopee_fee_sync.sql`. Kết quả mỗi ngày là một bản ghi trong
`shopee_margin_imports` với `source = 'shopee'`. Các trang ưu tiên bản này khi còn mới (7 ngày) và
đã có giá vốn, nếu không thì dùng file gần nhất. Dòng phí từng đơn giữ 180 ngày.

Kiểm thử: `fees.test.ts`, `business.test.ts`.
