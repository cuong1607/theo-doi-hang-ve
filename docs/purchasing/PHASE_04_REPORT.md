# PHASE 04 — REPORT: PURCHASING CALLING ENGINE

> **Ngày hoàn thành:** 2026-12-04  
> **Branch phát triển:** `feature/purchasing-pwa`  
> **Trạng thái:** Hoàn thành Calling Engine dùng chung (Cart Engine, Local Draft Storage, Authoritative Server Calling Engine, Text Generator, Normalized Snapshot & Image Contract, Desktop & Mobile UI). Đã chạy unit tests, integration tests trên Supabase local, TypeScript, ESLint và Production Build. Chưa triển khai Image Renderer (Phase 05) và Zalo Sharing/PWA đầy đủ (Phase 06). Chưa merge `master` hay apply production.

---

## 1. Executive Summary

Phase 04 triển khai hoàn chỉnh **Purchasing Calling Engine** — lõi nghiệp vụ gọi hàng dùng chung 100% giữa giao diện **Admin Web** (`/apps/purchasing/call`) và **Mobile** (`/apps/purchasing/mobile`), phục vụ cả `admin` và `staff` trên cùng hệ thống đăng nhập và phân quyền hiện tại:
- **Chọn nhiều kích thước trên cùng một mẫu** trong 1 thao tác (nhập trực tiếp hoặc bấm `+`/`-`, bỏ qua size có SL = 0).
- **Shared Cart Engine** cộng dồn theo khóa `(productId, variantId)`, không mất giỏ khi lọc/tìm kiếm/refresh nhờ lưu nháp `localStorage` phân tách theo `userId` và kiểm tra xung đột với DB thật khi khôi phục.
- **Authoritative Server Calling Engine (`POST /api/purchasing/generate`)** truy vấn danh mục theo batch (tối đa 3 query, không N+1), không tin tên/size/ảnh từ client, từ chối rõ ràng `409 Conflict` nếu có mục bị ẩn/xóa/lệch variant, và sinh **1 `NormalizedCallSnapshot` duy nhất** cấp đồng thời cho **Text Generator** và **Image Generator Contract (Phase 05)**.

---

## 2. Kết quả kiểm tra Phase 03 (P4.01)

- Branch `feature/purchasing-pwa` sạch phạm vi, local Supabase (`127.0.0.1:55321`) đang hoạt động với migrations `00082` và `00083`.
- Các API và query Phase 03 (`listPurchasingGroups`, `listPurchasingProducts`, `listDistinctCatalogSizes`, `/api/purchasing/assets/[productId]`) hỗ trợ sẵn `allowInactive: false` cho luồng gọi hàng, giữ bucket `purchasing-products` ở chế độ private và chỉ tải thumbnail lazy-load khi duyệt danh mục.
- Không cần tạo danh mục thứ hai hay migration bổ sung.

---

## 3. Kiến trúc Calling Engine

```mermaid
flowchart LR
    UI["Admin Web (/apps/purchasing/call)\n& Mobile (/apps/purchasing/mobile)"] --> Cart["Shared Cart Engine\nsrc/lib/purchasing/cart/index.ts"]
    Cart <--> Draft["Local Draft Storage\npurchasing:cart-draft:v1:{userId}"]
    UI -- "POST /api/purchasing/generate\n[{ productId, variantId, quantity }]" --> ServerEngine["Server Calling Engine\nsrc/lib/purchasing/calling-engine/server.ts"]
    ServerEngine -- "3 batch .in() queries\n(zero N+1)" --> DB[("Supabase PostgreSQL\npurchasing_*")]
    ServerEngine --> Norm["buildNormalizedCallSnapshot()\nSingle Source of Truth"]
    Norm --> TextGen["formatCallText()\nText gọi hàng"]
    Norm --> ImgJobs["aggregateCallItemsForImages()\nImage Jobs Contract -> Phase 05"]
```

---

## 4. Shared Cart Engine

Triển khai thuần (pure TypeScript) tại `src/lib/purchasing/cart/index.ts`:
- **Khóa định danh:** `callItemKey(productId, variantId)` = `${productId}::${variantId}` (tuyệt đối không dùng tên mẫu).
- **Hàm hỗ trợ:** `addItem`, `addItems`, `updateQuantity`, `removeItem`, `removeProduct`, `clearCart`, `mergeCartItems`, `getCartSummary`, `groupCartForDisplay`, `isValidCallQuantity`, `clampCallQuantity` (giữ nguyên alias tương thích Phase 02).
- **Quy tắc số lượng:** Số nguyên dương `1..999`, từ chối `0`, âm, thập phân, `NaN`; khi `updateQuantity(..., 0)` tự xóa dòng khỏi giỏ.
- **Chỉ số tóm tắt (`getCartSummary`):** `groupCount`, `productCount`, `variantCount`, `totalQuantity`, `imageCount` (chỉ phục vụ thao tác gọi hàng).

---

## 5. Giao diện Admin (`/apps/purchasing/call`)

- Dùng `PurchasingCallWorkspace` với `mode="desktop"` (`src/components/purchasing/calling/call-workspace.tsx`).
- Layout 2 cột: bên trái gồm thanh tìm kiếm (có/không dấu + mã nhóm), bộ lọc size, danh sách nhóm sản phẩm, lưới ảnh thumbnail lazy-load 3–4 cột (chạm mở `VariantPickerDialog`, nút kính lúp xem ảnh lớn), phân trang; bên phải là `CartAndResultPanel` cố định (`sticky`).
- Luôn hiển thị badge `Trong giỏ: N` ngay trên thẻ sản phẩm đã chọn; giỏ không bị mất khi chuyển nhóm hoặc tìm kiếm.

---

## 6. Giao diện Mobile (`/apps/purchasing/mobile`)

- Dùng chung 100% `PurchasingCallWorkspace` với `mode="mobile"` (dùng chung cho cả Admin và Staff theo quyền `purchasing:call`).
- Tối ưu mobile-first: thanh tìm kiếm trên cùng, dải nhóm cuộn ngang (`overflow-x-auto`), lưới ảnh 2 cột, nút chạm lớn (`size-9` cho `-`/`+`), nút `Tải thêm`, và **thanh giỏ hàng cố định ở đáy màn hình** hiển thị số mẫu + tổng số lượng + nút mở modal Giỏ & Kết quả.

---

## 7. Quy tắc gộp sản phẩm

- Cùng `(productId, variantId)` → cộng dồn `quantity` (tối đa 999).
- Cùng `productId`, khác `variantId` → giữ riêng từng dòng size trong giỏ & text; gộp thành **1 `imageJob`** với `sizeSummary` nối bằng `" + "`.
- Cùng tên mẫu nhưng khác nhóm → `productId` khác nhau → **không bao giờ bị gộp**.

---

## 8. Quy tắc sinh text (`src/lib/purchasing/text-generator/index.ts`)

- Định dạng:
  ```text
  CCSILI
  40x60: chó tai dài (3)
  50x70: ball 02
  60x90: chó tai dài (2)
  ```
- Quy tắc đã kiểm chứng bằng unit test:
  - Mỗi nhóm có 1 header `groupCode` chính thức; giữa các nhóm cách nhau đúng 1 dòng trống (`\n\n`).
  - Mỗi size 1 dòng; nhiều mẫu cùng size ngăn cách bởi `", "`, không có dấu phẩy thừa cuối dòng.
  - `quantity === 1` không hiện ngoặc; `quantity > 1` hiện `tên mẫu (qty)`.
  - Giữ nguyên dấu tiếng Việt, giữ số `0` đầu (`02`, `08`), giữ nguyên tên mẫu chứa dấu phẩy/ngoặc (`"hoa (vàng), đỏ"`).
  - Không Markdown, không tiêu đề thừa, không dòng tổng số lượng.
  - **Sắp xếp size theo giá trị số** qua `compareSizeValues()` (`40x60` < `50x70` < `60x90` < `80x120` < `100x150` < `160x230`), ưu tiên `sort_order` danh mục trước; kết quả deterministic 100%.

---

## 9. Normalized Call Data Contract

Định nghĩa tại `src/lib/purchasing/calling-engine/normalize.ts` (`buildNormalizedCallSnapshot`):
- Nhận `CallItem[]` đã được server xác minh từ DB.
- Trả về `NormalizedCallSnapshot`:
  - `items`: danh sách `CallItem` đã gộp và sắp xếp chuẩn.
  - `text`: kết quả từ `formatCallText(items)`.
  - `summary`: `{ groupCount, productCount, variantCount, totalQuantity, imageCount }`.
  - `imageJobs`: `AggregatedCallItem[]` đầy đủ (có `imagePath` đã xác minh từ DB cho Phase 05 server-side).
  - `publicImageJobs`: `PublicImageJobSummary[]` an toàn trả về client (không chứa raw internal `imagePath`).

---

## 10. Image Generator Contract (Chuẩn bị cho Phase 05)

Định nghĩa tại `src/lib/purchasing/image-generator/index.ts`:
- `aggregateCallItemsForImages(items)`: 1 `productId` = 1 `AggregatedCallItem`.
- `buildImageSizeSummary(sizes)`: dùng cùng `compareSizeValues()`, format `60x90` (SL=1), `60x90(2)` (SL>1), `40x60(3) + 60x90(2)` (nhiều size).
- Sử dụng `displaySize` theo cấu hình DB từng nhóm/mẫu, **không hardcode `M2`/`M4`/`M6` của Bali To cho toàn hệ thống**.
- Tổng số lượng của `imageJobs` luôn khớp tuyệt đối với `summary.totalQuantity` và text output.

---

## 11. API Contract thực tế

| Endpoint | Method | Quyền | Request | Response |
| --- | --- | --- | --- | --- |
| `/api/purchasing/generate` | `POST` | `purchasing:call` | `{ items: [{ productId, variantId, quantity }] }` | `200 { success: true, text, summary, imageJobs }` / `409 { success: false, errorCode: "catalog_conflict", conflicts }` / `400` / `401` / `403` / `404` |
| `/api/purchasing/cart/validate` | `POST` | `purchasing:call` | `{ items: [{ productId, variantId, quantity }] }` | `200 { success: true, validItems, conflicts }` |

- Cả 2 endpoint đều gắn header `Cache-Control: private, no-store`, giới hạn body `64 KB`, và không trả `service_role` hay `imagePath` thô về client.

---

## 12. Cơ chế lưu nháp (`src/lib/purchasing/cart/storage.ts`)

- Lưu tại `localStorage` với key `purchasing:cart-draft:v1:${userId}` (`version = 1`).
- Tuyệt đối không lưu access token, service role key hay base64 ảnh.
- Tách biệt hoàn toàn theo `userId` (đổi tài khoản không bao giờ thấy nháp của người trước).
- Khi khôi phục sau refresh, client gọi `POST /api/purchasing/cart/validate` để làm mới tên/size từ DB và hiển thị banner cảnh báo nếu có mẫu/nhóm/size đã bị ẩn hoặc xóa (không âm thầm đổi số lượng hay xóa ngầm).
- Khi người dùng chỉnh sửa giỏ sau khi đã sinh kết quả, `result` lập tức được reset để không bao giờ hiển thị kết quả cũ của giỏ trước.

---

## 13. Authentication và RBAC

- Tái sử dụng toàn bộ `src/lib/auth/session.ts`, `permissions.ts`, `src/proxy.ts`.
- `/apps/purchasing/call`, `/apps/purchasing/mobile`, `POST /api/purchasing/generate`, `POST /api/purchasing/cart/validate` yêu cầu `purchasing:call` (`admin` và `staff` đang active).
- `viewer`, anonymous và tài khoản inactive đều bị từ chối ở cả Proxy, Server Page, API và RLS.
- Staff không có quyền CRUD danh mục (`purchasing:manage`, `purchasing:import`).

---

## 14. Giới hạn Request và Quantity

| Giới hạn | Giá trị | Nơi kiểm soát |
| --- | --- | --- |
| Số dòng tối đa / giỏ & request | `200` (`PURCHASING_MAX_CART_ITEMS`) | `config.ts`, Zod schema ở API |
| Số lượng tối đa / dòng variant | `999` (`PURCHASING_MAX_ITEM_QUANTITY`) | `config.ts`, Cart Engine, UI input, Zod schema |
| Dung lượng body JSON | `64 KB` | `/api/purchasing/generate`, `/api/purchasing/cart/validate` |
| Batch DB queries | Tối đa 3 query `.in()` / request | `calling-engine/server.ts` |

---

## 15. Danh sách file đã thay đổi / thêm mới

### Chỉnh sửa (Modified)
- `package.json` — đăng ký `calling-engine.test.ts` & `calling-engine.integration.test.ts` vào script `test`
- `src/lib/purchasing/config.ts` — thêm `PURCHASING_MAX_CART_ITEMS`, `PURCHASING_MAX_ITEM_QUANTITY`
- `src/lib/purchasing/catalog/normalizers.ts` — thêm `compareSizeValues()` (sắp xếp kích thước theo giá trị số)
- `src/lib/purchasing/cart/index.ts` — hoàn thiện Shared Cart Engine (`addItems`, `removeProduct`, `clearCart`, `getCartSummary`, `groupCartForDisplay`, `isValidCallQuantity`)
- `src/lib/purchasing/text-generator/index.ts` — dùng `compareSizeValues()` & khóa `productId`
- `src/lib/purchasing/image-generator/index.ts` — dùng `compareSizeValues()` & thêm `PublicImageJobSummary`, `toPublicImageJob`
- `src/app/(authenticated)/(purchasing)/apps/purchasing/call/page.tsx` — giao diện gọi hàng Admin Desktop
- `src/app/(authenticated)/(purchasing)/apps/purchasing/mobile/page.tsx` — giao diện gọi hàng Mobile

### Tạo mới (Added)
- `src/lib/purchasing/cart/storage.ts`
- `src/lib/purchasing/calling-engine/normalize.ts`
- `src/lib/purchasing/calling-engine/server.ts`
- `src/lib/purchasing/calling-engine/calling-engine.test.ts`
- `src/lib/purchasing/calling-engine/calling-engine.integration.test.ts`
- `src/app/api/purchasing/generate/route.ts`
- `src/app/api/purchasing/cart/validate/route.ts`
- `src/components/purchasing/calling/variant-picker-dialog.tsx`
- `src/components/purchasing/calling/cart-and-result-panel.tsx`
- `src/components/purchasing/calling/call-workspace.tsx`
- `docs/purchasing/PHASE_04_REPORT.md`

---

## 16. Migrations bổ sung

**Không cần migration mới trong Phase 04.** Sử dụng hoàn toàn schema Phase 02 (`00082`, `00083`).

---

## 17. Kết quả từng test đã chạy

| Hạng mục | Lệnh thực tế | Kết quả |
| --- | --- | --- |
| **Purchasing + Calling Engine + Catalog + Auth + App Shell Tests** | `node --env-file=.env.local --test --test-concurrency=1 src/lib/purchasing/purchasing-foundation.test.ts src/lib/purchasing/catalog/catalog.test.ts src/lib/purchasing/calling-engine/calling-engine.test.ts src/lib/auth/permissions.test.ts src/lib/auth/role.test.ts src/lib/apps/apps.test.ts src/lib/purchasing/purchasing-foundation.integration.test.ts src/lib/purchasing/catalog/catalog.integration.test.ts src/lib/purchasing/calling-engine/calling-engine.integration.test.ts src/lib/auth/auth.integration.test.ts` | **PASS** — **61/61 tests passed (0 fail)** |
| **TypeScript Type Check** | `npx tsc --noEmit` | **PASS** — Exit code `0`, 0 errors |
| **ESLint** | `npm run lint` | **PASS** — Exit code `0`, 0 errors (1 pre-existing warning ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`) |
| **Production Build** | `npm run build` | **PASS** — Exit code `0`, compiled in 18.4s, đủ `/api/purchasing/generate`, `/api/purchasing/cart/validate`, `/apps/purchasing/call`, `/apps/purchasing/mobile` |
| **Playwright UI / Mobile E2E** | Chưa chạy trong phiên này | **CHƯA CHẠY** — Có hướng dẫn kiểm thử thủ công ở mục 19 |

---

## 18. Screenshot giao diện

Chưa chụp screenshot tự động trong phiên này.

---

## 19. Hướng dẫn kiểm thử thủ công

1. Đảm bảo `.env.local` có `PURCHASING_ENABLED=true`, Supabase local đang chạy, và đã có một vài mẫu + size trong danh mục (từ Phase 03).
2. Đăng nhập bằng tài khoản **Admin** hoặc **Staff** → vào `/apps/purchasing/call` (Desktop) và `/apps/purchasing/mobile` (Mobile / DevTools 390px).
3. Tìm kiếm có dấu/không dấu, lọc theo nhóm và kích thước.
4. Chạm 1 mẫu → nhập nhiều size cùng lúc (vd `40x60: 3`, `50x70: 0`, `60x90: 2`) → bấm **Thêm vào giỏ** → kiểm tra giỏ chỉ tạo 2 dòng (không tạo dòng 0).
5. Thêm tiếp chính mẫu & size `60x90` thêm `2` → kiểm tra cộng dồn thành `4`.
6. Chuyển nhóm, tìm kiếm, rồi **Refresh (F5)** → kiểm tra giỏ nháp được khôi phục nguyên vẹn.
7. Bấm **Gọi hàng** → kiểm tra text đúng định dạng nghiệp vụ, bấm **Sao chép text**, thử dán sang Notepad/Zalo.
8. Bấm **Tiếp tục chỉnh sửa** → tăng số lượng một size → xác nhận kết quả cũ tự reset để không gây nhầm lẫn.
9. Thử ẩn 1 mẫu ở tab Admin Catalog rồi bấm **Gọi hàng** lại → xác nhận trả `409` kèm banner cảnh báo đỏ/vàng rõ ràng và nút xóa mục không khả dụng.

---

## 20. Những lỗi và hạn chế còn tồn tại

1. **Image Renderer & Download/ZIP** chưa triển khai (thuộc Phase 05); giao diện kết quả đang hiển thị rõ thông báo *"Chưa khả dụng"* cùng số lượng ảnh dự kiến.
2. **PWA Manifest, Service Worker & Web Share API sang Zalo** chưa triển khai (thuộc Phase 06).
3. **Playwright E2E UI tests** cho luồng desktop & mobile chưa chạy tự động trong Phase 04 (dự kiến hoàn thiện ở Phase 07).

---

## 21. Checklist nghiệm thu Phase 04

- [x] Admin và Staff đều duyệt danh mục active và gọi hàng được trên cả `/apps/purchasing/call` và `/apps/purchasing/mobile`.
- [x] Chọn nhiều kích thước cùng lúc trên 1 mẫu, nhập số trực tiếp hoặc `+`/`-`, bỏ qua size = 0.
- [x] Shared Cart Engine gộp đúng theo `(productId, variantId)`, không gộp khác nhóm, không mất giỏ khi chuyển nhóm/tìm kiếm.
- [x] Lưu nháp `localStorage` phân tách theo `userId`, validate với DB khi khôi phục và cảnh báo mục không khả dụng.
- [x] Authoritative Server Calling Engine (`POST /api/purchasing/generate`) batch query không N+1, không tin dữ liệu client, trả `409` khi xung đột.
- [x] Text Generator chuẩn định dạng nghiệp vụ, sắp xếp size theo giá trị số (`40x60` trước `100x150`), giữ dấu tiếng Việt & `02`/`08` & dấu phẩy/ngoặc trong tên mẫu.
- [x] Normalized Call Snapshot là nguồn duy nhất cấp cho cả Text và Image Jobs Contract (khớp 100% số lượng).
- [x] Giao diện kết quả có Sao chép text (Clipboard API + fallback), Tiếp tục chỉnh sửa, Tạo lượt mới, và reset kết quả cũ khi giỏ thay đổi.
- [x] 61/61 tests, `tsc --noEmit`, `npm run lint`, `npm run build` đều PASS.
- [x] Không merge `master`, không deploy/apply production, không sửa `tham-goi-hang`, chưa chuyển Phase 05.

---

## 22. Hướng dẫn tích hợp Phase 05 (Image Engine)

1. Tạo endpoint `POST /api/purchasing/render-images` (authorize `purchasing:call`, nhận `{ items: [{ productId, variantId, quantity }] }`).
2. Gọi trực tiếp `resolveAndGenerateCall(items)` từ `src/lib/purchasing/calling-engine/server.ts` → lấy `result.snapshot.imageJobs` (đã xác minh `productId`, `imagePath`, `sizeSummary`, `fileName` từ DB thật, không tin metadata từ client!).
3. Với mỗi `AggregatedCallItem` (giới hạn batch `<= PURCHASING_MAX_RENDER_BATCH = 10` ảnh/request):
   - Tải buffer ảnh gốc bằng `downloadPurchasingOriginalImage(job.imagePath)` từ `src/lib/purchasing/catalog/storage.ts`.
   - Render overlay `job.sizeSummary` (vd `60x90(2)` hoặc `40x60(3) + 60x90(2)`) bằng `sharp` + `@resvg/resvg-js` + font `Inter Black` theo đúng contract `PurchasingImageRenderer` trong `src/lib/purchasing/image-generator/index.ts`.
4. Gắn nút **"Sinh ảnh gọi hàng"** thay thế placeholder trong `src/components/purchasing/calling/cart-and-result-panel.tsx`.
