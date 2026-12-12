# Kiểm chứng gọi hàng Shopee → GMF — 12/12/2026

Thời gian UTC+7. Phạm vi quét ngày tạo đơn 90 ngày gần nhất, đúng 5 shop live,
parent SKU `tham_bali_to` / `tham_cuu_to`, trạng thái READY_TO_SHIP / PROCESSED.
Chưa tạo lịch tự động 6:20.

## Lượt gửi thật

Run `1b168f07-5cd9-4933-ac3c-3a87a5052298`, bắt đầu 16:02:35, hoàn tất 16:07:43.
Đã quét 60 phần và kiểm tra lại 6 batch đơn; tổng cộng 84 lệnh API Shopee.

| Nội dung | Dòng hàng | Số lượng |
| --- | ---: | ---: |
| Bali To | 80 | 82 |
| Cừu To | 25 | 28 |
| Đã gọi | 105 | 110 |

90 đơn khác nhau, tính theo shop + mã đơn; 105 khóa dòng khác nhau. Loại 10 sản
phẩm Cừu 40×40/40×60 theo quy tắc đã chọn. Không có xung đột mẫu sau khi sửa
bộ đọc hỗ trợ nhóm Bali bổ sung như TPN; TPN_Cỏ Xanh xuất hiện trong text thật.

- Phần 1: Zalo xác nhận lúc 16:07:36, status sent, có provider message ID.
- Phần 2: Zalo xác nhận lúc 16:07:40, status sent, có provider message ID.
- Ghép body của hai phần bằng đúng report_text: không bị cắt mất dữ liệu.
- Finalize lúc 16:07:43: ledger có 105 khóa, tổng quantity_sent=110; đối chiếu
  mọi dòng với ledger không có sai lệch. Lượt bị hủy trước đó không có tin gửi.
- Đối chiếu order facts của các mã đơn trong bản gửi chỉ thấy hai trạng thái
  được phép. Đây là đối chiếu bổ sung; nguồn tạo bản vẫn là đọc Shopee trực tiếp
  và đọc lại từng đơn trước khi tạo nội dung.

## Dữ liệu và quyền

Các khóa lưu trong dòng gọi hàng thực tế: group, key, modelName, modelSku,
orderSn, parentSku, pattern, quantity, shopId, size. Không có khóa thông tin
khách hàng. Không tạo snapshot order raw từ lúc run bắt đầu. Không xóa dữ liệu
cũ và không bật lại module đơn/giá vốn cũ. Trang/API yêu cầu active admin.

Chống trùng bắt đầu từ các bản đã gửi thành công qua tính năng mới; không tự
biết những đơn đã được gọi thủ công trước khi có ledger.

## Kiểm tra quét lại không gửi

Run xem trước `e71ef517-99e5-441e-8d46-cc4579c29064`, bắt đầu 16:08:16 và tạo
text lúc 16:12:58. Quét lại đủ 60 phần, kiểm tra lại 6 batch, 84 API calls.

Kết quả chỉ còn 5 dòng / 5 sản phẩm / 5 đơn đủ điều kiện chưa gọi: 4 Bali và
1 Cừu. Không có khóa dòng nào giao với 105 khóa của bản đã gửi. Không coi đây
là kết quả rỗng: dữ liệu thật có thêm dòng đủ điều kiện giữa hai lần quét.

Không gửi bản xem trước này. Số tin sent toàn tính năng vẫn bằng 2; không có
tin sent/sending/uncertain của lượt xem trước. Ledger vẫn 105 khóa, tổng 110,
không tăng chỉ vì sinh text. UI đã hiển thị “Đã tạo bản gọi hàng, chưa gửi” và
cho người dùng chọn gửi bản mới hoặc hủy lượt chưa gửi. Không bật lịch tự động.
