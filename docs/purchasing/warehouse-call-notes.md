# Ghi chú hàng có sẵn tại kho trong bản gọi hàng

Cuối text Bali/Cừu gửi GMF có thêm mục “MẪU CÓ SẴN TẠI KHO”, gồm nhóm, mẫu
và kích thước khớp với các dòng mới. Theo yêu cầu cập nhật ngày 13/12, mẫu có
sẵn chỉ hiển thị ở phần kho, loại khỏi danh sách cần gọi và tổng số cần gọi.
Không ghi giảm/giữ hàng, không sửa Google Sheets và không khẳng định kho đủ
số lượng để đáp ứng toàn bộ đơn. Đây là loại theo sự hiện diện mẫu, không
phải tính số lượng thiếu theo tồn kho.

Sau khi toàn bộ tin gửi thành công, vẫn ghi nhận chống trùng cho mọi dòng đã
xử lý, gồm dòng có sẵn trong kho. Nếu tất cả đều có sẵn vẫn gửi phần kho và
thông báo không cần gọi thêm, rồi ghi nhận chống trùng. Tab lỗi không loại
dòng nào của tab đó khỏi danh sách cần gọi. Bản đã gửi giữ nguyên.

## Nguồn đọc

ID workbook do chủ hệ thống cung cấp được cấu hình server-side trong
`PURCHASING_WAREHOUSE_SPREADSHEET_ID`, không commit ID/link truy cập vào Git.
Không thay đổi quyền chia sẻ. Runtime đọc CSV của đúng hai tab:

| SKU | Tab | gid | Cấu trúc |
| --- | --- | --- | --- |
| tham_bali_to | Thảm bali | 0 | Cột A là nhóm; hàng 1 là kích thước; ô là danh sách mẫu |
| tham_cuu_to | tham_cuu_chan_giuong | 346944925 | Hàng 1 là kích thước; các ô dưới là mẫu; Bếp = Bếp Cừu |

Chỉ tải tab tương ứng với SKU có trong bản gọi, không gửi mã đơn/tên mẫu hay
thông tin shop vào URL Google. Không gửi cookie hoặc khóa ứng dụng tới Google.
Không gửi link truy cập toàn workbook vào GMF; tin ghi tên tab nguồn và thời
điểm đọc. Đường đọc hiện tại là CSV không yêu cầu đăng nhập; nếu quyền/định
dạng nguồn đổi thì báo chưa đọc được thay vì kết luận không có hàng.

Mỗi lần tạo bản mới, kể cả lịch tự động, đọc nguồn mới với no-store. Timeout
8 giây/tab, đọc song song, giới hạn 2 MiB/tab; không lưu toàn workbook vào DB.
Chỉ lưu kết quả khớp, tọa độ ô, trạng thái nguồn và thời điểm đọc trong metadata
run. Không có migration mới và không đổi lịch bốn lượt/ngày.

## Quy tắc khớp

- Đúng loại Bali/Cừu, nhóm, tên mẫu và kích thước; không so gần đúng hoặc bỏ nhóm.
- Chuẩn hóa đơn vị m/cm theo bộ chuẩn hóa kích thước hiện có.
- Không phân biệt hoa thường, khoảng trắng, gạch dưới/gạch nối; mã số nhận diện
  được 07/7, nhưng ký hiệu phần trăm vẫn có nghĩa (LC_1% khác LC_100%).
- Hậu tố số lượng `(n)`/`x n` chỉ dùng để đọc tên; `(0)` không xác nhận có sẵn.
  Không suy ra đủ số lượng khi ô không ghi số hoặc khi bản gọi nhiều hơn số tồn.
- Cùng mẫu xuất hiện ở nhiều đơn chỉ liệt kê một lần ở phần kho.
- Không dùng ô lỗi, chuỗi 404, link hoặc mã viết bằng dấu chấm chưa rõ như
  `3.8`, `16 (4). 17 (2)` để khẳng định có sẵn. Vẫn nhận diện phần rõ trong ô
  nếu được tách bằng dấu phẩy/chấm phẩy/xuống dòng. Tin ghi tọa độ ô cần kiểm tra.
- Tab Cừu không có cột nhóm con; hiển thị nhóm CỪU, không tự gán nhóm Bali.

Lỗi đọc một tab không ngăn đối chiếu tab còn lại. Bản gọi vẫn gửi, kèm cảnh báo
“chưa đối chiếu được”; không dùng cache cũ hoặc báo tồn bằng 0. Nếu đọc tốt mà
không khớp, chỉ ghi “chưa tìm thấy mục trùng” trong danh sách kho.

## Xem lại và kiểm chứng

Nút “Đối chiếu kho bản đang xem” cho active admin kiểm tra bản ready/sent theo
file hiện tại. Chỉ hiển thị kết quả mới, không sửa bản đã gửi, không thêm tin
GMF, không đổi ledger và không đọc lại Shopee.

Tests `warehouse.test.ts`: CSV quoted commas/newlines, hai cấu trúc tab, nhóm/
kích thước, mã 07/7, kitchen, dấu %, mục chưa rõ, số lượng 0, không gửi dữ liệu
đơn qua request Google, loại mẫu có sẵn khỏi danh sách cần gọi, giữ nguyên
số lượng dòng nguồn/chống trùng, toàn bộ có sẵn, tab lỗi/đổi định dạng và chỉ đọc Bali
khi bản gọi không có Cừu. Cùng các test calling/schedule/GMF/privacy/report:
34 tests đạt, TypeScript và ESLint đạt trước triển khai.

## Xác minh production 12/12/2026

Application commit `192f8c4` đã deploy READY. Workbook ID được cấu hình riêng
trong môi trường production. Đã dùng nút đối chiếu kho trên bản gọi sent để
đọc thật cả hai tab từ backend Vercel; UI hiển thị kết quả nhóm/mẫu/kích thước,
thời điểm đọc và các ô nguồn cần kiểm tra. Không coi kết quả chạy parser local
là bằng chứng backend đã đọc Google thành công; thao tác UI này đã xác nhận.

Endpoint check_stock không đăng nhập trả 401. Sau kiểm tra, tin sent vẫn 2,
daily ledger vẫn 110, số API Shopee của bản sent vẫn 84, report_text lịch sử
không bị viết lại. Lịch bốn lượt/ngày vẫn enabled, bắt đầu 13/12. Các bản mới
sẽ tự gắn ghi chú trước khi chia phần/gửi; không gửi lại bản cũ chỉ để thêm kho.
