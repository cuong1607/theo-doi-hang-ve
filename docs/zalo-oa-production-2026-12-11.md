# Kiểm tra Zalo OA production — 11/12/2026

## Triển khai

- Production: https://theo-doi-hang-ve.vercel.app/apps/zalo
- Deployment: `dpl_FTThoLCTgUVFGVFebZQEBUrmzSx3`, trạng thái READY.
- Bản riêng: https://theo-doi-hang-iwvcyjn2t-cuong1607s-projects.vercel.app
- Build production trên Vercel thành công. Không chạy migration hoặc lệnh xóa.
- Không thay đổi chính sách chia sẻ dữ liệu AI hay cấu hình đồng bộ Shopee.

## Hỏi đáp OA thực tế

Người dùng gửi câu hỏi về hàng về hôm nay trực tiếp trong Zalo sau triển khai.

- Webhook deployment mới xác minh chữ ký thành công.
- Tin đến: 11/12/2026 16:04:12.728 (UTC+7), trạng thái `replied`, không lỗi.
- Trợ lý: kênh `zalo_oa`, trạng thái `answered`, công cụ
  `get_receiving_status` có kết quả `ok`, trả 5 dòng dữ liệu.
- Dùng bộ lập kế hoạch quy tắc và formatter; không gọi mô hình ngoài để
  diễn đạt số liệu trong lần kiểm tra này.
- Một tin trả lời được lưu lúc 16:04:17.547 (UTC+7), trạng thái `sent`,
  có mã xác nhận từ Zalo, không lỗi. Từ tin đến tới ghi nhận gửi: 4,819 giây.
- Nhật ký webhook ghi `processed: system_assistant` trên deployment mới.
- Xác nhận này chứng minh Zalo chấp nhận gửi trả lời; không thay cho xác nhận
  người dùng đã đọc tin trên thiết bị.

## Đường dẫn và bảo vệ

Kiểm tra HTTP production đạt 9/9:

- Cấu hình thông báo, liên kết Zalo, trợ lý kế toán và trợ lý Shopee cũ
  chuyển hướng 307 tới vị trí tương ứng trong module OA.
- Trang Personal cũ chuyển hướng về tổng quan OA.
- API ingest Personal và lịch tác vụ Personal trả 410.
- Truy cập module khi chưa đăng nhập chuyển về trang đăng nhập.
- Webhook không có chữ ký trả 401 `invalid_signature` và không ghi tin.

Token OA còn hạn, không có lỗi refresh gần nhất. Hai liên kết OA và hồ sơ
quản trị viên tương ứng đều đang hoạt động tại thời điểm kiểm tra.

## Bảo toàn dữ liệu

Đối chiếu từng ID và mã băm toàn bộ bản ghi trước/sau triển khai:

| Nhóm dữ liệu cũ | Số bản ghi đối chiếu | Bị mất | Bị thay đổi |
| --- | ---: | ---: | ---: |
| Đơn hàng cũ | 2.123 | 0 | 0 |
| Dòng sản phẩm đơn hàng cũ | 2.642 | 0 | 0 |
| Tin nhắn OA cũ | 108 | 0 | 0 |
| Tin nhắn Personal cũ | 46 | 0 | 0 |

Tin hỏi/đáp mới được bổ sung bình thường. Không gộp lịch sử Personal vào OA.
Các tệp bằng chứng trong `.vercel/` được bỏ qua bởi Git và khi upload Vercel;
không đưa token hoặc nội dung dữ liệu cũ vào tài liệu này.
