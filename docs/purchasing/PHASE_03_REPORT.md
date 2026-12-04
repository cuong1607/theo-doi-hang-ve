# PHASE 03 — REPORT: PURCHASING ADMIN CATALOG

> **Ngày hoàn thành:** 2026-12-04  
> **Branch phát triển:** `feature/purchasing-pwa`  
> **Trạng thái:** Hoàn thành toàn bộ chức năng quản lý danh mục Admin (Nhóm, Mẫu phân loại, Kích thước, Ảnh gốc & Thumbnail, Import thư mục hàng loạt, Bulk Actions, Shared Catalog API). Đã chạy kiểm thử thực tế trên Supabase local, TypeScript, ESLint và Production Build. Chưa merge `master`, chưa apply production, chưa chuyển sang Phase 04.

---

## 1. Executive Summary

Phase 03 triển khai hoàn chỉnh phân hệ **Admin Catalog** cho module **Purchasing (Gọi hàng)**, xây dựng trực tiếp trên nền tảng Phase 02 (`purchasing_*` tables, private bucket `purchasing-products`, RBAC & App Shell hiện tại):
- **Tổng quan Purchasing (`/apps/purchasing`):** Hiển thị thống kê thực tế từ Supabase (nhóm, mẫu, biến thể kích thước, mẫu thiếu ảnh) và lối tắt phân quyền theo vai trò.
- **Quản lý nhóm & kích thước mặc định (`/apps/purchasing/groups`):** CRUD nhóm, sửa mã có kiểm soát, sắp xếp, ẩn/kích hoạt lại (không hard-delete nhóm có mẫu), cấu hình bộ kích thước mặc định (`size` + `display_size`) riêng theo từng nhóm.
- **Quản lý mẫu phân loại (`/apps/purchasing/catalog`):** Chế độ **Grid view** và **Table view**, tìm kiếm không dấu, lọc theo nhóm/size/trạng thái, phân trang, lightbox xem ảnh lớn, upload/thay thế ảnh an toàn (giữ nguyên ảnh gốc + tự sinh thumbnail WebP bằng `sharp`), quản lý kích thước riêng từng mẫu và **7 thao tác hàng loạt (Bulk Actions)**.
- **Import thư mục hàng loạt (`/apps/purchasing/import`):** Wizard 7 bước hỗ trợ chọn 1 thư mục nhóm, thư mục cha nhiều nhóm (`webkitdirectory`), kéo thả thư mục/file, hoặc chọn nhiều file gán nhóm thủ công; giữ nguyên dấu tiếng Việt & số 0 đầu (`02`, `08`); bỏ qua file hệ thống; preview phát hiện trùng & cảnh báo tên tương tự; upload tuần tự concurrency = 3 có tiến độ & retry idempotent.
- **Shared Catalog API (`/api/purchasing/*`):** Sẵn sàng phục vụ trực tiếp cho Phase 04 (Calling Engine) và Phase 06 (PWA Mobile).

---

## 2. Kết quả kiểm tra Phase 02 (P3.01)

- **Git & Branch:** Đang ở nhánh `feature/purchasing-pwa`, giữ nguyên các thay đổi chưa commit của người dùng (`.env.local` không bị ghi đè).
- **Local Supabase & Migrations:** Đã chạy `supabase migration up` trên local instance (`127.0.0.1:55321`):
  - `00082_purchasing_foundation.sql` và `00083_purchasing_seed_groups.sql` apply thành công.
  - `purchasing-foundation.integration.test.ts` (4/4) và `auth.integration.test.ts` (11/11) **PASS** trên local DB thật.
- **Tinh chỉnh quan trọng phát hiện khi kiểm tra P3.01 / P3.07:**
  - Trong Phase 02, `normalizePatternName()` bỏ dấu tiếng Việt. Nếu lưu chuỗi bỏ dấu vào `purchasing_products.normalized_name` (cột có `UNIQUE (group_id, normalized_name)`), hai mẫu khác dấu như `"bếp"` và `"bep"` sẽ bị coi là trùng.
  - **Đã khắc phục sạch trong ứng dụng (không cần sửa schema/migration Phase 02):** Thêm `canonicalProductNameKey()` (`NFC + lowercase + gom khoảng trắng`, **giữ nguyên dấu tiếng Việt và số 0 đầu** `"02"` ≠ `"2"`) để lưu vào `normalized_name`; còn `normalizePatternName()` (bỏ dấu) chỉ dùng để tìm kiếm và cảnh báo `"Tên gần giống"` mà **không tự động gộp**.

---

## 3. Danh sách tính năng đã triển khai

1. Trang tổng quan Purchasing (`/apps/purchasing`) với dữ liệu thực từ Supabase.
2. Quản lý nhóm sản phẩm (`/apps/purchasing/groups`): tìm kiếm, lọc ẩn/hiện, tạo/sửa nhóm, khóa sửa mã có cảnh báo, ẩn/kích hoạt lại.
3. Quản lý kích thước mặc định theo nhóm (`PUT /api/purchasing/groups/[groupId]/sizes`): `size` chuẩn hóa + `display_size` hiển thị, thứ tự, ẩn/hiện; không tự động ghi đè mẫu cũ.
4. Quản lý mẫu phân loại (`/apps/purchasing/catalog`): Grid view & Table view, tìm kiếm không dấu, lọc nhóm/size/trạng thái, sắp xếp, phân trang, lightbox xem ảnh lớn.
5. Quản lý kích thước riêng từng mẫu: tự nạp đề xuất từ size mặc định nhóm khi tạo mới; thêm/sửa/ẩn/xóa size riêng; chống trùng size trên cùng mẫu.
6. Upload & thay thế ảnh sản phẩm bằng `sharp` (`processProductImage`): kiểm tra MIME/bytes thực tế, giữ nguyên ảnh gốc, sinh thumbnail WebP `400×400` (`fit: "inside"`, không crop/biến dạng), thay thế an toàn (upload mới → cập nhật DB → xóa ảnh cũ; dọn orphan nếu DB lỗi).
7. Authorized Asset Proxy (`/api/purchasing/assets/[productId]?type=thumb|original&v=...`): giữ bucket `purchasing-products` ở chế độ **private**, không lộ `service_role`, có cache-busting theo `updated_at`.
8. Import hàng loạt từ thư mục (`/apps/purchasing/import`): hỗ trợ 1 thư mục nhóm, thư mục cha nhiều nhóm, kéo thả thư mục/file, chọn nhiều file thủ công; Wizard đầy đủ bước quét → thiết lập size → preview → xác nhận → tiến độ → kết quả & retry.
9. Bulk Actions trên Catalog: Ẩn, Kích hoạt, Thêm size, Ẩn size, Áp dụng size mặc định nhóm, Thay thế size (có xác nhận), Chuyển nhóm (có kiểm tra xung đột tên).
10. Shared Catalog API dùng chung cho Admin Web, Staff, Phase 04 và Phase 06.

*(Ghi chú về ZIP import: Trong Phase 03 ưu tiên Folder Upload trực tiếp từ Windows qua `webkitdirectory` và Drag & Drop thư mục, giúp không phải nén ZIP và không đụng giới hạn request body 4.5 MB của Vercel; chưa cài thêm thư viện giải nén ZIP ở Phase 03 để giữ bundle nhẹ.)*

---

## 4. Cấu trúc danh mục thực tế

```text
purchasing_groups (22 nhóm seed sẵn + Admin thêm không giới hạn)
  ├── purchasing_group_sizes  (size mặc định theo nhóm: size, display_size, sort_order, is_active)
  └── purchasing_products     (mẫu phân loại: name, normalized_name, image_path, thumbnail_path)
        └── purchasing_variants (size riêng của mẫu: size, display_size, sort_order, is_active)
```

---

## 5. Các Route và API

### Pages (UI)
- `/apps/purchasing` — Tổng quan (`purchasing:view`)
- `/apps/purchasing/groups` — Quản lý nhóm & kích thước mặc định (`purchasing:manage`)
- `/apps/purchasing/catalog` — Quản lý mẫu phân loại, ảnh & bulk actions (`purchasing:manage`)
- `/apps/purchasing/import` — Import thư mục ảnh hàng loạt (`purchasing:import`)
- `/apps/purchasing/call` & `/apps/purchasing/mobile` — Khung giữ nguyên từ Phase 02 (`purchasing:call`, triển khai ở Phase 04–06)

### Shared APIs (`/api/purchasing/*`)
| Endpoint | Method | Quyền | Ghi chú |
| --- | --- | --- | --- |
| `/api/purchasing/status` | `GET` | `purchasing:view` | Trạng thái module |
| `/api/purchasing/groups` | `GET`, `POST` | `view` / `manage` | Staff tự động chỉ nhận nhóm `is_active = true` |
| `/api/purchasing/groups/[groupId]` | `PATCH` | `purchasing:manage` | Sửa tên, mã (có kiểm soát), thứ tự, trạng thái |
| `/api/purchasing/groups/[groupId]/sizes` | `PUT` | `purchasing:manage` | Lưu bộ size mặc định nhóm |
| `/api/purchasing/products` | `GET`, `POST` | `view` / `manage` | Lọc `groupId, size, q, status, sortBy, page, pageSize`; `POST` nhận `multipart/form-data` hoặc JSON |
| `/api/purchasing/products/[productId]` | `GET`, `PATCH` | `view` / `manage` | Chi tiết mẫu / cập nhật mẫu & thay ảnh |
| `/api/purchasing/products/bulk` | `POST` | `purchasing:manage` | 7 thao tác hàng loạt có kiểm tra xung đột |
| `/api/purchasing/assets/[productId]` | `GET` | `purchasing:view` | Proxy ảnh từ private bucket (`?type=thumb|original`) |
| `/api/purchasing/import/preview` | `POST` | `purchasing:import` | Quét trùng & cảnh báo tên tương tự (chỉ gửi metadata JSON) |
| `/api/purchasing/import/execute` | `POST` | `purchasing:import` | Upload & ghi DB idempotent từng file ảnh |

---

## 6. Quy trình quản lý nhóm

1. Admin mở `/apps/purchasing/groups`.
2. Tìm kiếm theo mã/tên, lọc hiện/ẩn nhóm đã deactivate.
3. Tạo nhóm mới (mã tự chuẩn hóa IN HOA, tên hiển thị tự do, thứ tự, size mặc định ban đầu).
4. Sửa nhóm: mặc định khóa ô mã nhóm để tránh đổi nhầm; Admin phải tick *"Mở khóa sửa mã"* mới sửa được.
5. Ẩn/kích hoạt lại nhóm (không xóa cứng để bảo toàn lịch sử & liên kết sản phẩm).
6. Bấm **Size** trên từng nhóm để cấu hình `size`, `display_size`, `sort_order`, `is_active`.

---

## 7. Quy trình quản lý mẫu

1. Admin mở `/apps/purchasing/catalog`, chuyển đổi linh hoạt giữa **Grid view** và **Table view**.
2. Tìm kiếm theo tên mẫu (có hoặc không dấu) hoặc mã nhóm; lọc theo nhóm, kích thước, trạng thái; phân trang 24 mẫu/trang.
3. Thêm mẫu: chọn nhóm (tự nạp gợi ý kích thước mặc định nhóm), nhập tên phân loại giữ nguyên tiếng Việt & số 0 đầu, chọn ảnh, điều chỉnh size riêng nếu cần.
4. Sửa mẫu: đổi tên, chuyển nhóm (kiểm tra trùng tên ở nhóm đích), thay thế ảnh, quản lý từng biến thể kích thước.
5. Xem ảnh gốc kích thước lớn qua lightbox modal.

---

## 8. Quy trình quản lý kích thước

- **Chuẩn hóa (`normalizeSize`):** `40x60`, `40X60`, `40 × 60`, `40cmx60cm` → `40x60`; `1m2x1m6` → `120x160`; nhãn đặc biệt không phải `WxH` giữ nguyên sau khi trim.
- **Tách `size` và `display_size`:** Không hardcode bảng quy đổi Bali To (`M2`, `M4`...) cho toàn hệ thống; mỗi nhóm/mẫu tự cấu hình `display_size` khi cần.
- **Không ghi đè ngoài ý muốn:** Thay đổi size mặc định của nhóm chỉ áp dụng đề xuất cho mẫu tạo/import mới; sản phẩm cũ chỉ thay đổi khi Admin chủ động chọn **Áp dụng size nhóm** hoặc **Thay thế size** qua Bulk Actions (có hộp thoại xác nhận).

---

## 9. Storage và Thumbnail

- **Bucket:** `purchasing-products` (`public = false`, giới hạn `5 MiB/file`, MIME cho phép `image/jpeg`, `image/png`, `image/webp`).
- **Đường dẫn ổn định theo UUID:**
  - Ảnh gốc: `originals/{group_id}/{product_id}.{ext}`
  - Thumbnail: `thumbnails/{group_id}/{product_id}.webp`
- **Xử lý ảnh bằng `sharp` (`src/lib/purchasing/catalog/image-processor.ts`):**
  - Kiểm tra nội dung binary thực tế qua `sharp(buf).metadata()` (chống giả mạo MIME).
  - Giữ nguyên ảnh gốc (chỉ `.rotate()` khi có EXIF orientation > 1), **không crop, không biến dạng, không ghi text lên ảnh gốc**.
  - Sinh thumbnail WebP `max 400×400`, `fit: "inside"`, `withoutEnlargement: true`, `quality: 80`.
- **Thay thế ảnh an toàn:** Upload ảnh mới + thumbnail mới trước → cập nhật DB → xóa file cũ (nếu đổi extension). Nếu ghi DB lỗi → tự động dọn file mới vừa upload để không tạo orphan.
- **Cache control:** URL proxy gắn `?v={updated_at}` nên trình duyệt lập tức hiển thị ảnh mới khi vừa thay thế.

---

## 10. Import Architecture

- **Client-side scan (`import-parser.ts`):** Đọc metadata và `webkitRelativePath` (hoặc `webkitGetAsEntry()` khi kéo thả), tạo `URL.createObjectURL` cho preview và tự `revokeObjectURL` khi đổi nguồn/unmount (không giữ base64 trong RAM).
- **Preview qua JSON (`POST /api/purchasing/import/preview`):** Không gửi binary ảnh; server đối chiếu toàn bộ nhóm và mẫu hiện có trong 1 lần.
- **Execute theo hàng đợi có kiểm soát (`POST /api/purchasing/import/execute`):** Upload từng file với `UPLOAD_CONCURRENCY = 3`, cập nhật progress bar theo thời gian thực, cảnh báo `beforeunload` nếu đang chạy, và giữ nút **Thử lại các file lỗi**.

---

## 11. Quy tắc nhận diện thư mục và tên file

- `products/CCSILI/ball 02.jpg` → `groupCode = "CCSILI"`, `productName = "ball 02"`.
- `CCSILI/chó tai dài.png` → `groupCode = "CCSILI"`, `productName = "chó tai dài"`.
- `BACAU/08.jpg` → `groupCode = "BACAU"`, `productName = "08"` (giữ nguyên số `0` ở đầu).
- File rời chọn thủ công → gán `fallbackGroupCode` Admin chọn.
- Tự động bỏ qua: `Thumbs.db`, `desktop.ini`, `.DS_Store`, `__MACOSX/**`, file ẩn bắt đầu bằng `.` hoặc `._`, và file không thuộc `.jpg/.jpeg/.png/.webp`.

---

## 12. Cơ chế xử lý sản phẩm trùng

1. **Khớp chính xác (`group_id + canonicalProductNameKey`):** Không phân biệt hoa/thường và khoảng trắng thừa, nhưng **giữ nguyên dấu tiếng Việt và số 0 đầu**.
2. **Cảnh báo tên gần giống (`similarProductNames`):** So khớp theo `normalizePatternName` (bỏ dấu) để hiển thị cảnh báo màu vàng cho Admin kiểm tra, **không tự động gộp**.
3. **Chính sách khi trùng:** Mặc định `skip` (Bỏ qua); Admin có thể chọn toàn cục hoặc từng dòng `update_image` (chỉ cập nhật ảnh) hoặc `update_all` (cập nhật ảnh & kích thước).
4. **Idempotency & Race condition:** Constraint `UNIQUE (group_id, normalized_name)` kết hợp xử lý lỗi `23505` trong `executeImportItem()` đảm bảo import lại hoặc retry không bao giờ tạo bản ghi trùng.

---

## 13. Giới hạn batch và dung lượng

| Tham số | Giá trị | Lý do |
| --- | --- | --- |
| Dung lượng tối đa / ảnh | `5 MiB` (`5,242,880 bytes`) | Khớp giới hạn bucket Storage & dưới trần payload serverless |
| Kích thước ảnh hợp lệ | `10×10` đến `10,000×10,000 px` | Chống file rỗng / ảnh lỗi / decompression bomb |
| Thumbnail | `max 400×400 px`, WebP quality 80 | Nhẹ (~15–25 KB), giữ đúng tỷ lệ gốc |
| Preview tối đa / lần | `2,000` file | Tránh payload JSON quá lớn |
| Upload concurrency | `3` request song song (1 file/request) | Ổn định trên Vercel Serverless, không khóa UI, retry chính xác từng file |
| Bulk action tối đa / lần | `200` sản phẩm | Tránh timeout request |

---

## 14. Ma trận phân quyền

| Hành động / Endpoint | `admin` | `staff` | `viewer` | Anonymous / Inactive |
| --- | :---: | :---: | :---: | :---: |
| Xem `/apps/purchasing`, đọc `GET /api/purchasing/groups`, `products`, `assets` | ✅ (cả active & ẩn) | ✅ (**chỉ active**) | ❌ (`403` / `/forbidden`) | ❌ (`401` / `/login`) |
| Mở `/apps/purchasing/groups`, `/catalog`, CRUD nhóm/mẫu/size/bulk | ✅ | ❌ (`403` / `/forbidden`) | ❌ | ❌ |
| Mở `/apps/purchasing/import`, gọi `import/preview`, `import/execute` | ✅ | ❌ (`403` / `/forbidden`) | ❌ | ❌ |

---

## 15. Danh sách file đã thay đổi / thêm mới

### Chỉnh sửa (Modified)
- `next.config.ts` — thêm `serverExternalPackages: ["sharp"]`
- `package.json` — khai báo direct dependency `"sharp": "^0.35.4"`, thêm `catalog.test.ts` & `catalog.integration.test.ts` vào script `test`
- `src/lib/purchasing/catalog/normalizers.ts` — thêm `canonicalProductNameKey()` và `parseSizesInput()`
- `src/app/(authenticated)/(purchasing)/apps/purchasing/page.tsx` — trang tổng quan với dữ liệu thực từ Supabase
- `src/app/(authenticated)/(purchasing)/apps/purchasing/groups/page.tsx` — trang quản lý nhóm & size mặc định
- `src/app/(authenticated)/(purchasing)/apps/purchasing/catalog/page.tsx` — trang danh mục mẫu phân loại
- `src/app/(authenticated)/(purchasing)/apps/purchasing/import/page.tsx` — trang Import thư mục hàng loạt

### Tạo mới (Added)
- `src/lib/purchasing/catalog/import-parser.ts`
- `src/lib/purchasing/catalog/image-processor.ts`
- `src/lib/purchasing/catalog/queries.ts`
- `src/lib/purchasing/catalog/mutations.ts`
- `src/lib/purchasing/catalog/catalog.test.ts`
- `src/lib/purchasing/catalog/catalog.integration.test.ts`
- `src/app/api/purchasing/groups/route.ts`
- `src/app/api/purchasing/groups/[groupId]/route.ts`
- `src/app/api/purchasing/groups/[groupId]/sizes/route.ts`
- `src/app/api/purchasing/products/route.ts`
- `src/app/api/purchasing/products/[productId]/route.ts`
- `src/app/api/purchasing/products/bulk/route.ts`
- `src/app/api/purchasing/assets/[productId]/route.ts`
- `src/app/api/purchasing/import/preview/route.ts`
- `src/app/api/purchasing/import/execute/route.ts`
- `src/components/purchasing/admin/groups-manager.tsx`
- `src/components/purchasing/admin/catalog-manager.tsx`
- `src/components/purchasing/admin/import-wizard.tsx`
- `docs/purchasing/PHASE_03_REPORT.md`

---

## 16. Migrations bổ sung

**Không có migration mới trong Phase 03.** Toàn bộ chức năng sử dụng đúng 2 migration `00082_purchasing_foundation.sql` và `00083_purchasing_seed_groups.sql` đã chốt ở Phase 02.

---

## 17. Kết quả từng test đã chạy

| Hạng mục | Lệnh thực tế | Kết quả |
| --- | --- | --- |
| **Local Supabase Migrations (`00082`, `00083`)** | `supabase migration up` (local) | **PASS** — Applied cleanly |
| **Purchasing + Catalog + Auth + App Shell Unit & Integration Tests** | `node --env-file=.env.local --test --test-concurrency=1 src/lib/purchasing/purchasing-foundation.test.ts src/lib/purchasing/catalog/catalog.test.ts src/lib/auth/permissions.test.ts src/lib/auth/role.test.ts src/lib/apps/apps.test.ts src/lib/purchasing/purchasing-foundation.integration.test.ts src/lib/purchasing/catalog/catalog.integration.test.ts src/lib/auth/auth.integration.test.ts` | **PASS** — **54/54 tests passed (0 fail)** |
| **TypeScript Type Check** | `npx tsc --noEmit` | **PASS** — Exit code `0`, 0 errors |
| **ESLint** | `npm run lint` | **PASS** — Exit code `0`, 0 errors (1 pre-existing warning ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`) |
| **Production Build** | `npm run build` | **PASS** — Exit code `0`, toàn bộ 10 API `/api/purchasing/*` và 6 pages `/apps/purchasing/*` compile thành công |
| **Playwright UI E2E / Screenshots** | Chưa chạy riêng trong phiên này | **CHƯA CHẠY** — Có thể kiểm thử thủ công ngay trên dev server theo mục 19 |

---

## 18. Screenshot giao diện

Chưa chụp screenshot tự động trong phiên này (không báo đã chạy E2E UI). Người dùng có thể kiểm tra trực quan ngay trên local dev server với `PURCHASING_ENABLED=true`.

---

## 19. Hướng dẫn kiểm thử thủ công

1. Đảm bảo `.env.local` có `PURCHASING_ENABLED=true` và Supabase local đang chạy (`supabase status`).
2. Chạy `npm run dev`, đăng nhập bằng tài khoản **Admin**, vào `/apps` → chọn **Gọi hàng**.
3. **Test Nhóm (`/apps/purchasing/groups`):** Kiểm tra đủ 22 nhóm seed sẵn → bấm **Size** trên nhóm `CCSILI` thêm `40x60`, `50x70`, `60x90` → thử tạo nhóm mới, ẩn/hiện nhóm.
4. **Test Import thư mục (`/apps/purchasing/import`):** Chọn thư mục chứa ảnh mẫu theo nhóm (vd `CCSILI/` có file tiếng Việt và `02.jpg`, `08.jpg`) → kiểm tra bảng Preview (đủ thumbnail, giữ dấu, giữ `02`/`08`, bỏ qua `Thumbs.db`) → bấm **Xác nhận Import** → import lại chính thư mục đó lần 2 và xác nhận trạng thái báo **Trùng** & mặc định **Bỏ qua** (không sinh bản ghi trùng).
5. **Test Catalog (`/apps/purchasing/catalog`):** Chuyển qua lại Grid view / Table view, bấm kính lúp xem ảnh gốc, sửa mẫu & thay ảnh mới (kiểm tra ảnh cập nhật ngay không bị cache cũ), chọn nhiều mẫu thử Bulk Actions (Ẩn, Kích hoạt, Thêm size, Chuyển nhóm).
6. **Test RBAC:** Đăng nhập bằng tài khoản **Staff** → vào `/apps/purchasing` và gọi `GET /api/purchasing/products` (chỉ thấy sản phẩm active); truy cập `/apps/purchasing/groups`, `/catalog`, `/import` phải redirect `/forbidden`; gọi `POST /api/purchasing/groups` phải trả `403`.

---

## 20. Các lỗi và hạn chế còn tồn tại

1. **Import từ file ZIP:** Chưa triển khai trong Phase 03 vì Folder Upload (`webkitdirectory` + Drag & Drop thư mục) đáp ứng trực tiếp quy trình thư mục ảnh trên Windows mà không cần nén ZIP hay thêm dependency giải nén. Có thể bổ sung sau nếu chủ dự án cần.
2. **UI E2E Playwright:** Chưa viết script Playwright riêng cho Phase 03 (sẽ bổ sung toàn diện ở Phase 07 QA & Production).

---

## 21. Acceptance Checklist Phase 03

- [x] Admin quản lý đầy đủ nhóm, mã nhóm có kiểm soát, thứ tự, ẩn/hiện, kích thước mặc định nhóm.
- [x] Admin quản lý đầy đủ mẫu phân loại (Grid view + Table view, tìm kiếm, lọc nhóm/size/trạng thái, phân trang, lightbox ảnh lớn).
- [x] Admin upload & thay thế ảnh sản phẩm (giữ nguyên ảnh gốc, tự sinh thumbnail WebP bằng `sharp`, không crop/biến dạng, có dọn file orphan).
- [x] Admin import hàng loạt từ thư mục (1 nhóm, nhiều nhóm, kéo thả, chọn nhiều file), giữ dấu tiếng Việt & số 0 đầu (`02`, `08`), bỏ qua file hệ thống.
- [x] Import lại không tạo dữ liệu trùng; có cảnh báo tên tương tự mà không tự gộp; có retry cho file lỗi.
- [x] Bulk Actions đầy đủ (ẩn, kích hoạt, thêm/ẩn/áp dụng/thay thế size, chuyển nhóm có kiểm tra trùng).
- [x] Staff chỉ đọc được danh mục đang hoạt động và bị chặn 403 trên mọi thao tác quản lý/import.
- [x] 54/54 unit + integration tests (trên Supabase local), `tsc --noEmit`, `npm run lint`, `npm run build` đều PASS.
- [x] Không merge `master`, không apply production, không deploy, không sửa `tham-goi-hang`, chưa triển khai Phase 04.

---

## 22. Contract danh mục dành cho Phase 04 (Calling Engine) & Phase 06 (PWA Mobile)

Phase 04 và Phase 06 sử dụng trực tiếp các API & hàm query dùng chung sau (không cần viết lại):
- **Lấy danh sách nhóm đang hoạt động:** `GET /api/purchasing/groups` (hoặc server-side `listPurchasingGroups({ includeInactive: false })`) → trả về `PurchasingGroupWithDetails[]` kèm `defaultSizes`.
- **Lấy danh mục mẫu đang hoạt động kèm variants hợp lệ:** `GET /api/purchasing/products?groupId=...&q=...&size=...&page=...&pageSize=...` (hoặc `listPurchasingProducts({ allowInactive: false })`) → trả về `PaginatedProductsResult` với mỗi item là `PurchasingProductView`:
  - Định danh ổn định: `id` (`productId`), `groupId`, `groupCode`, `variants[].id` (`variantId`), `variants[].size`, `variants[].displaySize`.
  - Ảnh sẵn dùng có xác thực: `thumbnailUrl` (`/api/purchasing/assets/{id}?type=thumb&v=...`) và `originalUrl` (`/api/purchasing/assets/{id}?type=original&v=...`).
- **Tải ảnh gốc phía server cho Phase 05 Image Renderer:** `downloadPurchasingOriginalImage(product.imagePath)` trong `src/lib/purchasing/catalog/storage.ts`.
