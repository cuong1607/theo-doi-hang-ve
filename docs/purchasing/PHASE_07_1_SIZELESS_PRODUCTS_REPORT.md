# PHASE 07.1 — SUPPORT PRODUCTS WITHOUT SIZE REPORT

**Repository:** `theo-doi-hang-ve`  
**Branch:** `feature/purchasing-pwa`  
**Ngày hoàn thành:** 2026-12-04  
**Trạng thái:** Hoàn tất triển khai hỗ trợ sản phẩm không có kích thước (`size_mode = 'none'`) đồng nhất trên toàn bộ Database, Catalog, Import, Group Sync, Cart Engine, Calling Engine, Text Generator, Image Generator, Desktop Web và PWA Mobile. **Chưa tự apply migration `00085` lên production.**

---

## 1. Kiến trúc trước và sau khi thay đổi

- **Trước Phase 07.1:** Mọi dòng gọi hàng (`CallItem`, `PurchasingRenderRequestItem`, API `/generate`, `/cart/validate`, `/generate-images`) đều bắt buộc `variantId` là UUID tồn tại trong `purchasing_variants`. Sản phẩm không có variant bị chặn gọi hàng.
- **Sau Phase 07.1:** Tái sử dụng trọn vẹn **1 Cart Engine, 1 Calling Engine, 1 Text Generator, 1 Image Generator** (không tạo bộ xử lý riêng, không tạo size giả):
  - Mở rộng `purchasing_products.size_mode` thành 3 giá trị rõ ràng: `inherit` | `custom` | `none`.
  - `CallItem.variantId` và `PurchasingRenderRequestItem.variantId` cho phép `string | null` — trong đó `null` **chỉ được server chấp nhận** khi sản phẩm đó thực sự có `size_mode === 'none'`.

---

## 2. Cơ chế xác định sản phẩm không có kích thước

Phân biệt nghiêm ngặt 4 trạng thái:
1. **Có kích thước (`inherit` / `custom` có active variants):** gọi hàng bình thường bằng `variantId` thực tế.
2. **Không có kích thước (`size_mode = 'none'`):** gọi hàng trực tiếp với `variantId: null`, không cần variant, không tạo size giả.
3. **Có kích thước nhưng toàn bộ variants đang `is_active = false`:** vẫn có `size_mode = 'inherit'` hoặc `'custom'` → **tuyệt đối không** tự chuyển thành `none`; UI báo chưa có kích thước hoạt động và server từ chối `variantId: null` (HTTP 409).
4. **Thiếu variants do dữ liệu cũ / chưa đồng bộ:** vẫn giữ `inherit` / `custom` → Admin dùng tính năng Đồng bộ ở `/apps/purchasing/groups`.

---

## 3. Database Changes

- Migration mới: `supabase/migrations/00085_purchasing_product_size_mode_none.sql`
  - Cập nhật CHECK constraint `purchasing_products_size_mode_valid` thành `CHECK (size_mode IN ('inherit', 'custom', 'none'))`.
  - Không thay đổi dữ liệu cũ, không xóa variants, không tự chuyển sản phẩm 0 variants sang `none`.
  - Đã apply và kiểm thử trên local Supabase (`127.0.0.1:55321`). **Chưa apply lên production.**
- Rollback SQL: `docs/purchasing/phase-07-1-rollback.sql`.

---

## 4. Cart Item Contract & Quy tắc gộp giỏ

- Contract: `{ productId: string, variantId: string | null, quantity: number }`.
- Key chuẩn hóa: `callItemKey(productId, variantId)` = `${productId}::${variantId ?? "__NO_SIZE__"}`.
- Sản phẩm không size cùng `productId` tự cộng dồn số lượng (`2 + 3 → 5`) trên 1 dòng duy nhất; không gộp sản phẩm khác hoặc nhóm khác có trùng tên mẫu.
- Tương thích ngược 100% với giỏ nháp `localStorage` v1 cũ.

---

## 5. Server-side Validation (Shared Calling Engine)

Tại `src/lib/purchasing/calling-engine/server.ts`:
- `variantId === null`: bắt buộc `product.size_mode === "none"` (cùng group active, product active, quantity hợp lệ). Nếu `product.size_mode !== "none"` → trả conflict 409 (`"Mẫu ... yêu cầu chọn kích thước hợp lệ."`), chống bypass hoàn toàn.
- `variantId !== null`: nếu `product.size_mode === "none"` → trả conflict 409 báo người dùng cập nhật lại giỏ (khi trạng thái size thay đổi lúc sản phẩm đang trong giỏ).

---

## 6. Text Generator Format

Tại `src/lib/purchasing/text-generator/index.ts`:
- Sản phẩm có size: giữ nguyên 100% định dạng cũ (`ARAP\n80x150: 02 (3)`).
- Sản phẩm không size: chỉ hiển thị tên mẫu và số lượng (`BEP\n01 (3), 02, 05 (2)` — ẩn `(1)`, không `null`/`N/A`/`Default`/`Freesize`, không dấu `:` thừa).
- Nhóm hỗn hợp (vừa có sản phẩm có size vừa có sản phẩm không size): hiển thị các dòng có size trước, sau đó gom sản phẩm không size trên 1 dòng ngay dưới cùng header nhóm (không trùng header).

---

## 7. Image Generator Format

Tại `src/lib/purchasing/image-generator/index.ts` & `renderer.ts`:
- Sản phẩm có size: giữ nguyên (`60x90`, `60x90(2)`, `40x60(3) + 60x90(2)`).
- Sản phẩm không size:
  - `quantity === 1`: `sizeSummary = ""` → renderer bỏ qua lớp overlay chữ, xuất trực tiếp JPEG quality 90 sạch từ ảnh gốc (EXIF-rotated, alpha-flattened).
  - `quantity > 1`: `sizeSummary = "(3)"`, `"(10)"` → chèn đúng `"(3)"` bằng font Inter Black, chữ trắng, viền đen, căn giữa.
- Download `.jpg`, Desktop ZIP, Web Share đơn/nhiều/theo đợt hoạt động đồng nhất vì sử dụng chung `RenderedImageAsset`.

---

## 8 & 9. Admin UI & Mobile UI

- **Admin Catalog (`/apps/purchasing/catalog`):** thêm lựa chọn 3 chế độ kích thước (**Kế thừa kích thước nhóm** / **Kích thước tùy chỉnh** / **Không có kích thước**) trong modal Tạo/Sửa mẫu. Khi chọn **Không có kích thước**, ẩn danh sách size và lưu `sizeMode = "none"`.
- **Bulk Import (`/apps/purchasing/import`):** nhóm chưa có size mặc định và không nhập size riêng sẽ tự tạo sản phẩm với `sizeMode = "none"` mà không báo lỗi.
- **Group Size Sync (`/apps/purchasing/groups`):** sản phẩm `sizeMode = "none"` không bao giờ bị tự động thêm size (kể cả khi chọn `all_products`), trừ khi Admin chủ động chọn mẫu cụ thể và xác nhận chuyển sang `inherit`.
- **Quantity Selector & Cart UI (chung cho `/apps/purchasing/call` và `/apps/purchasing/mobile`):** sản phẩm `none` hiển thị 1 cụm nhập số lượng (`-` / input / `+` / Thêm vào giỏ) sạch sẽ; giỏ hàng không bao giờ hiện `null`, `N/A`, `Default` hay `Freesize`.

---

## 10. Danh sách file tạo mới / chỉnh sửa

- **Tạo mới:** `supabase/migrations/00085_purchasing_product_size_mode_none.sql`, `docs/purchasing/phase-07-1-rollback.sql`, `src/lib/purchasing/sizeless.test.ts`, `docs/purchasing/PHASE_07_1_SIZELESS_PRODUCTS_REPORT.md`.
- **Chỉnh sửa:** `src/lib/purchasing/types.ts`, `src/lib/purchasing/cart/index.ts`, `src/lib/purchasing/text-generator/index.ts`, `src/lib/purchasing/image-generator/index.ts`, `src/lib/purchasing/image-generator/renderer.ts`, `src/lib/purchasing/calling-engine/server.ts`, `src/lib/purchasing/catalog/queries.ts`, `src/lib/purchasing/catalog/mutations.ts`, `src/lib/purchasing/catalog/size-sync-planner.ts`, `src/lib/purchasing/catalog/size-sync.ts`, `src/app/api/purchasing/{generate,cart/validate,generate-images,products,products/[productId],import/execute}/route.ts`, `src/components/purchasing/admin/{catalog-manager,import-wizard}.tsx`, `src/components/purchasing/calling/{variant-picker-dialog,cart-and-result-panel,call-workspace,rendered-images-section}.tsx`, `package.json`, `docs/purchasing/PHASE_07_GO_LIVE_REPORT.md`.

---

## 11, 12, 13. Kết quả Kiểm thử & Production Build

- Unit & Integration Tests (`sizeless.test.ts` + toàn bộ Purchasing/Auth/App Shell regression): **69/69 PASS** (Tests 01–07 sizeless, mixed cart, qty 1 clean JPEG, qty 3 `"(3)"` JPEG, merge, `none` sync isolation).
- `npx tsc --noEmit`: **PASS (0 errors)**.
- `npm run lint`: **PASS (0 errors)**.
- `npm run build` (Next.js 16.3.5 Turbopack): **PASS (0 errors, 0 Turbopack warnings)**.

---

## 14 & 15. Hướng dẫn Production & Hạn chế còn lại

1. Apply lần lượt `00084_purchasing_product_size_mode.sql` và `00085_purchasing_product_size_mode_none.sql` trên Supabase production trước khi deploy bản release candidate.
2. Không cần chạy script chuyển đổi dữ liệu hàng loạt cho `none` — Admin chủ động chọn chế độ **Không có kích thước** cho các mẫu thực sự không có size hoặc import vào nhóm không cấu hình size mặc định.
3. Chưa thực hiện kiểm thử chia sẻ ảnh sản phẩm không size trên điện thoại Android/iPhone thật với Zalo (chung cổng xác nhận máy thật của Phase 07).
