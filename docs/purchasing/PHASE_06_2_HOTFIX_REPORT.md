# PHASE 06.2 — HOTFIX GROUP SIZE SYNCHRONIZATION REPORT

**Repository:** `theo-doi-hang-ve`  
**Branch:** `feature/purchasing-pwa`  
**Ngày hoàn thành:** 2026-12-04  
**Trạng thái:** Đã hoàn tất phân tích nguyên nhân gốc, triển khai đồng bộ kích thước nhóm (`inherit` / `custom`), công cụ Admin Preview/Sync, script audit read-only & backfill dry-run/apply, và xác minh tự động trên môi trường local Supabase. **Chưa tự động chạy migration hay backfill lên production** (chờ chủ dự án xác nhận và thực thi theo hướng dẫn mục 14).

---

## 1. Root Cause thực tế

Qua kiểm tra trực tiếp migration `00082_purchasing_foundation.sql`, `src/lib/purchasing/catalog/mutations.ts`, `src/lib/purchasing/catalog/queries.ts` và dữ liệu local DB:

1. **Nguyên nhân chính #1 — `saveGroupDefaultSizes()` không đồng bộ sang `purchasing_variants`:**
   - Trước hotfix, `saveGroupDefaultSizes()` chỉ xóa và ghi lại bảng `purchasing_group_sizes` mà hoàn toàn không tạo biến thể mới cho các sản phẩm đã tồn tại.
   - Do đó khi các mẫu trong `ARAP` (và `BACAU`) được import trước thời điểm nhóm có đủ 7 kích thước mặc định, chúng chỉ có 2–4 biến thể trong `purchasing_variants`. Khi Admin bổ sung các size còn thiếu vào nhóm, giao diện gọi hàng (vốn đọc đúng từ `purchasing_variants`) không thể hiển thị các size chưa tồn tại.
2. **Nguyên nhân chính #2 — Chưa có cơ chế phân biệt sản phẩm kế thừa (`inherit`) và tùy chỉnh (`custom`):**
   - Bảng `purchasing_products` chưa có cột `size_mode`, dẫn tới hệ thống không biết mẫu nào được phép tự động đồng bộ khi nhóm thêm/ẩn size và mẫu nào cần giữ nguyên kích thước riêng.
3. **Lỗi tiềm ẩn nghiêm trọng phát hiện thêm trong `queries.ts` (đã xử lý trong hotfix này):**
   - `listPurchasingProducts()` và `listDistinctCatalogSizes()` trước đây query toàn bộ bảng `purchasing_variants` trong 1 lần không phân trang/lọc theo `product_id`. Khi tổng số biến thể vượt mốc 1.000 dòng (giới hạn mặc định của PostgREST/Supabase), danh sách biến thể sẽ bị cắt cụt âm thầm. Đã sửa sang truy vấn chunked theo từng lô 100 `product_id` và phân trang cho `listDistinctCatalogSizes()`.
4. **Cải thiện an toàn trong `syncProductVariants()`:**
   - Thay thế hard-delete các variant bị bỏ chọn bằng soft-hide (`is_active = false`) để không bao giờ phá vỡ tham chiếu `variantId` hoặc giỏ nháp đang lưu.

---

## 2. Kết quả Audit Read-Only tất cả nhóm (môi trường local)

Lệnh chạy (read-only): `node --env-file=.env.local scripts/purchasing/audit-group-sizes.ts`

- Tổng số nhóm: **22** | Tổng số mẫu: **50** | Tổng số biến thể trước hotfix: **160**
- Kết quả các nhóm ưu tiên:

| Nhóm | Trạng thái | Số mẫu | Size mặc định active | Mẫu thiếu size | Biến thể inactive trùng size nhóm | Size tùy chỉnh dư | Mẫu 0 size |
|---|---|---:|---:|---:|---:|---:|---:|
| **ARAP** | ACTIVE | 9 | 7 (`100x150, 80x150, 80x200, 120x160, 140x200, 160x230, 200x300`) | **9** | 0 | 0 | 0 |
| **BACAU** | ACTIVE | 1 | 7 (`100x150, 80x150, 80x200, 120x160, 140x200, 160x230, 200x300`) | **1** | 0 | 0 | 0 |
| **BALI** | ACTIVE | 0 | 7 | 0 | 0 | 0 | 0 |
| **CARO** | ACTIVE | 0 | 7 | 0 | 0 | 0 | 0 |
| **CCSILI** | ACTIVE | 40 | 3 (`40x60, 50x70, 60x90`) | 0 | 0 | 0 | 0 |
| **CHUICHAN** | ACTIVE | 0 | 3 (`40x60, 50x70, 60x90`) | 0 | 0 | 0 | 0 |
| 16 nhóm còn lại | ACTIVE | 0 | 0–3 | 0 | 0 | 0 | 0 |

*(Ghi chú: Để audit dữ liệu **production** ở chế độ read-only trước khi sửa, chạy đúng script `scripts/purchasing/audit-group-sizes.ts` với biến môi trường Supabase production.)*

---

## 3. Các sản phẩm thiếu kích thước (trước hotfix trên local DB)

- **ARAP (`01` đến `09`, 9 mẫu):** đang chỉ có 4 size (`120x160, 140x200, 160x230, 200x300`), thiếu 3 size (`100x150, 80x150, 80x200`) → thiếu tổng cộng **27 variants**.
- **BACAU (`01`, 1 mẫu):** đang chỉ có 4 size, thiếu 3 size (`100x150, 80x150, 80x200`) → thiếu **3 variants**.

---

## 4. Phương án đồng bộ (`size-sync-planner.ts` & `size-sync.ts`)

Xây dựng shared service đồng bộ dùng chung cho API Admin, trang `/apps/purchasing/groups` và CLI backfill:
- **Chế độ 1 — `add_missing` (Mặc định & an toàn nhất):**
  - Chỉ tạo các biến thể còn thiếu chưa từng tồn tại trên mẫu (`upsert(..., { onConflict: "product_id,size", ignoreDuplicates: true })`).
  - Giữ nguyên UUID của toàn bộ biến thể đang có.
  - Không xóa/ẩn kích thước tùy chỉnh dư của mẫu.
  - Không tự động bật lại biến thể đã bị Admin chủ động ẩn (`is_active = false`); báo rõ danh sách `skippedInactive` trong Preview.
  - Idempotent tuyệt đối: chạy lại nhiều lần không sinh trùng.
- **Chế độ 2 — `replace_with_group` (Lựa chọn chủ động có cảnh báo):**
  - Bắt buộc xem Preview trước khi xác nhận.
  - Tạo mới size nhóm còn thiếu, bật lại size nhóm đang bị ẩn, và **soft-hide (`is_active = false`)** các size nằm ngoài nhóm (tuyệt đối không hard-delete).
- **Cache invalidation:** tự động gọi `revalidatePath("/apps/purchasing", "layout")` sau khi lưu kích thước nhóm hoặc đồng bộ để Admin Web và PWA cập nhật ngay mà không cần redeploy.

---

## 5. Cơ chế `inherit` và `custom`

- Thêm cột `size_mode text NOT NULL DEFAULT 'custom' CHECK (size_mode IN ('inherit', 'custom'))` trên `purchasing_products`.
- **An toàn với dữ liệu cũ:** toàn bộ sản phẩm cũ trước migration giữ mặc định `'custom'` (không bao giờ bị tự động ghi đè ngầm). Admin xem Preview trên `/apps/purchasing/groups` hoặc CLI backfill rồi chủ động xác nhận chuyển các mẫu cần kế thừa sang `'inherit'`.
- **Sản phẩm tạo mới / Bulk Import mới:** mặc định đặt `'inherit'` nếu dùng bộ kích thước nhóm; đặt `'custom'` nếu Admin chủ động nhập danh sách kích thước riêng. Khi re-import sản phẩm trùng, không tự ý ghi đè cấu hình `custom`.

---

## 6. Danh sách file đã tạo mới / chỉnh sửa

**Tạo mới:**
- `supabase/migrations/00084_purchasing_product_size_mode.sql`
- `docs/purchasing/phase-06-2-rollback.sql`
- `src/lib/purchasing/catalog/size-sync-planner.ts`
- `src/lib/purchasing/catalog/size-sync.ts`
- `src/app/api/purchasing/groups/[groupId]/sync-sizes/route.ts`
- `scripts/purchasing/audit-group-sizes.ts`
- `scripts/purchasing/backfill-group-sizes.ts`
- `src/lib/purchasing/catalog/size-sync.test.ts`
- `src/lib/purchasing/catalog/size-sync.integration.test.ts`
- `scripts/e2e/purchasing-group-sync.ts`
- `docs/purchasing/PHASE_06_2_HOTFIX_REPORT.md`

**Chỉnh sửa:**
- `src/lib/purchasing/types.ts` (thêm `ProductSizeMode`, `sizeMode`)
- `src/lib/purchasing/catalog/queries.ts` (trả `sizeMode`, `inheritProductCount`/`customProductCount`, sửa truy vấn chunked/paginated tránh giới hạn 1.000 dòng)
- `src/lib/purchasing/catalog/mutations.ts` (hỗ trợ `sizeMode`, soft-hide thay hard-delete trong `syncProductVariants`, cập nhật Bulk Import, `revalidatePath`)
- `src/app/api/purchasing/groups/[groupId]/sizes/route.ts` (hỗ trợ tùy chọn `sync` ngay khi lưu kích thước mặc định)
- `src/app/api/purchasing/products/route.ts`, `src/app/api/purchasing/products/[productId]/route.ts`, `src/app/api/purchasing/import/execute/route.ts`
- `src/components/purchasing/admin/groups-manager.tsx` (thêm nút **Đồng bộ**, modal Preview/Sync đầy đủ và tùy chọn đồng bộ ngay khi lưu size mặc định)
- `src/components/purchasing/admin/import-wizard.tsx` (gửi đúng `sizeMode: "inherit" | "custom"`)
- `package.json` (đăng ký `size-sync.test.ts` và `size-sync.integration.test.ts`)

---

## 7. Migration

- File: `supabase/migrations/00084_purchasing_product_size_mode.sql`
- Tác động: thêm cột `size_mode` (`DEFAULT 'custom'`) và index `idx_purchasing_products_group_size_mode` trên `public.purchasing_products`. Không khóa dài, không xóa dữ liệu, tương thích ngược hoàn toàn.
- Trạng thái: **Đã apply và kiểm thử trên local Supabase (`127.0.0.1:55321`)**. Chưa apply lên production.

---

## 8. Script Audit & Backfill (Dry-Run mặc định)

- Audit (read-only):
  ```bash
  node --env-file=.env.local scripts/purchasing/audit-group-sizes.ts
  node --env-file=.env.local scripts/purchasing/audit-group-sizes.ts --group=ARAP
  ```
- Backfill (mặc định **dry-run**, phải truyền `--apply` mới ghi DB; đọc trực tiếp từ `purchasing_group_sizes`, không hardcode):
  ```bash
  # Dry-run xem trước ARAP:
  node --env-file=.env.local scripts/purchasing/backfill-group-sizes.ts --group=ARAP --switch-to-inherit
  # Thực thi sau khi Admin xác nhận:
  node --env-file=.env.local scripts/purchasing/backfill-group-sizes.ts --group=ARAP --switch-to-inherit --apply
  ```

---

## 9. Số liệu trước và sau trong môi trường kiểm thử (local DB)

- **Trước backfill:** `ARAP` 9 mẫu thiếu 27 variants, `BACAU` 1 mẫu thiếu 3 variants (tổng 160 variants).
- **Sau backfill (lần 1):** `updatedProducts=10, createdVariants=30, switchedToInherit=10, failed=0` (tổng 190 variants).
- **Chạy lại backfill (lần 2 — kiểm chứng idempotency):** `createdVariants=0, failed=0`.
- **Audit lại sau backfill:** `ARAP` missing=0 (9/9 mẫu đủ 7 size), `BACAU` missing=0 (1/1 mẫu đủ 7 size).

---

## 10, 11, 12. Kết quả kiểm thử Admin Web, PWA, Text & Ảnh

| Hạng mục kiểm thử | Lệnh chạy | Kết quả |
|---|---|---|
| Unit tests Phase 06.2 (Tests 01–05: ARAP repro, multi-inherit, custom isolation, idempotency, inactive preservation, replace soft-hide) | `node --env-file=.env.local --test src/lib/purchasing/catalog/size-sync.test.ts` | **PASS (4/4)** |
| Integration test Phase 06.2 (DB thật local + Calling text + JPEG render trên size `160x230` SL 3) | `node --env-file=.env.local --test src/lib/purchasing/catalog/size-sync.integration.test.ts` | **PASS (1/1)** |
| Full Purchasing + App Shell + Permissions suite | `node --env-file=.env.local --test ...` | **PASS (67/67)** |
| Playwright E2E Phase 06.2 (`purchasing-group-sync.ts`): Admin `/apps/purchasing/groups` Sync Dialog, Desktop `/apps/purchasing/call` ARAP-02 đủ 7 size + chọn `160x230` SL 3 sinh text & JPEG, PWA `/apps/purchasing/mobile` Staff khớp 7/7 size giống hệt Desktop | `node --env-file=.env.local scripts/e2e/purchasing-group-sync.ts http://localhost:3000` | **PASS (3/3)** |
| TypeScript | `npx tsc --noEmit` | **PASS (0 errors)** |
| ESLint | `npm run lint` | **PASS (0 errors; 1 warning có sẵn ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`)** |

---

## 13. Production build

- `npx next typegen` + `npx tsc --noEmit` + `npm run lint`: **PASS (0 errors)**.
- `npm run build` **chưa chạy trực tiếp** trong phiên này do server `next dev` của người dùng đang chạy trên cổng `3000` (giữ khóa `.next/`). Khuyến nghị chạy `npm run build` sau khi dừng `next dev` hoặc kiểm tra trực tiếp trên Vercel Preview build trước khi merge.

---

## 14. Hướng dẫn cập nhật dữ liệu Production an toàn

1. **Bước 1 — Audit read-only production:** chạy `scripts/purchasing/audit-group-sizes.ts` trỏ tới env production để ghi nhận chính xác nhóm nào, mẫu nào đang thiếu size hoặc có size riêng.
2. **Bước 2 — Apply migration `00084`:** chạy `supabase/migrations/00084_purchasing_product_size_mode.sql` lên Supabase production (mặc định toàn bộ mẫu cũ là `custom`, không thay đổi dữ liệu).
3. **Bước 3 — Deploy code hotfix** (hoặc Preview trước).
4. **Bước 4 — Dry-run & Đồng bộ ARAP (và các nhóm khác sau khi xác nhận):**
   - Cách A (UI): vào `/apps/purchasing/groups` → bấm **Đồng bộ** ở dòng `ARAP` → chọn chế độ **Bổ sung kích thước còn thiếu**, chọn phạm vi mẫu cần đồng bộ, tick **Chuyển sang chế độ kế thừa (inherit)** → kiểm tra kỹ Preview → bấm **Xác nhận đồng bộ**.
   - Cách B (CLI): chạy `backfill-group-sizes.ts --group=ARAP --switch-to-inherit` (dry-run), kiểm tra output rồi mới thêm `--apply`.
5. **Bước 5 — Xác minh trên Production:** mở `/apps/purchasing/call` và `/apps/purchasing/mobile`, chọn `ARAP — 02`, kiểm tra hiển thị đủ 7 size (`100x150, 80x150, 80x200, 120x160, 140x200, 160x230, 200x300`), thử chọn `160x230` SL `3` → sinh text & ảnh JPEG.

---

## 15. Hướng dẫn Rollback

- **Rollback schema `size_mode`:** chạy `docs/purchasing/phase-06-2-rollback.sql` (chỉ gỡ cột `size_mode` và index, không ảnh hưởng sản phẩm/biến thể).
- **Rollback code:** `git revert` commit hotfix (không mất bất kỳ variant nào đã tạo).

---

## 16. Các blocker / lưu ý còn tồn tại

- Chưa chạy `audit-group-sizes.ts` trên database production thực tế (do giới hạn môi trường dev chỉ kết nối local Supabase).
- Chưa chạy `npm run build` do `next dev` đang giữ khóa `.next/`.
- Chờ chủ dự án review, test và xác nhận trước khi thực thi migration/backfill production và chuyển sang Phase 07.
