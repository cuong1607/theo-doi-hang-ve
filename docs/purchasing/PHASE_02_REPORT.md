# PHASE 02 — REPORT: PURCHASING DATABASE & FOUNDATION

> **Ngày hoàn thành:** 2026-12-03  
> **Branch phát triển:** `feature/purchasing-pwa` (tạo từ `master`)  
> **Trạng thái:** Hoàn thành code nền tảng, migration, RBAC, App Shell, shared contracts & unit/build tests; chưa apply migration lên production, chưa merge `master`, chưa triển khai Phase 03.

---

## 1. Schema Database đã triển khai

Toàn bộ bảng mới dùng tiền tố `purchasing_`, độc lập hoàn toàn với bảng `products` và các bảng kế toán/Shopee/Zalo hiện có. Tuân thủ quy ước migration của dự án (`uuid PK DEFAULT gen_random_uuid()`, `timestamptz`, trigger `public.handle_updated_at()`, `is_active boolean NOT NULL DEFAULT true`, `created_by/updated_by REFERENCES public.profiles(id) ON DELETE SET NULL`, `text + CHECK`).

### 1.1. `public.purchasing_groups`
- `id uuid PK DEFAULT gen_random_uuid()`
- `code text NOT NULL UNIQUE` — `CHECK (code = upper(btrim(code)) AND code ~ '^[A-Z0-9_-]{1,32}$')`
- `name text NOT NULL` — `CHECK (length(btrim(name)) BETWEEN 1 AND 120)`
- `sort_order integer NOT NULL DEFAULT 0`
- `is_active boolean NOT NULL DEFAULT true`
- `created_by`, `updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL`
- `created_at`, `updated_at timestamptz NOT NULL DEFAULT now()`
- Index: `idx_purchasing_groups_active_sort (is_active, sort_order, code)`

### 1.2. `public.purchasing_group_sizes`
- `id uuid PK DEFAULT gen_random_uuid()`
- `group_id uuid NOT NULL REFERENCES public.purchasing_groups(id) ON DELETE CASCADE`
- `size text NOT NULL` — `CHECK (length(btrim(size)) BETWEEN 1 AND 40)`
- `display_size text NOT NULL` — `CHECK (length(btrim(display_size)) BETWEEN 1 AND 40)`
- `sort_order integer NOT NULL DEFAULT 0`
- `is_active boolean NOT NULL DEFAULT true`
- `created_at`, `updated_at timestamptz NOT NULL DEFAULT now()`
- Unique constraint: `purchasing_group_sizes_group_size_unique UNIQUE (group_id, size)`
- Index: `idx_purchasing_group_sizes_group_active (group_id, is_active, sort_order, size)`

### 1.3. `public.purchasing_products`
- `id uuid PK DEFAULT gen_random_uuid()`
- `group_id uuid NOT NULL REFERENCES public.purchasing_groups(id) ON DELETE RESTRICT`
- `name text NOT NULL` — `CHECK (length(btrim(name)) BETWEEN 1 AND 160)`
- `normalized_name text NOT NULL` — `CHECK (length(btrim(normalized_name)) BETWEEN 1 AND 160)`
- `image_path text` — `CHECK (image_path IS NULL OR image_path ~ '^originals/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$')`
- `thumbnail_path text` — `CHECK (thumbnail_path IS NULL OR thumbnail_path ~ '^thumbnails/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$')`
- `sort_order integer NOT NULL DEFAULT 0`
- `is_active boolean NOT NULL DEFAULT true`
- `created_by`, `updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL`
- `created_at`, `updated_at timestamptz NOT NULL DEFAULT now()`
- Unique constraint: `purchasing_products_group_normalized_unique UNIQUE (group_id, normalized_name)`
- Indexes: `idx_purchasing_products_group_active`, `idx_purchasing_products_normalized_name (normalized_name text_pattern_ops)`

### 1.4. `public.purchasing_variants`
- `id uuid PK DEFAULT gen_random_uuid()`
- `product_id uuid NOT NULL REFERENCES public.purchasing_products(id) ON DELETE CASCADE`
- `size text NOT NULL` — `CHECK (length(btrim(size)) BETWEEN 1 AND 40)`
- `display_size text NOT NULL` — `CHECK (length(btrim(display_size)) BETWEEN 1 AND 40)`
- `sort_order integer NOT NULL DEFAULT 0`
- `is_active boolean NOT NULL DEFAULT true`
- `created_at`, `updated_at timestamptz NOT NULL DEFAULT now()`
- Unique constraint: `purchasing_variants_product_size_unique UNIQUE (product_id, size)`
- Index: `idx_purchasing_variants_product_active (product_id, is_active, sort_order, size)`

### 1.5. RLS & Grants trên 4 bảng
- Bật `ENABLE ROW LEVEL SECURITY` trên cả 4 bảng.
- `REVOKE ALL` khỏi `PUBLIC, anon, authenticated`.
- `GRANT SELECT TO authenticated` với policy `purchasing_operators_select`: `USING (public.has_any_role(ARRAY['admin', 'staff']))`.
- `GRANT SELECT, INSERT, UPDATE, DELETE TO service_role` (mọi mutation thực hiện server-side sau khi authorize qua `src/lib/auth/session.ts`).
- `anon` và `viewer` bị chặn hoàn toàn ngay ở tầng Database.

---

## 2. Danh sách Migration

| File | Mục đích | Idempotency |
| --- | --- | --- |
| `supabase/migrations/00082_purchasing_foundation.sql` | Tạo 4 bảng `purchasing_*`, triggers, indexes, RLS/grants, bucket `purchasing-products` và 4 Storage policies; `NOTIFY pgrst, 'reload schema'`. | Bucket & policies idempotent; bảng mới chạy 1 lần trong chuỗi migration. |
| `supabase/migrations/00083_purchasing_seed_groups.sql` | Seed 22 nhóm sản phẩm ban đầu (`ARAP`..`XANH`), không tạo sản phẩm hoặc kích thước giả. | `ON CONFLICT (code) DO NOTHING` — chạy lại an toàn 100%. |
| `docs/purchasing/phase-02-rollback.sql` | Script rollback thủ công (không thuộc thư mục `supabase/migrations/`). | Dùng `DROP ... IF EXISTS`. |

---

## 3. Storage Bucket và Policies

- **Bucket:** `purchasing-products` (`public = false`, `file_size_limit = 5242880` = 5 MiB, `allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp']`).
- **Quy ước đường dẫn:**
  - Ảnh gốc: `originals/{group_id}/{product_id}.jpg` (hỗ trợ `.jpg`, `.jpeg`, `.png`, `.webp`).
  - Ảnh thumbnail: `thumbnails/{group_id}/{product_id}.webp` (hỗ trợ `.webp`, `.jpg`, `.jpeg`, `.png`).
- **Policies trên `storage.objects` (giới hạn `bucket_id = 'purchasing-products'`):**
  - `purchasing_products_storage_select`: `authenticated` có role `admin` hoặc `staff` đang active.
  - `purchasing_products_storage_insert`: chỉ `admin` đang active và `name` khớp regex `originals/...` hoặc `thumbnails/...`.
  - `purchasing_products_storage_update`: chỉ `admin` đang active và `name` khớp regex chuẩn.
  - `purchasing_products_storage_delete`: chỉ `admin` đang active.
  - `anon` và `viewer` không có bất kỳ quyền nào.
- **Server-side helper cho renderer (`src/lib/purchasing/catalog/storage.ts`, `import "server-only"`):**
  - `downloadPurchasingOriginalImage(imagePath)` tải `Buffer` ảnh gốc từ bucket bằng `createAdminClient()` (không bao giờ lộ service role key ra client).
  - `createPurchasingSignedUrl`, `uploadPurchasingAsset`, `removePurchasingAssets`.

---

## 4. Ma trận phân quyền

Cập nhật tại `src/lib/auth/permissions.ts` và helper tại `src/lib/auth/role.ts` (tái sử dụng hoàn toàn `src/lib/auth/session.ts` và `src/proxy.ts`):

| Permission | `admin` | `staff` | `viewer` | Chưa đăng nhập |
| --- | :---: | :---: | :---: | :---: |
| `app:purchasing` | ✅ | ✅ | ❌ (ẩn trên App Hub) | ❌ (redirect `/login`) |
| `purchasing:view` | ✅ | ✅ | ❌ (`/forbidden` / `403`) | ❌ (`/login` / `401`) |
| `purchasing:call` | ✅ | ✅ | ❌ (`/forbidden` / `403`) | ❌ (`/login` / `401`) |
| `purchasing:manage` | ✅ | ❌ (`/forbidden` / `403`) | ❌ (`/forbidden` / `403`) | ❌ (`/login` / `401`) |
| `purchasing:import` | ✅ | ❌ (`/forbidden` / `403`) | ❌ (`/forbidden` / `403`) | ❌ (`/login` / `401`) |

- **Feature Flag:** `PURCHASING_ENABLED` (mặc định `false`). Khi tắt:
  - Card `Gọi hàng` ẩn khỏi App Hub (`/apps`) và App Switcher (qua `appDataGates()` trong `src/components/app-shell/app-shell.tsx`).
  - Mọi page Purchasing trả `404` (`notFound()`).
  - Mọi API Purchasing trả `404 { success: false, errorCode: "not_enabled" }`.

---

## 5. Danh sách Route đã tạo khung

Tất cả đặt trong route group `src/app/(authenticated)/(purchasing)/apps/purchasing/` và được khai báo trong `APP_NAV.purchasing` (`src/lib/apps/nav.ts`):

| Route | Guard server-side | Vai trò truy cập (khi `PURCHASING_ENABLED=true`) |
| --- | --- | --- |
| `/apps/purchasing` | `requirePurchasingPage("purchasing:view")` | `admin`, `staff` |
| `/apps/purchasing/call` | `requirePurchasingPage("purchasing:call")` | `admin`, `staff` |
| `/apps/purchasing/mobile` | `requirePurchasingPage("purchasing:call")` | `admin`, `staff` |
| `/apps/purchasing/groups` | `requirePurchasingPage("purchasing:manage")` | `admin` |
| `/apps/purchasing/catalog` | `requirePurchasingPage("purchasing:manage")` | `admin` |
| `/apps/purchasing/import` | `requirePurchasingPage("purchasing:import")` | `admin` |
| `GET /api/purchasing/status` | `authorizePurchasingApi("purchasing:view")` | `admin`, `staff` |

---

## 6. Cấu trúc Shared Business Logic

```text
src/lib/purchasing/
├── config.ts                                   # Feature flag PURCHASING_ENABLED, bucket, batch limits, 22 group codes
├── types.ts                                    # ProductGroup, PurchasingProduct, ProductVariant, CallItem, AggregatedCallItem, GeneratedImage + Zod schemas
├── server.ts                                   # requirePurchasingPage, authorizePurchasingApi, authorizePurchasingAction
├── catalog/
│   ├── normalizers.ts                          # normalizeGroupCode, normalizePatternName, normalizeSize, path builders
│   └── storage.ts                              # server-only Storage download/upload/signedUrl helpers
├── cart/
│   └── index.ts                                # addCallItem, updateCallItemQuantity, removeCallItem, mergeCallItems
├── text-generator/
│   └── index.ts                                # formatCallText (CCSILI\n60x90: chó tai dài (2))
├── image-generator/
│   └── index.ts                                # aggregateCallItemsForImages, buildImageSizeSummary (60x90(2), 40x60(3) + 60x90(2)), PurchasingImageRenderer contract
├── share/
│   └── index.ts                                # splitIntoShareBatches, ShareSupportLevel contract
├── purchasing-foundation.test.ts               # Unit tests (pure)
└── purchasing-foundation.integration.test.ts   # DB + RLS + Storage integration tests

src/components/purchasing/
└── foundation-placeholder.tsx                  # Khung UI dùng chung cho 6 route Phase 02

src/app/api/purchasing/
└── status/route.ts                             # Endpoint kiểm tra trạng thái & RBAC foundation
```

---

## 7. Danh sách File đã thay đổi / thêm mới

### Chỉnh sửa (Modified)
- `.env.example` — bổ sung biến môi trường `PURCHASING_ENABLED=false`
- `package.json` — đăng ký `purchasing-foundation.test.ts` và `purchasing-foundation.integration.test.ts` vào script `test`
- `src/lib/auth/permissions.ts` — cập nhật `app:purchasing` (`OPERATORS`) và thêm `purchasing:view/call/manage/import`
- `src/lib/auth/role.ts` — thêm `canViewPurchasing`, `canCallPurchasing`, `canManagePurchasing`, `canImportPurchasing`
- `src/lib/apps/registry.ts` — cấu hình `purchasing` dùng `enabled: true` + gate `PURCHASING_ENABLED` (ẩn mặc định)
- `src/lib/apps/nav.ts` — cập nhật menu điều hướng 6 route thực tế của Purchasing theo quyền
- `src/components/app-shell/app-icons.tsx` — bổ sung icon `smartphone`
- `src/components/app-shell/app-shell.tsx` — truyền `purchasing: isPurchasingEnabled()` vào `appDataGates()`
- `src/app/(authenticated)/(purchasing)/apps/purchasing/page.tsx` — chuyển từ `ComingSoonLanding` sang khung tổng quan có `requirePurchasingPage("purchasing:view")`
- `src/lib/auth/permissions.test.ts` — cập nhật & bổ sung test RBAC Purchasing
- `src/lib/apps/apps.test.ts` — cập nhật & bổ sung test App Registry / Navigation / Gate cho Purchasing

### Tạo mới (Added)
- `supabase/migrations/00082_purchasing_foundation.sql`
- `supabase/migrations/00083_purchasing_seed_groups.sql`
- `docs/purchasing/phase-02-rollback.sql`
- `docs/purchasing/PHASE_02_REPORT.md`
- `src/lib/purchasing/config.ts`
- `src/lib/purchasing/types.ts`
- `src/lib/purchasing/server.ts`
- `src/lib/purchasing/catalog/normalizers.ts`
- `src/lib/purchasing/catalog/storage.ts`
- `src/lib/purchasing/cart/index.ts`
- `src/lib/purchasing/text-generator/index.ts`
- `src/lib/purchasing/image-generator/index.ts`
- `src/lib/purchasing/share/index.ts`
- `src/lib/purchasing/purchasing-foundation.test.ts`
- `src/lib/purchasing/purchasing-foundation.integration.test.ts`
- `src/components/purchasing/foundation-placeholder.tsx`
- `src/app/api/purchasing/status/route.ts`
- `src/app/(authenticated)/(purchasing)/apps/purchasing/{groups,catalog,import,call,mobile}/page.tsx`

---

## 8. Kết quả từng Test thực tế

| Hạng mục kiểm thử | Lệnh đã chạy | Kết quả thực tế |
| --- | --- | --- |
| **Purchasing + Auth + App Shell Unit Tests** | `node --test src/lib/purchasing/purchasing-foundation.test.ts src/lib/auth/permissions.test.ts src/lib/auth/role.test.ts src/lib/apps/apps.test.ts` | **PASS** — 32/32 tests passed (`0 fail`) |
| **Toàn bộ Pure Unit Regression Tests** | `node --env-file=.env.local --test <all non-integration src/lib/**/*.test.ts>` | **PASS** — 721/721 tests passed across 53 suites (`0 fail`) |
| **TypeScript Type Check** | `npx tsc --noEmit` | **PASS** — Exit code `0`, 0 errors |
| **ESLint** | `npm run lint` | **PASS** — Exit code `0`, 0 errors (1 pre-existing warning tại `scripts/zalo-personal/_demo-seed.ts`) |
| **Production Build** | `npm run build` | **PASS** — Exit code `0`, compiled in 34.8s, đủ 6 route `/apps/purchasing/*` và `/api/purchasing/status` |
| **Local Supabase Migration (`00082`, `00083`)** | `supabase status` | **CHƯA CHẠY** — Docker Desktop daemon đang tắt (`//./pipe/dockerDesktopLinuxEngine` không tồn tại) |
| **DB / RLS / Storage Integration Tests** | `purchasing-foundation.integration.test.ts` & `auth.integration.test.ts` | **CHƯA CHẠY** — Phụ thuộc local Supabase (`http://127.0.0.1:55321`) đang tắt cùng Docker Desktop |

> Tuân thủ nguyên tắc trung thực: không báo PASS cho migration execution và DB/Storage integration tests vì Docker Desktop chưa được khởi chạy trên máy phát triển.

---

## 9. Các lỗi và vấn đề còn tồn tại

1. **Local Supabase chưa chạy trong phiên này:** Docker Desktop đang tắt nên chưa thể chạy `supabase db reset` / `supabase migration up` trên local instance (`127.0.0.1:55321`) và chưa chạy trực tiếp `purchasing-foundation.integration.test.ts` + `auth.integration.test.ts`. Cần bật Docker Desktop và chạy lại 2 lệnh ở mục 10 trước khi merge/chuyển Phase 03.
2. **Pre-existing ESLint warning (không do Phase 02):** `scripts/zalo-personal/_demo-seed.ts:38` có 1 warning `_label is defined but never used`.

---

## 10. Hướng dẫn kiểm thử thủ công

### 10.1. Chạy Migration & Integration Tests trên Local Supabase
1. Mở **Docker Desktop** và khởi động Supabase local:
   ```powershell
   supabase start
   supabase migration up
   ```
2. Chạy integration tests cho Purchasing và Auth:
   ```powershell
   node --env-file=.env.local --test src/lib/purchasing/purchasing-foundation.integration.test.ts src/lib/auth/auth.integration.test.ts
   ```

### 10.2. Kiểm thử UI & RBAC trên Dev Server
1. **Kiểm tra trạng thái mặc định (`PURCHASING_ENABLED` chưa bật / `false`):**
   - Chạy `npm run dev`.
   - Đăng nhập bằng `admin` → vào `/apps`: card **Gọi hàng** phải **ẩn**.
   - Truy cập trực tiếp `/apps/purchasing` và `/api/purchasing/status` → phải trả `404`.
2. **Kiểm tra khi bật trong môi trường phát triển (`PURCHASING_ENABLED=true` trong `.env.local`):**
   - Khởi động lại `npm run dev`.
   - **Tài khoản `admin`:** Thấy card **Gọi hàng** ở `/apps`; vào được cả 6 route (`/apps/purchasing`, `/call`, `/mobile`, `/groups`, `/catalog`, `/import`) và `GET /api/purchasing/status` trả `200`.
   - **Tài khoản `staff`:** Thấy card **Gọi hàng** ở `/apps`; sidebar chỉ hiện 3 mục (`/apps/purchasing`, `/call`, `/mobile`); truy cập trực tiếp `/groups`, `/catalog`, `/import` phải redirect `/forbidden`.
   - **Tài khoản `viewer`:** Không thấy card **Gọi hàng** ở `/apps`; truy cập trực tiếp `/apps/purchasing` redirect `/forbidden`; `GET /api/purchasing/status` trả `403`.
   - **Chưa đăng nhập:** Truy cập `/apps/purchasing/mobile` redirect `/login?next=%2Fapps%2Fpurchasing%2Fmobile`; `GET /api/purchasing/status` trả `401`.

---

## 11. Hướng dẫn áp dụng và Rollback Migration

### Áp dụng (Local / Staging — chỉ chạy lên Production sau khi chủ dự án phê duyệt)
```powershell
# Local:
supabase migration up

# Kiểm tra lại tính idempotent của seed 22 nhóm:
psql "$LOCAL_DB_URL" -f supabase/migrations/00083_purchasing_seed_groups.sql
```

### Rollback thủ công
1. Xóa toàn bộ object bên trong bucket `purchasing-products` (nếu có) qua Supabase Dashboard → Storage hoặc Admin SDK.
2. Chạy file `docs/purchasing/phase-02-rollback.sql` trên database cần rollback.
3. Gỡ bỏ hoặc đặt `PURCHASING_ENABLED=false` trên môi trường deploy.

---

## 12. Checklist nghiệm thu Phase 02

- [x] Branch `feature/purchasing-pwa` được tạo từ `master`, không ghi đè thay đổi chưa commit.
- [x] Tạo đủ 4 bảng `purchasing_groups`, `purchasing_group_sizes`, `purchasing_products`, `purchasing_variants` với unique constraints, soft-hide `is_active`, không chạm bảng `products` kế toán.
- [x] Tạo Storage bucket private `purchasing-products` + 4 Storage policies + server-only Storage helper.
- [x] Bổ sung đủ 5 quyền (`app:purchasing`, `purchasing:view`, `purchasing:call`, `purchasing:manage`, `purchasing:import`) trên RBAC hiện tại, không tạo auth mới.
- [x] Tích hợp vào `APP_REGISTRY`, `APP_NAV`, `AppShell` với feature flag `PURCHASING_ENABLED=false` mặc định.
- [x] Tạo đủ 6 route khung + `GET /api/purchasing/status` có guard server-side.
- [x] Hoàn thiện cấu trúc `src/lib/purchasing/` (types, config, server, catalog, cart, text-generator, image-generator, share) đáp ứng ví dụ `CCSILI / 60x90: chó tai dài (2)` và `60x90(2)`.
- [x] Tạo seed idempotent cho đúng 22 nhóm ban đầu, không có sản phẩm/size giả.
- [x] TypeScript (`tsc --noEmit`), ESLint (`npm run lint`), Production Build (`npm run build`), và 721/721 unit tests PASS.
- [ ] Chạy `supabase migration up` + `purchasing-foundation.integration.test.ts` trên local Supabase (đang chờ bật Docker Desktop).
- [x] Không apply production, không merge `master`, không sửa `tham-goi-hang`, chưa triển khai Phase 03.
