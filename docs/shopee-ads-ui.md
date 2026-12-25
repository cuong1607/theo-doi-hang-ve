# Quảng cáo Shopee — giao diện (SHOPEE-ADS-UI-1)

Trang `/shopee/ads` là dashboard Ads mới, **chạy trên dữ liệu mẫu (fixture)**.
Chưa gọi Shopee Ads API, chưa có bảng Ads, chưa có job Ads.
Module cũ vẫn tắt (xem [shopee-ads-migration.md](shopee-ads-migration.md)).

## 1. Luồng dữ liệu

```
URL (?period&from&to&shop&status&type&q&sort&dir&page&size)
  → parseAdsFilters / parseAdsTableQuery      (filters.ts — kiểm tra hợp lệ)
  → AdsDashboardSource.load(filters)          (source.ts)
       hôm nay: FixtureAdsDashboardSource → buildFixtureDashboard (fixtures.ts)
       ADS-1:   nguồn đọc bảng Ads đã đồng bộ → CÙNG AdsDashboardData
  → AdsDashboardData                          (view-models.ts)
  → page.tsx + src/components/ads/*
```

Giao diện chỉ biết `AdsDashboardData`, không biết DTO của provider (`provider.ts`).
Phase ADS-1 thêm mapper DTO → bảng chuẩn hoá → view model, trang không phải sửa.

| File | Nội dung |
|---|---|
| `src/lib/channels/shopee/ads/view-models.ts` | `AdsOverviewMetrics`, `AdsTrendPoint`, `AdsCampaignRow`, `AdsAlert`, `AdsSyncStatus`, `AdsDashboardData` |
| `…/ads/metrics.ts` | định nghĩa chỉ số, chiều "tốt" (ROAS ↑ tốt; ACOS / CPC ↑ xấu; chi tiêu ↑ trung tính, cảnh báo nếu doanh thu không theo kịp), định dạng vi-VN, mục tiêu tham khảo |
| `…/ads/filters.ts` | preset ngày (dùng lại `analytics/periods.ts`, giờ VN), bộ lọc, truy vấn bảng (tìm kiếm không dấu, sắp xếp, phân trang) |
| `…/ads/fixtures.ts` | dữ liệu mẫu tất định (PRNG có seed), 2 shop mẫu, 14 chiến dịch |
| `…/ads/source.ts` | `AdsDashboardSource`, `FixtureAdsDashboardSource`, `AdsDataUnavailableError` (thông báo thân thiện, không lộ lỗi gốc) |

## 2. Fixture

- Các dạng chiến dịch: hiệu quả cao, ROAS cao, kém hiệu quả, chi tiêu lớn, tiêu tiền nhưng 0 đơn, tạm dừng, đã kết thúc, CTR giảm dần. Tên chung chung ("Search - Best Sellers"…), không dùng tên thật.
- Số liệu là hàm thuần của (chiến dịch, ngày, giờ): cùng URL thì cùng dashboard.
  - Có hiệu ứng cuối tuần, ngày đôi (10/10…) và ngày 15/25.
  - Chi tiêu bị giới hạn bởi ngân sách ngày.
- Độ chi tiết của trend:
  - 1 ngày: theo giờ ("Hôm nay" chỉ đến giờ hiện tại).
  - ≤ 92 ngày: theo ngày.
  - Dài hơn: theo tuần.
- So sánh kỳ trước: "Hôm nay" được so với hôm qua **cùng giờ**.
- `?demo=` (chỉ để QA):
  - `empty`: không có dữ liệu.
  - `unsynced`: "Chưa đồng bộ Ads".
  - `error`: thẻ lỗi + nút Thử lại.
  - `large`: 120 chiến dịch.
  - `slow`: trễ 1,5 s để xem skeleton.

## 3. Giao diện

Bố cục theo trang **Dịch vụ Hiển thị Shopee** của Seller Center. Trang vẫn **chỉ đọc**: không có nút tạo / sửa / bật / tắt chiến dịch ([chính sách](shopee-ads-read-only-policy.md)).

Thứ tự trên trang:

1. Đầu trang: tên, độ mới dữ liệu, chọn shop, cấu hình, "Làm mới dữ liệu".
2. Ba thẻ: **Hôm nay** (chi phí, doanh số, so cùng giờ hôm qua), **Chiến dịch cần chú ý** (số chiến dịch "Cần xem ngay" / "Cần chú ý", cùng số với danh sách cảnh báo), **Kết nối**.
3. **Hiệu quả**: một ô chọn thời gian, 8 ô chỉ số đúng thứ tự Shopee ("Thêm chỉ số" mở thêm 4 ô), biểu đồ.
4. **Cảnh báo chiến dịch** ([quy tắc](shopee-ads-alerts.md)): mỗi chiến dịch đang chạy một dòng, có số liệu và gợi ý nơi cần xem.
5. **Danh sách Dịch vụ Hiển thị Sản phẩm**: trạng thái, tìm kiếm, loại; mỗi chỉ số kèm % so kỳ trước; mở hàng để xem chi tiết.
6. Phân tích thêm: Hôm nay theo giờ, Broad & Direct, chiến dịch nổi bật, mục tiêu tham khảo, nguồn dữ liệu.

- **Tên chỉ số** (`performance.ts`, `ADS_SELLER_LABELS`): "Doanh số", "Sản phẩm đã bán", "ROAS" là số **Broad**, giống Seller Center. `broad_order` hiện là **"Lượt chuyển đổi"**, không phải "Đơn hàng": đối chiếu ngày 24/12/2026, số này cao hơn "Đơn hàng" của Seller Center rõ rệt trong khi doanh số và sản phẩm đã bán khớp tuyệt đối. API không có số đơn. Dòng dưới biểu đồ tách tổng shop thành phần có trong danh sách chiến dịch và phần chưa có. Đối chiếu cùng ngày: phần lớn chi phí chưa có trong danh sách lại nằm TRONG tab "Dịch vụ Hiển thị Sản Phẩm" của Seller Center, nên không gọi là "quảng cáo khác". Phần lớn là "Chiến dịch Tự Động Chọn Sản phẩm (cấp độ Shop)" (Shopee gọi là GMS), phần nhỏ còn lại chưa rõ. API danh sách / hiệu quả chiến dịch sản phẩm không đọc được loại này; xem [cách đọc GMS](shopee-ads-api.md#gms).
- **Biểu đồ Hiệu quả**: bấm ô chỉ số để bật / tắt đường, tối đa 4.
  - Màu đi theo chỉ số đang bật, bỏ một đường không làm đổi màu đường khác (`--ads-series-1..4`, đã kiểm tra cho người mù màu, sáng và tối).
  - Từ 2 đường: mỗi đường tính theo mức cao nhất của chính nó (100%), không dùng hai trục. Một đường: trục số thật.
  - Rê chuột hoặc phím mũi tên xem số thật; có bảng số liệu.
- **"Hôm nay"** chưa hết ngày nên chỉ so các giờ đã xong với cùng giờ hôm qua; thiếu giờ thì không hiện so sánh.
- **Bảng**: % kỳ trước đọc thêm `ads_dashboard_campaigns` cho kỳ liền trước (khi xem "Hôm nay" thì so các giờ đã xong với cùng giờ hôm qua của chính chiến dịch đó). Ngân sách "—" nghĩa là Shopee trả về 0 hoặc chưa đặt; ý nghĩa của số 0 chưa được xác nhận.
- **Thiếu ngày:** số liệu của shop chỉ có từ lần đồng bộ đầu. Kỳ trước bắt đầu trước ngày đó thì không so sánh và có ghi chú (`dataFrom`).
- **Ngân sách đã dùng:** chi phí ÷ (ngân sách ngày hiện tại × số ngày có chi phí), chỉ tính chiến dịch có ngân sách ngày. Chi tiết chiến dịch ghi lúc đọc ngân sách / mục tiêu / trạng thái (mỗi 6 giờ).
- **Token màu** (`globals.css`, có biến thể `.dark`): `ads-primary` là cam Shopee, nền xám trung tính, `metric-*` cho từng chỉ số. `/shopee/product-analytics` dùng chung các token này.
- **Phông chữ**: ứng dụng "Phân tích Shopee" (`data-app-shell="shopee"`) dùng Geist. `--font-sans` trong `globals.css` tự trỏ vào chính nó nên các trang khác đang rơi về phông có chân của trình duyệt.
- **Chuyển động**: CSS thuần, vào trang chạy một lần; `prefers-reduced-motion` tắt hết.
- **Truy cập**: ô chỉ số có `aria-pressed`; hàng mở rộng có `aria-expanded` / `aria-controls`, đóng thì `inert`; thay đổi luôn có dấu + / −, không chỉ dựa vào màu.
- **Responsive**: chỉ số 4 cột trên desktop, 2 cột trên tablet và điện thoại. Bảng cuộn ngang trong khung, từ tablet trở lên cột đầu đứng yên.

## 4. Giả định chờ API thật (ADS-1 phải xác nhận)

- **Loại chiến dịch** `search / discovery / shop / auto` chỉ là nhóm cho UI; enum thật của Shopee map sau.
- **Trạng thái** `active / paused / ended / warning`:
  - "Cần chú ý" (`warning`) là trạng thái **suy ra** (0 đơn, ROAS thấp…), Shopee không có trạng thái này.
  - Ở ADS-1, rule này nên chuyển sang lớp mapper.
- **Doanh thu Ads**:
  - Doanh thu quy cho quảng cáo theo cửa sổ nào (trực tiếp hay gián tiếp, 7 ngày…)?
  - Độ trễ số liệu, múi giờ báo cáo, có số theo giờ hay không.
- **Ngân sách**: ngân sách ngày hay tổng; chiến dịch không giới hạn ngân sách.
- **Sản phẩm được quảng cáo** của mỗi chiến dịch, và doanh thu tách theo sản phẩm.
- **Mục tiêu** (ROAS ≥ 4x, ACOS ≤ 25 %, CTR ≥ 2,5 %, CPC ≤ 2.000 ₫, CR ≥ 3 %) là giá trị tham khảo cho UI. Có thể làm thành cài đặt theo shop sau này.
- **Cảnh báo** chạy bằng quy tắc cố định trên số liệu thật, xem [shopee-ads-alerts.md](shopee-ads-alerts.md).

## 5. Kiểm thử

- `node --test src/lib/channels/shopee/ads/ads-ui.test.ts` (đã có trong `npm test`).
  - Kiểm tra: định dạng, ý nghĩa delta, preset, bộ lọc, fixture, bảng.
  - Kịch bản 120 chiến dịch.
  - Các trạng thái demo.
  - Guard tĩnh: không gọi API, không đoán endpoint Ads, không có migration bảng `ads_*`.
- `node --env-file=.env.local scripts/e2e/shopee-ads-ui.ts [baseUrl]`: Playwright trên app đang chạy.
  - Tự tạo admin tạm và xoá sau khi chạy.
  - Chụp màn hình ở 1440 / 1366 / tablet / mobile / dark.
- `performance.test.ts` (trong `npm test`): chọn đường biểu đồ, so sánh cùng giờ, định dạng số, sắp xếp cột mới.
