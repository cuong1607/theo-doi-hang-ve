# Kiểm tra định dạng báo cáo OA và dư nợ — 11/12/2026

- Deployment production: `dpl_C4PpRtCMVbrco3R1Cmza227z6dja` (READY).
- Production: https://theo-doi-hang-ve.vercel.app/apps/zalo
- Vercel production build, TypeScript và ESLint đạt.
- 91 unit tests đạt: gồm loại hóa đơn trả hết/trả dư/ngày tương lai, giữ hóa
  đơn chưa trả và trả một phần, phân trang hơn 1000 dòng, giới hạn hiển thị
  không làm sai tổng, lọc NCC, hết nợ, icon/nhóm/giờ Việt Nam và cảnh báo dữ liệu.
- Bộ integration với Supabase cục bộ không chạy được do `createUser fetch
  failed` lúc khởi tạo; không coi đây là kiểm tra đạt. Đã bổ sung đối chiếu
  SQL chỉ đọc production và kiểm tra câu hỏi thật qua Zalo như dưới đây.

## Đối chiếu dữ liệu production

Truy vấn trực tiếp hóa đơn còn dư nợ tính đến hôm nay: 76.935.032đ, 5 hóa đơn,
3 NCC. Có 174 hóa đơn dư nợ bằng 0 hoặc âm được loại khỏi phạm vi báo cáo.
Không sửa database, không migration, không xóa bản ghi hoặc lịch sử tin.

## Kiểm tra qua OA thực tế

Người dùng gửi lại “công nợ ncc” sau triển khai. Tin đến lúc 16:31:33.867
(UTC+7), trạng thái `replied`, không lỗi. Có đúng một tin trả lời, 429 ký tự,
trạng thái `sent` và có mã xác nhận từ Zalo, sau 5,698 giây.

Đã kiểm tra nội dung trả lời:

- Có tiêu đề icon tiền và các nhóm ① ② ③.
- Tổng còn phải trả đúng 76.935.032đ, số hóa đơn còn nợ đúng 5.
- Không có “Toàn bộ hóa đơn”, số tổng lịch sử 4.530.781.212 hoặc `[T1]`.

Lần kiểm tra này xác nhận luồng công nợ thật trên production; các loại báo
cáo còn lại đã kiểm tra bộ dựng tin bằng unit tests, không gửi tin thử hàng
loạt tới người dùng.

## Bổ sung ngày từng hóa đơn

Deployment `dpl_HD2QrXzopUDVaXBWreAGa5auL8KH` (READY) bổ sung mã hóa đơn,
ngày hóa đơn và dư nợ riêng từng hóa đơn trong mỗi nhóm NCC. Hóa đơn cũ nhất
hiển thị trước, tối đa 5 hóa đơn/NCC và có thông báo nếu còn thêm. 91 unit tests,
TypeScript, ESLint và production build đạt. Đã đối chiếu mã/ngày/số dư 5 hóa
đơn thực tế qua SQL chỉ đọc; không gửi một câu hỏi OA giả thay người dùng.
