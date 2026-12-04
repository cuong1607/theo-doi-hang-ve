# HƯỚNG DẪN SỬ DỤNG MODULE GỌI HÀNG — DÀNH CHO ADMIN

Tài liệu hướng dẫn quản trị viên (role `admin`) quản lý danh mục, kích thước, đồng bộ size, import ảnh hàng loạt và tạo đơn gọi hàng trên máy tính tại `https://theo-doi-hang-ve.vercel.app/apps/purchasing`.

---

## 1. Quản lý nhóm & kích thước mặc định (`/apps/purchasing/groups`)

1. **Tạo / Sửa nhóm:** bấm **Thêm nhóm** để nhập mã nhóm IN HOA (VD: `ARAP`, `CCSILI`), tên hiển thị, thứ tự và danh sách size mặc định ban đầu.
2. **Chỉnh sửa kích thước mặc định:** bấm nút **Size** trên dòng nhóm:
   - Nhập **Size chuẩn** (VD: `160x230`), **Nhãn hiển thị** (tùy chọn nếu muốn quy đổi trên ảnh/text, VD `M2` — để trống sẽ dùng đúng size chuẩn), thứ tự và bật/tắt.
   - Khi lưu, chọn một trong hai cách:
     - **Chỉ cập nhật kích thước mặc định của nhóm** (không đụng sản phẩm hiện tại).
     - **Tự động đồng bộ các mẫu chế độ kế thừa (`inherit`)** — hoặc bấm **Lưu & xem trước đồng bộ** để mở bảng Preview đầy đủ.
3. **Đồng bộ kích thước xuống các mẫu đã có (nút `Đồng bộ`):**
   - **Bổ sung kích thước còn thiếu (Khuyến nghị):** chỉ tạo thêm các size nhóm chưa có trên mẫu; giữ nguyên size riêng và không tự bật lại size đã ẩn thủ công.
   - **Thay thế bằng kích thước nhóm:** bật đủ size nhóm và ẩn (không xóa cứng) các size nằm ngoài nhóm — có cảnh báo và bảng Preview chi tiết trước khi bấm **Xác nhận đồng bộ**.
   - Có thể chọn phạm vi: **Chỉ mẫu kế thừa (`inherit`)**, **Tất cả mẫu trong nhóm**, hoặc **Chọn từng mẫu cụ thể**, và tùy chọn tick **Chuyển sang chế độ kế thừa (`inherit`)** để mẫu tự động đồng bộ ở các lần cập nhật sau.

---

## 2. Quản lý mẫu sản phẩm & Ảnh (`/apps/purchasing/catalog`)

- Chuyển đổi giữa **Grid view** và **Table view**, lọc theo nhóm, kích thước, trạng thái (Hoạt động / Đã ẩn / Tất cả) hoặc tìm theo tên có dấu / không dấu.
- **Tạo / Sửa mẫu:** upload ảnh gốc (JPG, PNG, WEBP ≤ 5 MB) — hệ thống tự động tạo thumbnail tối ưu. Có thể chỉnh sửa tên mẫu (giữ nguyên số 0 đầu như `01`, `02`, `08`), thay ảnh an toàn, cấu hình danh sách kích thước riêng hoặc ẩn/hiện mẫu & từng variant.
- **Thao tác hàng loạt (Bulk Actions):** tick chọn nhiều mẫu để ẩn/kích hoạt, thêm size, ẩn size, áp dụng size nhóm, thay thế size hoặc chuyển nhóm.

---

## 3. Import ảnh hàng loạt từ thư mục (`/apps/purchasing/import`)

1. Chọn **Chọn thư mục** (hoặc kéo thả thư mục ảnh `NHOM/ten_mau.jpg` hoặc nhiều thư mục nhóm cùng lúc).
2. Hệ thống tự lọc bỏ file hệ thống (`Thumbs.db`, `.DS_Store`), xem trước danh sách mẫu mới / trùng lặp / gần giống.
3. Kiểm tra kích thước áp dụng cho từng nhóm:
   - Giữ nguyên bộ size mặc định của nhóm → sản phẩm mới tự động gắn chế độ **`inherit`**.
   - Nhập bộ size riêng khác mặc định → sản phẩm mới gắn chế độ **`custom`**.
4. Chọn chính sách xử lý mẫu trùng (`Bỏ qua`, `Chỉ cập nhật ảnh`, hoặc `Cập nhật toàn bộ` — không tự ý ghi đè size `custom`).
5. Bấm **Bắt đầu Import**; nếu có file lỗi mạng, bấm **Thử lại các file lỗi** mà không tạo trùng dữ liệu.

---

## 4. Tạo đơn gọi hàng trên máy tính (`/apps/purchasing/call`)

1. Lọc nhóm / kích thước hoặc tìm mẫu → click vào thẻ mẫu → nhập số lượng bằng nút `+` / `-` hoặc gõ số trực tiếp cho từng kích thước → bấm **Thêm vào giỏ**.
2. Kiểm tra giỏ bên phải → bấm **Gọi hàng (N)**.
3. **Nội dung text:** bấm **Sao chép text** để dán vào Zalo PC.
4. **Ảnh gọi hàng (.jpg):**
   - Xem tiến độ sinh ảnh trực tiếp; ảnh xuất ra đã chèn sẵn chữ kích thước & số lượng vào pixel JPEG.
   - Bấm **Lưu (.jpg)** để tải lẻ từng ảnh, hoặc tick chọn ảnh rồi bấm **Tải ZIP (N ảnh)** để tải trọn bộ trên máy tính.
   - Nếu có ảnh bị lỗi, bấm **Thử lại** trên từng ảnh hoặc **Thử lại ảnh lỗi**.
5. Khi hoàn tất, bấm **Tạo lượt mới** để xóa giỏ cho đơn tiếp theo.

---

## 5. Xử lý lỗi thường gặp

- **Mẫu thiếu kích thước mới thêm của nhóm:** vào `/apps/purchasing/groups` → bấm **Đồng bộ** ở nhóm tương ứng → xem Preview → xác nhận.
- **Không thấy module Gọi hàng:** kiểm tra biến môi trường `PURCHASING_ENABLED=true` và tài khoản đang có role `admin` hoặc `staff`.
- **Ảnh bị lỗi khi sinh gọi hàng:** kiểm tra sản phẩm đã có ảnh gốc trong `/apps/purchasing/catalog` chưa; nếu ảnh gốc bị lỗi định dạng, mở mẫu và upload lại ảnh JPG/PNG/WEBP hợp lệ.
