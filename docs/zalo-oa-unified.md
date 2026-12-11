# Zalo OA tập trung

## Giao diện

Một ứng dụng `Zalo OA` tại `/apps/zalo` chứa tổng quan, trợ lý nghiệp vụ,
liên kết và quyền truy cập, lịch sử hỏi đáp, kết nối và báo cáo.
Mục kết nối/báo cáo chỉ dành cho quản trị viên; nhân viên chỉ thấy chức năng
được cấp quyền. Không còn ô gửi câu hỏi trên web.

Các URL cũ của trợ lý kế toán, trợ lý Shopee, cấu hình Zalo và thông báo
chuyển hướng sang module mới. URL Zalo cá nhân chuyển về tổng quan OA.

## Luồng hỏi đáp

Webhook OA xác minh chữ ký, chống sự kiện trùng và kiểm tra liên kết đang
hoạt động. Lệnh `LINK <mã>` dùng lại cơ chế mã một lần và liên kết hiện có.
Câu hỏi được chuyển qua OA adapter đến trợ lý nghiệp vụ chung: hàng về,
hàng còn phải về, công nợ, hóa đơn, thanh toán, doanh số, sản phẩm và quảng cáo.
Mỗi công cụ kiểm tra quyền nghiệp vụ và phạm vi shop trước khi đọc dữ liệu.
Conversation service chịu trách nhiệm gửi câu trả lời về OA và lưu trạng thái.

`AI_SYSTEM_OA_ENABLED` được ưu tiên nếu được đặt; nếu chưa đặt, dùng
`ZALO_CONVERSATION_ENABLED`. Webhook vẫn yêu cầu cấu hình OA hợp lệ.
Không thay đổi chính sách chia sẻ dữ liệu AI; mặc định `none` vẫn dùng
quy tắc và số liệu hệ thống, không gửi dữ liệu nghiệp vụ tới mô hình ngoài.

Lịch sử chỉ đọc hội thoại OA của tài khoản đang đăng nhập và liên kết đang
hoạt động, từ thời điểm liên kết đó. Không trộn lịch sử Personal hay lịch sử
trước khi Zalo được liên kết lại với một tài khoản khác.

## Bảo toàn dữ liệu và phát hành

Thay đổi này không cần migration và không xóa dữ liệu. Dữ liệu Personal cũ
được giữ trong các bảng hiện có. Các API Personal và lịch chạy tác vụ Personal
trả HTTP 410; không tiếp tục nhận dữ liệu hoặc cấp lệnh gửi Personal qua app.
Worker Personal chạy ngoài ứng dụng cần được dừng riêng khi phát hành để
không tiếp tục thử gọi các API đã đóng. Không thay đổi đồng bộ Shopee.

## Trình bày báo cáo chữ (11/12/2026)

OA dùng tiêu đề có icon, tóm tắt, nhóm đánh số và dấu phân cách. Không gửi
Markdown để giả lập chữ đậm/màu, ảnh báo cáo hoặc ký tự chữ kiểu. Nguồn dữ
liệu được ghi ngắn gọn; thời điểm cập nhật hiển thị UTC+7, không lặp mã T1
trong mỗi dòng. Cảnh báo dữ liệu thiếu, cũ hoặc không đầy đủ vẫn được giữ.
Áp dụng cho hỏi đáp nghiệp vụ/Shopee và mẫu thông báo hàng về, thanh toán,
cảnh báo hàng, công nợ. Không đổi số liệu lịch sử hoặc trạng thái đã gửi.

Công nợ NCC chỉ đọc `v_invoice_debt` với `remaining_amount > 0` và ngày hóa
đơn không sau hôm nay. Cộng đầy đủ các trang dữ liệu trước khi giới hạn 5 NCC
còn nợ nhiều nhất; tổng luôn gồm các NCC chưa được hiển thị. Không cộng hóa
đơn đã trả hết hoặc bù trừ khoản trả dư của hóa đơn khác vào dư nợ phải trả.
Không cho phép `includeSettled=true`. Danh sách hóa đơn mặc định cũng lọc còn
dư nợ; tra cứu trạng thái hóa đơn hoặc yêu cầu hóa đơn đã trả vẫn là chức năng
riêng. Tổng hóa đơn chưa trả xong dùng riêng hai trạng thái chưa trả/trả một
phần, không trộn hóa đơn đã trả hết.

Mỗi nhóm NCC có mã hóa đơn, ngày hóa đơn (`dd/MM/yyyy`) và dư nợ riêng của
từng hóa đơn. Hiển thị tối đa 5 hóa đơn cũ nhất của mỗi NCC; nếu còn thêm
sẽ ghi rõ số chưa hiển thị. Đây là ngày trên hóa đơn, không phải ngày hỏi.

Kiểm tra trước phát hành: unit tests module/assistant/conversation/permissions,
TypeScript, ESLint và production build. Các kiểm tra gửi tin dùng sender giả;
không gửi tin thử tới người dùng Zalo thật.
