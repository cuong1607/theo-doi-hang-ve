# HƯỚNG DẪN SỬ DỤNG ỨNG DỤNG GỌI HÀNG (PWA MOBILE)

Tài liệu dành cho nhân viên và quản trị viên sử dụng module **Gọi hàng (CONGTRANGBEDDING)** trên điện thoại Android và iPhone để tạo đơn gọi hàng và gửi trực tiếp ảnh gọi hàng sang Zalo.

---

## 1. Mở ứng dụng và cài đặt lên màn hình chính

- Địa chỉ truy cập trên điện thoại: **`/apps/purchasing/mobile`** (qua HTTPS trên domain chính thức của công ty).
- Dùng **tài khoản đăng nhập hiện tại** của hệ thống Theo dõi hàng về (không cần tạo tài khoản mới).

> **Lưu ý quan trọng:** Nếu bạn nhận link qua Zalo hoặc Facebook Messenger, không nên dùng trực tiếp trong trình duyệt mở sẵn của Zalo/Facebook. Hãy bấm nút **⋮ / Chia sẻ → Mở bằng trình duyệt** (**Chrome** trên Android hoặc **Safari** trên iPhone) để cài ứng dụng và chia sẻ nhiều ảnh sang Zalo ổn định nhất.

### Cài đặt trên điện thoại Android (Chrome)
1. Mở link `/apps/purchasing/mobile` bằng trình duyệt **Google Chrome**.
2. Khi thấy thanh gợi ý **“Cài ứng dụng Gọi hàng lên màn hình chính”**, bấm nút **Cài đặt**.
3. Hoặc bấm biểu tượng menu **⋮** ở góc trên bên phải Chrome → chọn **Cài đặt ứng dụng** (hoặc **Thêm vào màn hình chính**) → bấm **Cài đặt**.
4. Biểu tượng **Gọi hàng** sẽ xuất hiện trên màn hình chính điện thoại.

### Cài đặt trên iPhone (Safari)
1. Mở link `/apps/purchasing/mobile` bằng trình duyệt **Safari** (không dùng Chrome trên iOS để cài PWA).
2. Chạm biểu tượng **Chia sẻ (Share)** (hình ô vuông có mũi tên hướng lên) ở thanh dưới cùng.
3. Cuộn xuống chọn **Thêm vào Màn hình chính (Add to Home Screen)**.
4. Kiểm tra tên **Gọi hàng** → bấm **Thêm (Add)** ở góc trên bên phải.

---

## 2. Giao diện 3 tab trên điện thoại

Thanh điều hướng cố định ở cuối màn hình gồm 3 mục:
- **Danh mục**: Tìm kiếm, lọc nhóm, lọc size và chạm vào mẫu để chọn số lượng.
- **Giỏ gọi hàng**: Xem/sửa số lượng trong giỏ, bấm **Gọi hàng**, sao chép text và chia sẻ ảnh sang Zalo.
- **Cá nhân**: Xem thông tin tài khoản, hướng dẫn cài ứng dụng, chuyển sang App Hub / Quản trị (nếu là Admin) và nút **Đăng xuất**.

---

## 3. Quy trình gọi hàng và gửi sang Zalo

1. Mở ứng dụng **Gọi hàng** và đăng nhập (nếu chưa đăng nhập).
2. Ở tab **Danh mục**:
   - Lọc theo nhóm sản phẩm (thanh cuộn ngang), kích thước hoặc tìm theo tên phân loại.
   - Chạm vào ảnh/thẻ sản phẩm → chọn số lượng cho từng kích thước (bấm `+` / `-` hoặc chạm vào ô số để nhập nhanh) → bấm **Thêm vào giỏ**.
3. Chuyển sang tab **Giỏ gọi hàng** (hoặc bấm nút **Giỏ (N)** ở góc trên phải):
   - Kiểm tra lại danh sách mẫu, kích thước và tổng số lượng.
   - Bấm **Gọi hàng (N)** → hệ thống tự động sinh **Nội dung text** và **Ảnh gọi hàng (.jpg)** có sẵn chữ kích thước + số lượng trên ảnh.
4. **Gửi Text sang Zalo**:
   - Bấm **Sao chép text** → dán vào nhóm/người nhận trên Zalo.
5. **Chia sẻ Ảnh trực tiếp sang Zalo (không cần tải ZIP)**:
   - Mặc định tất cả ảnh đã sinh xong được chọn sẵn (có thể tick chọn/bỏ chọn từng ảnh).
   - Bấm nút **Chia sẻ ảnh (N)** → chọn ứng dụng **Zalo** trong hộp thoại chia sẻ của điện thoại → chọn nhóm/người nhận → bấm **Gửi**.
   - Nếu cần gửi lẻ 1 ảnh: bấm nút **Chia sẻ** ngay dưới ảnh đó.

---

## 4. Gửi nhiều ảnh theo đợt (Batch Sharing)

Khi đơn gọi hàng có **nhiều hơn 10 ảnh** (ví dụ 25–50 ảnh), chia sẻ tất cả một lúc có thể bị hệ điều hành hoặc Zalo giới hạn. Ứng dụng sẽ tự động bật bảng **Chia đợt gửi Zalo**:

1. Chọn số ảnh mỗi đợt: **5 / 10 (mặc định) / 15 / 20**.
2. Với từng đợt (ví dụ *Đợt 1/3: Ảnh 1–10*):
   - Bấm **Chia sẻ đợt này** → chọn **Zalo** → chọn nhóm/người nhận → gửi.
   - Sau khi đã thấy ảnh gửi xong trong Zalo, tick vào ô **Tôi đã gửi đợt này** để tự đánh dấu theo dõi tiến độ.
   - Nếu lỡ bấm hủy hoặc Zalo chưa nhận, bấm **Chia sẻ lại đợt này**.
3. Tiếp tục lần lượt cho đến hết các đợt.

> **Lưu ý:** Trình duyệt không thể tự kiểm tra bên trong ứng dụng Zalo xem tin nhắn đã gửi đi hay chưa. Vì vậy sau khi chọn Zalo và bấm gửi, hãy kiểm tra trực tiếp trong cửa sổ chat Zalo rồi tự đánh dấu hoàn tất.

---

## 5. Xử lý khi gặp sự cố

- **Trình duyệt không hiện hộp thoại chia sẻ trực tiếp**:
  - Hãy mở bằng **Chrome** (Android) hoặc **Safari** (iPhone), tránh trình duyệt nội bộ của Zalo/Facebook.
  - Nếu thiết bị vẫn không hỗ trợ chia sẻ nhiều file, bấm **Lưu (.jpg)** dưới từng ảnh để tải ảnh về thư viện máy rồi gửi qua Zalo.
- **Một vài ảnh báo lỗi khi sinh**:
  - Bấm **Thử lại ảnh lỗi** (hoặc **Thử lại** trên từng ảnh). Bạn vẫn có thể chia sẻ trước các ảnh đã sinh thành công.
- **Mất kết nối mạng**:
  - Thanh cảnh báo màu cam sẽ xuất hiện ở đầu màn hình. Kết nối lại Wi-Fi / 4G rồi tải lại dữ liệu.
- **Đăng xuất trên máy dùng chung**:
  - Vào tab **Cá nhân** → bấm **Đăng xuất**. Ứng dụng sẽ xóa giỏ nháp cục bộ và giải phóng bộ nhớ ảnh đã tạo trước khi thoát phiên đăng nhập.
