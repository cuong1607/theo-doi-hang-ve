# Gọi hàng Shopee → GMF: text và lịch tự động

Đã bổ sung [lịch bốn lượt/ngày](shopee-call-schedule.md). Chỉ quản trị viên có `purchasing:manage` được chạy,
đọc lịch sử, xem text hoặc gửi. Dùng `/apps/purchasing/shopee`, liên kết từ trang
tạo đơn gọi hàng. Nút chính quét → tạo text → gửi GMF; nút xem trước không gửi.

## Quy tắc đã chốt

- Đúng 5 shop Shopee live đang connected; thiếu shop thì dừng thay vì gửi thiếu.
- Parent SKU bằng chính xác `tham_bali_to` hoặc `tham_cuu_to`.
- Chỉ READY_TO_SHIP và PROCESSED; không lấy UNPAID, RETRY_SHIP, SHIPPED, hủy…
- Mỗi lần chỉ gọi số lượng chưa ghi nhận trong các bản đã gửi cùng ngày gọi hàng; đơn cùng
  mã ở hai shop khác nhau không bị gộp nhầm. Số lượng tăng chỉ gọi phần tăng.
- Bali nhóm/mẫu/kích thước theo logic cũ; Cừu lấy mẫu/kích thước từ phân loại,
  tiếp tục bỏ 40×40 và 40×60 theo yêu cầu. Số lượng bị loại được ghi rõ.
- Gom số lượng của cùng mẫu/kích thước giữa các shop, giữ mã có số 0 đầu.
- Không dùng GPT, không phát sinh phí OpenAI.

Sổ chống trùng theo ngày bắt đầu lại lúc 06:20; sáng hôm sau tổng hợp lại các
đơn vẫn đủ điều kiện. Không tự biết các bản gọi thủ công/Excel ngoài tính năng
này vì luồng cũ không lưu lịch sử gọi hàng. Các lượt gửi thành công đã có được
chuyển vào daily ledger, không xóa ledger/lịch sử cũ.

## Phạm vi và tiến độ

API được quét trực tiếp, không phụ thuộc backfill doanh số đã xong hay chưa.
Phạm vi bản thử là ngày tạo đơn trong 90 ngày gần nhất, đóng băng khi bắt đầu;
không coi đây là cam kết bao phủ đơn trước 90 ngày. Khoảng này được hiển thị ở
UI và bản text, không có bộ lọc riêng hôm nay. Mỗi cửa sổ tối đa 15 ngày, mỗi
request chỉ làm một lệnh Shopee (tối đa 8 giây, không retry ngầm trong reader).
Client nối các lượt, tiến độ lưu DB và có thể tiếp tục sau khi đóng trang.

Trước khi tạo bản gọi, đọc lại mọi đơn khớp để bỏ đơn đã chuyển sang trạng thái
khác. Nếu chờ xem trước quá 2 phút, phải kiểm tra lại trước khi bắt đầu gửi.
Không tự bỏ dòng không đọc được mẫu/kích thước; dừng và hiển thị dòng cần sửa.
Không chỉnh đơn hoặc trạng thái trên Shopee.

## Chống trùng và gửi

Migration 00088 thêm bảng và RPC finalize; 00089 thêm daily ledger và lịch tự động.
Không xóa dữ liệu đơn cũ. RLS bật, anon/authenticated không đọc/ghi trực tiếp các bảng này;
API kiểm tra tài khoản active + quyền admin trước khi dùng service client.

Chỉ một lượt đang hoạt động toàn hệ thống. Mỗi bước giữ lease 90 giây. Tin đã
được Zalo chấp nhận có trạng thái sent và mã provider (nếu được trả về); chỉ
sau khi tất cả phần sent mới cộng ledger trong một transaction. Finalize lặp
không cộng hai lần. Không tự đánh dấu đã gọi chỉ vì sinh được text.

Nếu một phần bị Zalo từ chối rõ ràng, giữ các phần đã gửi và cho người dùng tiếp
tục phần còn lại. Nếu timeout/mất phản hồi hoặc ghi nhận sau gửi bị gián đoạn,
chuyển uncertain, chặn gửi lại/tạo bản mới. Cần đối chiếu GMF và xử lý thủ công;
bản thử chưa có thao tác tự xác nhận đã gửi hoặc tự retry trường hợp mơ hồ.
Tin được chia theo dòng, không cắt mất dữ liệu; dòng quá dài dừng thay vì gửi thiếu.

## Bảo vệ dữ liệu

Đơn đi qua allowlist transport/reader hiện có; get_order_detail chỉ yêu cầu
item_list. Run chỉ lưu shop/mã đơn/định danh dòng/SKU/phân loại/số lượng, tiến độ
và text gọi hàng. Không lưu tên người mua, tên người nhận, điện thoại, địa chỉ,
ghi chú hoặc mã vận đơn; không tạo snapshot đơn raw. Các bảng cũ được giữ nguyên.

## Kiểm tra

Unit tests: `src/lib/purchasing/shopee-call/report.test.ts`. SQL tests trên
PostgreSQL tạm: apply 00088 với profiles/roles tối thiểu, chạy `ledger.test.sql`:
partial send không ghi ledger; tất cả parts sent mới ghi; finalize lặp không
ghi hai lần; chặn hai run active; kiểm tra quyền bảng/RPC.

Trên production: mở trang, chọn xem trước hoặc chạy thử gửi; kiểm tra số đơn,
tổng lượng và mẫu trong GMF. Chạy lại ngay sau khi gửi để kiểm tra không gọi lại
các dòng đã ghi ledger trong ngày. Lịch được bật theo yêu cầu chủ hệ thống sau khi bản thử gửi GMF và chống trùng được xác minh.
