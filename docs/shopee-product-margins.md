# Phí sàn & lãi theo sản phẩm Shopee (MARGIN-1)

Trang `/shopee/margins` (quyền `cost:view`, lưu cần `channel:manage`) nhận file Excel
Salework và cho ra lãi trước quảng cáo, ROAS hòa vốn của từng sản phẩm. Trang Ads dùng
số này cho cột "ROAS hòa vốn", cảnh báo "Dưới hòa vốn" và gợi ý "Còn dư lãi".

Từ FEES-1, phí có thể được đọc thẳng từ Shopee mỗi ngày; file Salework khi đó chỉ cần để nạp
giá vốn và đối chiếu. Xem [shopee-fee-sync.md](shopee-fee-sync.md).

## File

Salework Tài chính → Báo cáo kết quả kinh doanh → tab **Đơn hàng** → Xuất excel.
Không dùng file "Top 20 sản phẩm" (chỉ có 20 dòng). API mở của Salework không có phí
sàn (xem tài liệu 25/12/2026).

- File được đọc **trong trình duyệt** (`salework-orders.ts`): file có tên khách, mã
  đơn, và lớn hơn giới hạn 4,5 MB của Vercel. Máy chủ chỉ nhận số tổng theo sản phẩm.
- Chỉ dùng đơn `THÀNH CÔNG` và `THẤT THU`; đơn chưa xong bị bỏ qua và được đếm.
- Cột "Nạp ví QC" được cộng trả lại, để tiền quảng cáo không bị trừ hai lần.
- Đơn nhiều sản phẩm được chia theo giá bán / giá vốn thường của từng món. Món không
  bao giờ bán riêng (quà tặng) được ước từ giá vốn của nó.
- Đối chiếu file 10/11–10/12/2026 với báo cáo Top 20 của Salework: tỉ lệ lãi lệch tối đa
  0,3 điểm % trên cùng loại đơn; 1 điểm % khi tính cả đơn thất thu.

## Công thức (`margin.ts`)

    lãi %        = (doanh thu Shopee trả − giá vốn) ÷ giá trị bán
    ROAS hòa vốn = giá trị đã đặt ÷ (doanh thu Shopee trả − giá vốn − chi phí khác)

"Giá trị đã đặt" là giá trị bán, trong đó đơn thất thu được tính theo giá bán thường:
Salework ghi phần lớn đơn này bằng 0, còn doanh số quảng cáo của Shopee (theo hiểu biết
hiện tại, chưa kiểm chứng) vẫn tính. Sản phẩm hay bị hoàn vì vậy cần ROAS cao hơn.

Là số **ước tính**: doanh số quảng cáo còn gồm đơn bị hủy trước khi giao (không có trong
file) và sản phẩm khác mua cùng lúc. Vì vậy gợi ý luôn giữ ROAS cao hơn hòa vốn ít nhất 20%. Dưới 20 đơn,
thiếu giá vốn, hoặc chiến dịch có sản phẩm chưa biết lãi: chỉ hiện để tham khảo.
Chưa kiểm tra chi phí Ads mà Shopee trả về đã gồm VAT hay chưa.

## Lưu trữ

Migration `00091_shopee_product_margins.sql` (chỉ thêm mới): mỗi lần tải là một bản ghi
kèm các dòng sản phẩm, lưu trong một giao dịch; mỗi shop dùng lần tải gần nhất. File
không khớp sản phẩm quảng cáo nào của shop đã chọn thì bị từ chối. Trước khi chạy
migration, trang Ads vẫn hoạt động và chỉ ẩn phần lãi.

Phần đọc file không gọi Shopee.
