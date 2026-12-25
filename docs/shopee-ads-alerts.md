# Shopee Ads — cảnh báo chiến dịch (ADS-ALERTS-1)

**CHỈ ĐỌC.** Cảnh báo nói số liệu đang cho thấy gì và nên xem ở đâu. Không có nút nào thay đổi chiến dịch, không kết luận nguyên nhân. Xem [chính sách](shopee-ads-read-only-policy.md).

- Quy tắc và mọi ngưỡng: `src/lib/channels/shopee/ads/alerts.ts` (`ADS_ALERT_RULES`). Ngưỡng tối thiểu lấy từ `PRODUCT_INTELLIGENCE_CONFIG`, để trang quảng cáo và trang phân tích sản phẩm cùng một chuẩn.
- Chỉ xét chiến dịch **đang chạy** của shop đang chọn. Bộ lọc trạng thái / loại của bảng không ảnh hưởng.
- Không gọi thêm Shopee, chỉ đọc cơ sở dữ liệu.

## Quy tắc

Trong kỳ đang xem (cần chi phí ≥ 100.000 ₫ và ≥ 50 click):

| Quy tắc | Điều kiện | Mức |
|---|---|---|
| Chưa có đơn | 0 đơn | Cần xem ngay nếu chi ≥ 500.000 ₫, còn lại Cần chú ý |
| Dưới mục tiêu ROAS | thấp hơn mục tiêu trên Shopee ≥ 15 % | Cần chú ý nếu ≥ 30 % và chi ≥ 500.000 ₫, còn lại Theo dõi |
| ROAS giảm | giảm ≥ 30 % so kỳ trước, cả hai kỳ đủ số liệu | Cần chú ý nếu chi ≥ 500.000 ₫, còn lại Theo dõi |
| Giá click tăng | tăng ≥ 30 % so kỳ trước, cả hai kỳ đủ số liệu | Theo dõi |

Trong ngày, so các giờ đã xong với cùng giờ hôm qua (cần ≥ 3 giờ):

| Quy tắc | Điều kiện | Mức |
|---|---|---|
| Hôm nay chưa có đơn | chi ≥ 100.000 ₫, ≥ 50 click, 0 đơn; hôm qua cùng giờ ≥ 5 đơn | Cần chú ý |
| ROAS hôm nay thấp | giảm ≥ 30 % | Theo dõi; Cần chú ý nếu giảm ≥ 60 % và chi ≥ 500.000 ₫ |
| Lượt xem giảm mạnh | giảm ≥ 50 %, hôm qua ≥ 1.000 lượt | Cần chú ý nếu hôm qua chi ≥ 500.000 ₫, còn lại Theo dõi |
| Ngân sách ngày | đã dùng ≥ 90 % trước 21h | Theo dõi |

**Đơn về trễ:** Shopee còn ghi nhận đơn cho một click trong nhiều ngày sau, nên đơn hôm nay luôn ít hơn số cuối cùng. Vì vậy kỳ chỉ gồm hôm nay không có cảnh báo "Chưa có đơn" / "Dưới mục tiêu", và ROAS trong ngày thường chỉ ở mức Theo dõi.

## So cùng giờ

Hàm `ads_dashboard_campaign_same_hours` (migration `00090`) cộng sẵn số liệu theo giờ của từng chiến dịch, chỉ `service_role` được gọi.

- **Giờ cuối được so** tính theo lần ghi gần nhất của shop, trừ 10 phút. Ví dụ 15:05 mà lần đọc cuối là 14:50 thì chỉ so đến 13h59, vì giờ 14 còn dở.
- Thiếu một giờ ở một trong hai ngày thì **không so** (thiếu khác với 0).
- Chưa cài migration, hoặc chưa bật đồng bộ theo giờ: trang vẫn chạy, chỉ thiếu phần trong ngày và có ghi chú.
- Đo trên Postgres 17 cục bộ, 652.575 dòng, 385 chiến dịch đang chạy: khoảng 50 ms.

## Cài đặt

1. Chạy migration `00090_ads_campaign_same_hours.sql`, rồi `NOTIFY pgrst, 'reload schema'`.
2. Mở trang với "Hôm nay". Nếu mọi chiến dịch đều báo chưa đủ số liệu theo giờ, kiểm tra Shopee có trả đủ dòng cho những giờ không có hoạt động hay không.

## Kiểm thử

`alerts.test.ts` (trong `npm test`): từng ngưỡng, trường hợp đơn về trễ, thiếu giờ, thứ tự, câu chữ chỉ là gợi ý.

## Lãi và hòa vốn (MARGIN-1)

Chỉ có khi người xem có quyền `cost:view` và shop đã tải file Salework
(docs/shopee-product-margins.md); số liệu lãi chưa đủ tin cậy thì không báo.

- `below_break_even` "Dưới hòa vốn": ROAS trong kỳ thấp hơn ROAS hòa vốn. Chi phí lớn → "Cần xem ngay".
- `room_to_grow` "Còn dư lãi": kỳ từ 7 ngày, từ 10 đơn, ROAS vượt mục tiêu ít nhất 10%, ngân sách
  dùng không quá 80%, và mục tiêu thấp hơn 10% vẫn cao hơn hòa vốn 20%. Chỉ là con số để cân nhắc,
  hệ thống không đổi gì trên Shopee.
