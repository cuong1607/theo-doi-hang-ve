# Shopee Ads — "Việc tuần này" (ADS-WEEKLY-1)

**CHỈ ĐỌC.** Trang `/shopee/ads/weekly` (quyền `cost:view`) đưa ra gợi ý, chủ shop tự đổi trên Shopee. Xem [chính sách](shopee-ads-read-only-policy.md).

| Phần | File |
|---|---|
| Bộ luật (thuần) | `ads/rules.ts`, ngưỡng ở `DEFAULT_RULES_CONFIG` |
| Ghép số liệu với luật (thuần) | `ads/weekly.ts` |
| Đọc cơ sở dữ liệu | `ads/weekly-source.ts` |
| Nhật ký đổi cấu hình | migration `00092`, bảng `shopee_ads_campaign_config_history` |

## Số liệu đầu vào

- **Tuần xét:** 7 ngày đã xong, so với 7 ngày trước đó. Chỉ xét chiến dịch đang chạy có chi phí. Nếu tuần trước thiếu số liệu thì không dùng luật "đơn giảm".
- **Giá vốn và K:** từ số liệu lãi đang dùng của shop: phí đọc từ Shopee ([FEES-1](shopee-fee-sync.md)) hoặc file Salework mới nhất ([MARGIN-1](shopee-product-margins.md)): `cost ÷ gross_value`, `net_revenue ÷ gross_value`. Chiến dịch có sản phẩm thiếu trong file, dưới 20 đơn hoặc thiếu giá vốn nằm ở "Chưa xét được" kèm lý do.
- **Hệ số r** (giá trị bán ÷ doanh số Shopee báo): đo theo sản phẩm khi số quảng cáo phủ hết thời gian của file và sản phẩm chỉ chạy ở chiến dịch một sản phẩm. Ngoài ra dùng 0,79. r không bao giờ vượt tỉ lệ đơn thu được tiền.
- **Ngày đổi gần nhất:** từ nhật ký. `changed_at` là lúc hệ thống đọc thấy, có thể trễ hơn lúc đổi thật tới `ADS_CAMPAIGN_METADATA_INTERVAL_MINUTES` (mặc định 6 giờ). Nhật ký chưa đủ 7 ngày thì trang có ghi chú.
- **Theo mùa:** tên có "Tết", "Noel", "Giáng sinh" thì không áp luật.

Chi phí khác lấy từ các khoản đã nhập ở `/shopee/margins?tab=other` ([cách tính](shopee-fee-sync.md)); chưa nhập thì tạm dùng 6,6%.
ROAS hòa vốn ở đây còn trừ VAT 8% và nhân hệ số r, nên cao hơn cột "ROAS hòa vốn" của trang Quảng cáo.

## Zalo

Tắt theo mặc định. Gửi qua `sendNotification()`, có nhật ký và chống gửi trùng.

| env | Ý nghĩa |
|---|---|
| `ADS_ZALO_ENABLED` | `true` mới gửi |
| `ADS_ZALO_RECIPIENTS` | Tên người nhận (đúng như trang Thông báo), cách nhau bằng dấu phẩy. Thiếu, sai hoặc trùng tên thì không gửi cho ai. |

- **Báo cáo tuần:** Vercel Cron `/api/cron/ads-weekly-report`, 07:30 thứ Hai. Trang có phần xem trước nội dung.
- **Chiến dịch ngừng chạy:** lịch đồng bộ kiểm tra mỗi 5 phút. Báo khi chiến dịch đang chạy chuyển sang trạng thái khác, có chi phí trong 7 ngày qua và không phải hết hạn theo lịch. Trạng thái được đọc mỗi 6 giờ, nên tin có thể trễ tới 6 giờ; muốn nhanh hơn thì giảm `ADS_CAMPAIGN_METADATA_INTERVAL_MINUTES`.

## Cài đặt

1. Chạy migration `00092`. Chưa chạy thì trang vẫn mở được, chỉ thiếu luật "chờ 7 ngày" và cảnh báo ngừng chạy.
2. Ở `/shopee/margins`: nạp giá vốn một lần từ file Salework, rồi bật "Tự lấy phí" cho từng shop.
3. Khi muốn nhận tin Zalo: đặt hai biến ở trên.

Kiểm thử: `ads-rules.test.ts`, `weekly.test.ts`.
