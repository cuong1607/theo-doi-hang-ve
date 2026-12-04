# PHASE 01 — AUDIT & ARCHITECTURE: MODULE PURCHASING (GỌI HÀNG)

> **Ngày lập:** 2026-12-03  
> **Phạm vi:** Khảo sát hiện trạng, phân tích khả năng tái sử dụng và thiết kế kiến trúc tích hợp module **Purchasing (Gọi hàng)** vào hệ thống `theo-doi-hang-ve`.  
> **Trạng thái:** Hoàn thành tài liệu thiết kế Phase 01 — chờ chủ dự án review trước khi triển khai Phase 02.  
> **Quy ước gắn nhãn bằng chứng trong tài liệu:**
> - `[ĐÃ XÁC MINH]`: Đã đọc trực tiếp từ source code, migration, file cấu hình hoặc tài liệu kỹ thuật trong repo.
> - `[ĐỀ XUẤT]`: Thiết kế kiến trúc, schema, API hoặc quy ước đề xuất cho Phase 02–07.
> - `[CHƯA THỂ XÁC MINH]`: Phụ thuộc môi trường production, gói dịch vụ (Vercel/Supabase) hoặc thiết bị thật chưa kiểm chứng ở Phase 01.

---

## 1. Executive Summary

### 1.1. Mục tiêu tích hợp
Tích hợp đầy đủ nghiệp vụ **Gọi hàng (Purchasing)** vào repository chính `theo-doi-hang-ve` dưới ứng dụng `purchasing` đã được đặt chỗ sẵn trong App Hub (`/apps`), phục vụ hai giao diện dùng chung 100% API, database và business logic:
1. **Admin Web**: Quản lý 22+ nhóm sản phẩm, mẫu phân loại, kích thước mặc định/tùy chỉnh, upload ảnh đơn lẻ và import hàng loạt theo thư mục, tạo đơn gọi hàng (text + ảnh + tải lẻ/ZIP).
2. **PWA Mobile**: Cài đặt trực tiếp lên màn hình chính điện thoại (Android/iOS), dùng chung tài khoản đăng nhập hiện tại (`admin` và `staff`), duyệt/tìm danh mục, chọn size & số lượng, sinh text + ảnh gọi hàng và **ưu tiên chia sẻ file JPEG thực tế trực tiếp sang Zalo** qua Web Share API.

### 1.2. Kết quả khảo sát nổi bật `[ĐÃ XÁC MINH]`
- **Nền tảng sẵn sàng tích hợp:** `theo-doi-hang-ve` đang chạy **Next.js 16.3.5**, **React 19.2.8**, **Tailwind CSS 4**, **Supabase (81 migrations)**, có sẵn kiến trúc multi-app (`APP_REGISTRY`, `APP_NAV`, `AppShell`, `PERMISSIONS`), và đã đặt chỗ sẵn `purchasing` (`/apps/purchasing`, accent CSS `[data-app="purchasing"]`).
- **Tách biệt hoàn toàn với kế toán:** Bảng `products` hiện tại gắn chặt với 13 bảng kế toán/giá vốn/Shopee và không có ảnh/nhóm/size. Tạo 4 bảng độc lập `purchasing_*` không xung đột tên với bất kỳ bảng nào trong 81 migrations và không ảnh hưởng dữ liệu kế toán.
- **Tái sử dụng ~85% Image Renderer từ `tham-goi-hang`:** Engine `sharp` + `@resvg/resvg-js` + font `Inter Black` (`fonts/inter-black.ttf`, 327 KB) của repo tham chiếu hoạt động độc lập khỏi system fonts, cho phép giữ nguyên phong cách render chữ trắng viền đen căn giữa (8% chiều rộng ảnh, JPEG quality 90). Điểm cần nâng cấp là thay đọc filesystem bằng tải buffer từ **Supabase Storage**, tra cứu theo `product_id`/`variant_id`, và bỏ hardcode quy tắc rút gọn size (`M2`, `M4`...) ở tầng global.
- **Rủi ro kỹ thuật trọng yếu cần xử lý từ thiết kế:**
  1. **Giới hạn response 4.5 MB của Vercel Serverless:** Repo cũ nhúng `imageBase64` + `zipBase64` trong cùng một JSON response sẽ lỗi với batch lớn → cần giới hạn batch render và tách tải/tạo ZIP.
  2. **User Activation của Web Share API trên iOS Safari:** Không được gọi `await fetch()` trước `navigator.share()` → bắt buộc tách 2 bước (Bước 1: Sinh & chuẩn bị `File[]`; Bước 2: Chạm "Chia sẻ sang Zalo" gọi `navigator.share({ files })` trực tiếp).
  3. **Chưa có Supabase Storage bucket:** Dự án chính chưa sử dụng Supabase Storage ở bất kỳ module nào → Phase 02 sẽ thiết lập bucket đầu tiên (`purchasing-assets`) cùng RLS/policy chuẩn.
  4. **Sai lệch nhẹ danh sách nhóm ảnh trong repo tham chiếu:** Repo `tham-goi-hang` có thư mục `TG` (5 ảnh) và `cuu-to` (453 ảnh), nhưng **không có thư mục `NOEL`** trong `public/assets/bali-to/` (ảnh Noel nằm rải rác trong `BALI/` và `cuu-to/`). Cần chủ dự án xác nhận danh sách nhóm seed ban đầu.

---

## 2. Hiện trạng repository chính (`theo-doi-hang-ve`)

`[ĐÃ XÁC MINH]` Khảo sát trực tiếp tại workspace `c:\Users\admin\WORKSPACE\CODE\theo-doi-hang-ve` (commit mới nhất `400eb39`).

### 2.1. Cấu trúc tổng thể
- **App Router** đặt dưới `src/app/` với nhóm route đã đăng nhập `src/app/(authenticated)/` chia thành 7 route groups độc lập:
  - `(hub)` → `/apps`, `/forbidden`
  - `(accounting)` → `/dashboard`, `/receipts`, `/invoices`, `/outstanding`, `/debts`, `/payments`, `/products`, `/suppliers`, `/inventory/costs`, và các route Shopee legacy (đã ngừng dùng)
  - `(shopee)` → `/apps/shopee`, `/shopee/ads`, `/shopee/product-analytics`, `/apps/shopee/ai`, `/settings/shopee`
  - `(zalo)` → `/apps/zalo/personal/**` (trợ lý Zalo cá nhân, AI, task, reply)
  - `(system)` → `/users`, `/settings/notifications`
  - `(purchasing)` → `/apps/purchasing` (hiện chỉ có `layout.tsx` bọc `<AppShell app="purchasing">` và `page.tsx` render `<ComingSoonLanding app="purchasing" />`)
  - `(creative)`, `(marketing)` → trạng thái "Sắp có"
- **Request guard:** Sử dụng `src/proxy.ts` (quy ước mới của Next.js 16 thay cho `middleware.ts`), chạy trên mọi route trừ static assets.
- **Business logic:** Tập trung trong `src/lib/*`, tách rõ file pure (không import `@/` hay I/O để test trực tiếp bằng `node --test`) và file server (`import "server-only"`).
- **Supabase:** 81 migrations (`supabase/migrations/00001_initial_schema.sql` đến `00081_zalo_personal_ops.sql`), 3 client chuẩn:
  - `src/lib/supabase/client.ts` (browser client, anon key)
  - `src/lib/supabase/server.ts` (server component / route handler, cookie-based session)
  - `src/lib/supabase/admin.ts` (`server-only`, `SUPABASE_SERVICE_ROLE_KEY`, bypass RLS — chỉ gọi sau khi đã authorize qua `src/lib/auth/session.ts`)

### 2.2. Hiện trạng module `purchasing`
`[ĐÃ XÁC MINH]`
- `src/lib/apps/registry.ts:70-82`:
  - `id: "purchasing"`, `name: "Gọi hàng"`, `subtitle: "Purchasing"`, `icon: "shopping-cart"`, `accent: "purchasing"`, `href: "/apps/purchasing"`, `enabled: false`, `permission: "app:purchasing"`, `whenDenied: "hide"`, `statusSource: null`, `routePrefixes: ["/apps/purchasing"]`.
- `src/lib/apps/nav.ts:101-112`: Đang có 1 item `"Tổng quan"` (`/apps/purchasing`) và 4 item placeholder `soon: true` (`plan`, `demand`, `suppliers`, `suggestions`).
- `src/lib/auth/permissions.ts:86`: `"app:purchasing": ALL` (gồm `admin`, `staff`, `viewer`).
- `src/app/globals.css:302`: Đã định nghĩa accent color `[data-app="purchasing"] { --app-h1: 250; --app-h2: 222; }` (tông tím-xanh).
- `src/lib/apps/apps.test.ts`: Đang có unit test kiểm tra `purchasing` ở trạng thái `"soon"`, mọi live link trong `APP_NAV` phải tồn tại file `page.tsx` tương ứng, và mọi page trong `(purchasing)` phải thuộc `appForPath() === "purchasing"`.

---

## 3. Hiện trạng repository tham chiếu (`tham-goi-hang`)

`[ĐÃ XÁC MINH]` Clone read-only từ `https://github.com/cuong1607/tham-goi-hang` (commit `be61558`, branch `main`). Không chỉnh sửa bất kỳ file nào.

### 3.1. Kiến trúc và chức năng hiện có
- **Tech stack:** Next.js `14.2.5`, React `^18`, TypeScript `^5`, `sharp ^0.35.2`, `@resvg/resvg-js ^2.6.2`, `jszip ^3.10.1`, `xlsx ^0.18.5`, `better-sqlite3 ^12.11.1`, `fuse.js ^7.4.2`. Không có auth, không có Tailwind/shadcn (dùng inline styles).
- **Các module chính:**
  1. **Excel → Text gọi hàng:** `lib/bali.ts`, `lib/cuu.ts`, `app/api/process/route.ts`, `app/page.tsx` — đọc file Excel đơn Shopee, lọc theo Parent SKU (`tham_bali_to` / `tham_cuu_to`), gom và xuất text gọi hàng.
  2. **Sinh ảnh gọi hàng Bali To (có nhóm):** `lib/bali-image/{types,normalizers,parsers,renderer}.ts`, `app/api/bali-to-images/generate/route.ts`, `app/bali-to-image-generator/page.tsx`.
  3. **Sinh ảnh gọi hàng Cừu To (không có nhóm):** `lib/cuu-image/{types,normalizers,parsers,renderer}.ts`, `app/api/cuu-to-images/generate/route.ts`, `app/cuu-to-image-generator/page.tsx`.
  4. **Đối soát đơn (`order-check`, `bali-check`):** Dùng SQLite local `.data/order-check.db` (ngoài phạm vi Purchasing).

### 3.2. Tài nguyên ảnh và font trong `tham-goi-hang`
`[ĐÃ XÁC MINH]`
- **Font:** `fonts/inter-black.ttf` (327,260 bytes — bị trùng lặp thêm 1 bản `inter-black.ttf` ở root do `ensureFontFile()` ghi ra `process.cwd()` khi chạy local).
- **Ảnh mẫu:** Tổng cộng **1,023 file ảnh** (~**333.1 MB**), kích thước phổ biến `800×800`, trung bình `333 KB/file`, lớn nhất `1,607 KB`.
  - `public/assets/bali-to/`: **570 file** (~205.7 MB) trong **22 thư mục**:
    `ARAP (9)`, `BACAU (45)`, `BALI (122)`, `BEP (29)`, `BEPSILI (19)`, `CARO (8)`, `CCSILI (48)`, `CHUICHAN (50)`, `GOC (25)`, `HD (9)`, `LOTLY (17)`, `MAYGIAT (17)`, `NT (11)`, `NTNEW (12)`, `OVAL (18)`, `TET (6)`, `TG (5)`, `THD (9)`, `TIM (15)`, `TRON (71)`, `VINTAGE (13)`, `XANH (11)`.
  - `public/assets/cuu-to/`: **453 file** (~127.4 MB), lưu phẳng không chia nhóm.
  - **Định dạng:** `.jpg` và `.png` (một số `.png` ở `CCSILI`, `BEPSILI`, `TG`, `CHUICHAN`, `cuu-to` nặng ~1–1.6 MB/file; một số `.png` có 4 channels `alpha=true` dù `opaque=true`).
  - **Chênh lệch nhóm so với danh sách 22 nhóm đề bài:** Danh sách 22 nhóm trong yêu cầu có `NOEL` nhưng không có `TG`; thực tế trong `public/assets/bali-to/` có thư mục `TG` (5 ảnh) và **không có thư mục `NOEL`** (có `BALI/noel 12.png` và `cuu-to/Noel_Gấu.jpg`).

### 3.3. Hạn chế của `tham-goi-hang` không được mang sang hệ thống mới
1. Ảnh lưu trong `public/assets/` của Git repo (333 MB) → làm phình repo và Vercel deployment bundle.
2. Tra cứu ảnh bằng tên file (`fs.readdirSync` + fuzzy match) → dễ nhầm ảnh khi đổi tên mẫu hoặc trùng tên giữa các nhóm.
3. Trả toàn bộ `imageBase64` + `zipBase64` trong 1 JSON response → dễ vượt giới hạn 4.5 MB payload của Vercel.
4. `ensureFontFile()` ghi file vào `process.cwd()` khi chạy local → làm bẩn working tree.
5. Hai module `bali-image` và `cuu-image` trùng lặp ~95% code renderer, nhưng lại hardcode `SIZE_DISPLAY_MAP` mâu thuẫn nhau (`120x160` → `"M2"` ở Bali, nhưng `"120cmx160cm"` ở Cừu).
6. Không hỗ trợ Web Share API trên mobile (chỉ có download blob từng ảnh hoặc ZIP).

---

## 4. Technology Stack đã xác minh

`[ĐÃ XÁC MINH]` từ `package.json`, `next.config.ts`, `tsconfig.json`, `vercel.json`, `supabase/config.toml` và `node_modules/next/dist/docs/`.

| Layer | Công nghệ & phiên bản đã xác minh | Ghi chú kỹ thuật cho Purchasing |
| --- | --- | --- |
| **Framework** | Next.js `16.3.5` (App Router) | Dùng `src/proxy.ts` (không dùng `middleware.ts`), `serverExternalPackages` ở top-level `next.config.ts` (đã chuyển từ `experimental` từ Next 15), `app/manifest.ts` built-in cho PWA. |
| **Language** | TypeScript `^5` (`strict: true`) | Strict mode bật sẵn. |
| **UI Runtime** | React `19.2.8`, React DOM `19.2.8` | Hỗ trợ `useActionState`, Server Components, Server Actions. |
| **Styling** | Tailwind CSS `^4`, `tw-animate-css ^1.4.0` | Token accent `[data-app="purchasing"]` đã có trong `src/app/globals.css:302`. |
| **UI Components** | shadcn/ui `^4.21.0` (`@base-ui/react ^1.8.0`), `lucide-react ^1.47.0` | Tái sử dụng `components/ui/*` và `components/patterns/*` (`PageHeader`, `FilterBar`, `EmptyState`, `LoadingButton`, `Toast`). |
| **Validation & Forms** | `zod ^4.6.5`, `react-hook-form ^7.88.0`, `@hookform/resolvers ^5.9.1` | Dùng `z.flattenError()` (Zod 4 API) như trong `src/lib/auth/actions.ts`. |
| **Database** | Supabase PostgreSQL (81 migrations, `supabase/config.toml`) | RLS bật trên bảng business; server-side dùng `createAdminClient()` sau khi verify quyền qua `src/lib/auth/session.ts`. |
| **Auth** | Supabase Auth (`@supabase/ssr ^0.12.7`, `@supabase/supabase-js ^2.116.0`) | Cookie-based JWT, validate qua `supabase.auth.getUser()` trong `src/proxy.ts` và `getAuthContext()`. |
| **Storage** | Supabase Storage (`[storage] enabled = true`, `file_size_limit = "50MiB"` trong local config) | Chưa có bucket nào trong repo; `[storage.image_transformation]` chưa bật (thuộc Pro plan). |
| **Image Engine (cần bổ sung)** | `sharp` `0.35.4` đã có sẵn qua transitive dep của `next`; `@resvg/resvg-js` và `jszip` **chưa cài** | `[ĐỀ XUẤT]` Khai báo direct dependencies: `sharp`, `@resvg/resvg-js`, `jszip` (chỉ dùng cho Admin tải ZIP, hoặc tạo ZIP phía client với `jszip` để giảm tải server). |
| **Testing** | Node.js built-in `node --test` (`npm test`, ~80 suites) + Playwright `^1.63.0` (`scripts/e2e/`) | Tuân thủ quy ước: pure unit test `*.test.ts`, DB/API integration test `*.integration.test.ts`, E2E Playwright `scripts/e2e/*.ts`. |
| **Deployment** | Vercel (`vercel.json` hiện có 3 cron jobs) | `[CHƯA THỂ XÁC MINH]` Gói Vercel hiện tại (Hobby vs Pro) để xác định chính xác `maxDuration` tối đa và giới hạn băng thông. |

---

## 5. Kiến trúc hệ thống hiện tại

`[ĐÃ XÁC MINH]` từ `docs/app-shell-architecture.md`, `src/proxy.ts`, `src/components/app-shell/app-shell.tsx`, `src/lib/auth/session.ts`.

```mermaid
flowchart TD
    Req["HTTP Request"] --> Proxy["src/proxy.ts\n1. Refresh Supabase session\n2. Block anonymous -> /login?next=...\n3. Block inactive -> /account-disabled\n4. Feature flags check"]
    Proxy --> AuthLayout["(authenticated)/layout.tsx\nSession, Tooltip, Toast"]
    AuthLayout --> Hub["(hub)/layout.tsx\n/apps, /forbidden"]
    AuthLayout --> Acc["(accounting)/layout.tsx\nAppShell app='accounting'"]
    AuthLayout --> Shp["(shopee)/layout.tsx\nAppShell app='shopee'"]
    AuthLayout --> Zalo["(zalo)/layout.tsx\nAppShell app='zalo'"]
    AuthLayout --> Sys["(system)/layout.tsx\nAppShell app='system'"]
    AuthLayout --> Pur["(purchasing)/layout.tsx\nAppShell app='purchasing'\n(Hiện đang enabled=false)"]

    Pur --> PageGuard["Server Page / Route Handler / Server Action\nrequirePermission / authorizeRoute / authorizeAction"]
    PageGuard --> AdminDB["createAdminClient() (service_role)\nSupabase Postgres + Storage"]
```

**Nguyên tắc bảo mật đã xác minh trong hệ thống:**
- `src/proxy.ts` chỉ là tuyến phòng thủ đầu tiên (session + `is_active` + feature flags).
- Mọi Server Page phải tự gọi `requirePermission(...)`, mọi Server Action gọi `authorizeAction(...)`, mọi API Route gọi `authorizeRoute(...)`.
- Ẩn link ở sidebar/App Hub chỉ là UX, không phải bảo mật.
- Toàn bộ route đã đăng nhập đều có `Cache-Control: private, no-store` được set bởi `src/proxy.ts:147`.

---

## 6. Kiến trúc Purchasing đề xuất

`[ĐỀ XUẤT]`

### 6.1. Nguyên tắc thiết kế cốt lõi
1. **Single Source of Truth:** Một bộ business logic duy nhất trong `src/lib/purchasing/` phục vụ cả Admin Web và PWA Mobile.
2. **Domain Isolation:** Không chạm vào bảng `products`, `suppliers`, `receipts`, `invoices`, `debts`, `inventory_cost_ledger` của phân hệ Kế toán.
3. **ID-based Rendering:** Giỏ gọi hàng và API sinh ảnh định danh sản phẩm bằng `product_id` và `variant_id` (UUID), loại bỏ hoàn toàn lỗi tra cứu nhầm ảnh theo tên file.
4. **Progressive Activation bằng Feature Flag:** Thêm `PURCHASING_ENABLED` (mặc định `false` khi đang phát triển Phase 02–05, bật `true` khi nghiệm thu) hoặc `enabled: true` kèm gate tại `appDataGates()` tương tự mô hình `ZALO_PERSONAL_DASHBOARD_ENABLED` để tránh lộ màn hình dở dang lên production.
5. **Tách layout Mobile PWA:** Trong route group `(purchasing)`:
   - Các trang Admin Web (`/apps/purchasing`, `/groups`, `/catalog`, `/import`, `/call`) dùng `<AppShell app="purchasing">` (có sidebar desktop + header + app switcher).
   - Trang PWA Mobile (`/apps/purchasing/mobile`) cần trải nghiệm full-screen mobile-first (không bị sidebar desktop và header dày chiếm diện tích màn hình 390px) → đặt một layout riêng hoặc route group `(purchasing-mobile)` / kiểm tra trong layout để render **Mobile Shell tối giản** (bottom navigation bar, sticky cart bar, nút về `/apps` và menu user gọn).

```mermaid
flowchart LR
    subgraph UI["Hai giao diện (100% cùng auth & logic)"]
        AdminUI["Admin Web\n/apps/purchasing/*\n(AppShell + Sidebar)"]
        MobileUI["PWA Mobile\n/apps/purchasing/mobile\n(Mobile Shell + Bottom Bar + SW)"]
    end

    subgraph API["Next.js App Router (Server)"]
        CatAPI["Catalog & Import APIs\n/api/purchasing/groups, products, import"]
        CallAPI["Calling & Render APIs\n/api/purchasing/render-images"]
        ImgProxy["Image Asset Route / Signed URLs\n/api/purchasing/assets/[...path]"]
    end

    subgraph Core["Shared Business Logic (src/lib/purchasing/)"]
        Catalog["catalog/ (CRUD, normalizer, import parser)"]
        Cart["cart/ (add, update, merge, validate)"]
        TextGen["text-generator/ (group -> size -> pattern)"]
        ImgGen["image-generator/ (sharp + resvg + Inter Black)"]
        Share["share/ (Web Share batching + fallbacks)"]
    end

    subgraph Infra["Supabase Project hiện tại"]
        PG[("PostgreSQL\npurchasing_groups\npurchasing_group_sizes\npurchasing_products\npurchasing_variants")]
        Bucket[("Supabase Storage\nbucket: purchasing-assets\n(private)")]
    end

    AdminUI --> CatAPI & CallAPI & ImgProxy
    MobileUI --> CatAPI & CallAPI & ImgProxy & Share
    CatAPI --> Catalog --> PG & Bucket
    CallAPI --> Cart & TextGen & ImgGen
    ImgGen --> PG & Bucket
    ImgProxy --> Bucket
```

### 6.2. Kích hoạt trong App Registry & App Shell
- `src/lib/apps/registry.ts`:
  - Giữ `id: "purchasing"`, `name: "Gọi hàng"`, `subtitle: "Purchasing"`, `href: "/apps/purchasing"`, `permission: "app:purchasing"`, `whenDenied: "hide"`, `routePrefixes: ["/apps/purchasing"]`.
  - Cập nhật `description`: `"Danh mục mẫu, kích thước và tạo text/ảnh gọi hàng."`.
  - Đổi `enabled: true` khi sẵn sàng mở (kèm `dataGates.purchasing` kiểm tra `PURCHASING_ENABLED` trong giai đoạn rollout).
- `src/lib/apps/nav.ts`: Thay 4 mục `soon: true` bằng menu thật phân quyền rõ:
  - Nhóm **Gọi hàng** (Admin + Staff):
    - `Tổng quan` → `/apps/purchasing` (`purchasing:view`)
    - `Gọi hàng` → `/apps/purchasing/call` (`purchasing:call`)
    - `Bản di động (PWA)` → `/apps/purchasing/mobile` (`purchasing:call`)
  - Nhóm **Quản lý danh mục** (Chỉ Admin):
    - `Nhóm & kích thước` → `/apps/purchasing/groups` (`purchasing:manage`)
    - `Danh mục mẫu` → `/apps/purchasing/catalog` (`purchasing:manage`)
    - `Import hàng loạt` → `/apps/purchasing/import` (`purchasing:manage`)

---

## 7. Danh sách code có thể tái sử dụng

`[ĐÃ XÁC MINH]` từ mã nguồn `tham-goi-hang` và `theo-doi-hang-ve`.

### 7.1. Từ repository tham chiếu (`tham-goi-hang`)

| File / Hàm nguồn | Đánh giá tái sử dụng | Cách tích hợp vào `src/lib/purchasing/` |
| --- | --- | --- |
| `fonts/inter-black.ttf` (327 KB) | **Tái sử dụng 100%** | Copy vào `src/lib/purchasing/image-generator/fonts/inter-black.ttf` (1 bản duy nhất, KHÔNG ghi ra `process.cwd()`). Khai báo `outputFileTracingIncludes` trong `next.config.ts`. |
| `lib/bali-image/renderer.ts` → `buildOverlaySVG()`, `escapeXml()` | **Tái sử dụng ~95%** | Giữ nguyên công thức: `fontSize = clamp(24, 200, round(w * 0.08))`, `strokeW = max(3, round(fontSize * 0.12))`, `fill="white"`, `stroke="black"`, `paint-order="stroke fill"`, wrap tại `" + "` với `padX = 5%`, `lineH = fontSize * 1.4`, căn giữa X/Y. Bổ sung wrap dự phòng nếu 1 token đơn vượt quá `usableWidth`. |
| `lib/bali-image/renderer.ts` → `renderSvgToPng()` | **Tái sử dụng ~90%** | Dùng `@resvg/resvg-js` với `loadSystemFonts: false`, `defaultFontFamily: "Inter"`. Nâng cấp: đọc trực tiếp path font trong bundle (chỉ fallback `/tmp` nếu cần) thay vì ghi ra `process.cwd()`. |
| `lib/bali-image/renderer.ts` → `renderImage()` | **Tái sử dụng ~80%** | Đổi đầu vào từ `sourceImagePath: string` sang `sourceBuffer: Buffer` (tải từ Supabase Storage). Thêm `.rotate()` (tôn trọng EXIF orientation) và `.flatten({ background: "#ffffff" })` trước `.jpeg({ quality: 90 })` để xử lý an toàn file PNG có alpha channel. |
| `lib/bali-image/normalizers.ts` → `looseKey()`, `removeDiacritics()`, `normalizePattern()`, `normalizeGroup()` | **Tái sử dụng ~85%** | Dùng cho chuẩn hóa tìm kiếm, phát hiện trùng khi import hàng loạt và tạo slug/key không dấu. |
| `lib/order-check/normalizers.ts` → `normalizeSize()` | **Tái sử dụng ~90%** | Dùng để chuẩn hóa chuỗi kích thước người dùng nhập (`60cm x 90cm`, `1m2x1m6`, `60*90` → `60x90`, `120x160`). |
| `lib/bali.ts` → `formatBali()` | **Tham khảo logic (~60%)** | Kế thừa nguyên tắc gom `group → size → (pattern, qty)`, cộng dồn số lượng, ẩn `(1)`, phân cách `, ` và dòng trống giữa các nhóm; viết lại sạch theo cấu trúc dữ liệu `CartItem` có `product_id`/`variant_id` và `sort_order` từ DB. |
| `lib/bali-image/normalizers.ts` → `SIZE_DISPLAY_MAP`, `buildSizeSummary()` | **KHÔNG copy nguyên xi (chỉ giữ format `+` và `(qty)`)** | **Cảnh báo:** `SIZE_DISPLAY_MAP` trong `bali-image` rút gọn `120x160 → M2`, `80x200 → 80` (đặc thù Bali To), mâu thuẫn với `cuu-image` (`120cmx160cm`) và yêu cầu nhóm mới (`60x90(2)`). Thay bằng đọc `image_label` từ DB theo từng nhóm/variant, fallback `size_label`. |
| `lib/bali-image/renderer.ts` → `findSourceImage()` | **Không tái sử dụng** | Bỏ hoàn toàn tra cứu filesystem theo tên file; thay bằng tra cứu `purchasing_products.image_path` theo `product_id`. |
| `lib/bali-image/parsers.ts` → `parseOrderText()`, `aggregateByPattern()` | **Không cần cho luồng chính; giữ làm tham khảo** | Luồng chính chọn sản phẩm từ danh mục có ID rõ ràng. Chỉ cân nhắc tái sử dụng `aggregateByPattern()` (phiên bản key theo `product_id`) để gộp nhiều `variant_id` của cùng 1 sản phẩm lên 1 ảnh. |
| `lib/cuu-image/*` | **Không tái sử dụng riêng** | Đã được hợp nhất vào 1 engine duy nhất dùng chung cho mọi nhóm. |

### 7.2. Từ repository chính (`theo-doi-hang-ve`)
- **Auth & RBAC:** `src/lib/auth/{permissions,session,role}.ts`, `src/proxy.ts`.
- **App Shell & UI:** `src/components/app-shell/*`, `src/components/ui/*`, `src/components/patterns/*` (`PageHeader`, `FilterBar`, `EmptyState`, `ErrorState`, `LoadingButton`, `Toast`, `DataTablePagination`).
- **DB Helpers:** `public.handle_updated_at()` (migration `00001`), `public.is_active_user()` & `public.has_any_role()` (`00036`), `public.pa_fold(text)` (`00071` — hàm IMMUTABLE chuẩn hóa tiếng Việt không dấu).

---

## 8. Database Schema và ERD

### 8.1. Phân tích & đánh giá 4 bảng dự kiến
`[ĐÃ XÁC MINH]` Bảng `products` hiện tại (`00001`, `00056`) là master data của Kế toán (có 13 FK từ `receipt_items`, `invoice_items`, `inventory_cost_ledger`, `channel_order_items`...) và **không có** cột ảnh, nhóm, size hay phân loại. Không có bảng nào trong 81 migrations trùng tên với `purchasing_*`.

`[ĐỀ XUẤT]` Sử dụng 4 bảng độc lập với tiền tố `purchasing_`, tuân thủ 100% quy ước của dự án (`uuid PK DEFAULT gen_random_uuid()`, `timestamptz`, `handle_updated_at()`, `is_active`, `created_by/updated_by REFERENCES profiles(id) ON DELETE SET NULL`, `text + CHECK` thay cho enum):

1. **`purchasing_groups`** — Nhóm sản phẩm (22 nhóm ban đầu: `ARAP`, `BACAU`, ..., `XANH`).
2. **`purchasing_group_sizes`** — Kích thước mặc định của từng nhóm (có `size_label` dùng cho text/UI và `image_label` dùng để render lên ảnh, cho phép tùy chọn rút gọn như `M2`/`M4` ở nhóm cần mà không ảnh hưởng nhóm khác).
3. **`purchasing_products`** — Mẫu phân loại thuộc 1 nhóm (vd: `CCSILI` → `chó tai dài`), gắn 1 ảnh gốc (`image_path`) và 1 ảnh thumbnail (`thumb_path`) trên Supabase Storage.
4. **`purchasing_variants`** — Biến thể kích thước cụ thể của từng mẫu (`product_id` + `size_code`).

**Đánh giá thiết kế quan hệ giữa `purchasing_group_sizes` và `purchasing_variants`:**
- **Khuyến nghị: Materialize `purchasing_variants` cho mỗi sản phẩm** (tự động tạo từ `purchasing_group_sizes` khi tạo/import sản phẩm, có cột `group_size_id uuid REFERENCES purchasing_group_sizes(id) ON DELETE SET NULL` để biết variant nào kế thừa từ nhóm và variant nào tùy chỉnh riêng).
- **Lợi ích:**
  - Mọi dòng trong giỏ hàng đều có **`variant_id` (UUID) thật** trong DB → không cần logic rẽ nhánh "size ảo từ nhóm vs size riêng của sản phẩm".
  - Admin có thể bật/tắt (`is_active`) hoặc thêm/sửa kích thước riêng trên từng mẫu mà không phá vỡ cấu hình nhóm.
  - Khi Admin thêm kích thước mới vào nhóm, hệ thống cung cấp nút/RPC "Áp dụng cho các mẫu hiện có trong nhóm" (idempotent `ON CONFLICT DO NOTHING`).
  - Đáp ứng trọn vẹn yêu cầu *"Sử dụng `product_id` và `variant_id` để tránh nhầm ảnh"*.

### 8.2. ERD `[ĐỀ XUẤT]`

```mermaid
erDiagram
    profiles ||--o{ purchasing_groups : "created_by / updated_by"
    profiles ||--o{ purchasing_products : "created_by / updated_by"
    purchasing_groups ||--o{ purchasing_group_sizes : "has default sizes"
    purchasing_groups ||--o{ purchasing_products : "contains patterns"
    purchasing_products ||--o{ purchasing_variants : "has size variants"
    purchasing_group_sizes |o--o{ purchasing_variants : "optional template"

    purchasing_groups {
        uuid id PK
        text code UK "UPPERCASE, e.g. CCSILI"
        text name "Display name, e.g. CCSILI / Bắc Âu"
        int sort_order "Default 0"
        boolean is_active "Default true"
        text note
        uuid created_by FK
        uuid updated_by FK
        timestamptz created_at
        timestamptz updated_at
    }

    purchasing_group_sizes {
        uuid id PK
        uuid group_id FK
        text size_code "Normalized, e.g. 60x90"
        text size_label "Text & UI label, e.g. 60x90"
        text image_label "Overlay label, e.g. 60x90 or M2"
        int sort_order "Default 0"
        boolean is_active "Default true"
        timestamptz created_at
        timestamptz updated_at
    }

    purchasing_products {
        uuid id PK
        uuid group_id FK
        text name "Display pattern, e.g. chó tai dài"
        text normalized_name "Folded key for search & dedupe"
        text image_path "Storage path: originals/..."
        text thumb_path "Storage path: thumbs/..."
        int image_width
        int image_height
        text image_mime
        int image_bytes
        int sort_order "Default 0"
        boolean is_active "Default true"
        uuid created_by FK
        uuid updated_by FK
        timestamptz created_at
        timestamptz updated_at
    }

    purchasing_variants {
        uuid id PK
        uuid product_id FK
        uuid group_size_id FK "Nullable if custom size"
        text size_code "Normalized, e.g. 60x90"
        text size_label "Text & UI label"
        text image_label "Overlay label"
        int sort_order "Default 0"
        boolean is_active "Default true"
        timestamptz created_at
        timestamptz updated_at
    }
```

### 8.3. Chi tiết Constraints, Indexes & RLS `[ĐỀ XUẤT]`
- **Unique constraints:**
  - `purchasing_groups`: `UNIQUE (code)` với `CHECK (code = upper(btrim(code)) AND code ~ '^[A-Z0-9_-]{1,32}$')`.
  - `purchasing_group_sizes`: `UNIQUE (group_id, size_code)` với `CHECK (length(btrim(size_code)) BETWEEN 1 AND 32)`.
  - `purchasing_products`: `UNIQUE (group_id, normalized_name)` (chống trùng mẫu trong cùng một nhóm khi tạo hoặc import; `normalized_name` chuẩn hóa đồng bộ với `public.pa_fold(name)`).
  - `purchasing_variants`: `UNIQUE (product_id, size_code)`.
- **Indexes:**
  - `idx_purchasing_groups_active_sort ON purchasing_groups (is_active, sort_order, code)`
  - `idx_purchasing_group_sizes_group ON purchasing_group_sizes (group_id, is_active, sort_order)`
  - `idx_purchasing_products_group_active ON purchasing_products (group_id, is_active, sort_order, name)`
  - `idx_purchasing_products_search ON purchasing_products (normalized_name text_pattern_ops)` (hỗ trợ tìm kiếm nhanh)
  - `idx_purchasing_variants_product ON purchasing_variants (product_id, is_active, sort_order)`
- **Triggers:** Gắn `set_<table>_updated_at` dùng sẵn `public.handle_updated_at()` cho cả 4 bảng.
- **RLS & Grants (theo pattern `00036` + `00056`):**
  - `ENABLE ROW LEVEL SECURITY` trên cả 4 bảng.
  - `REVOKE ALL` khỏi `PUBLIC, anon, authenticated`.
  - `GRANT SELECT` cho `authenticated` với policy: `USING (public.has_any_role(ARRAY['admin', 'staff']))` (chặn `viewer` ngay ở tầng DB).
  - `GRANT SELECT, INSERT, UPDATE, DELETE` cho `service_role`. Mọi mutation đi qua Server Action / API Route sau `authorizeAction` / `authorizeRoute`.
- **Seed dữ liệu ban đầu:**
  - Chỉ seed metadata 22 nhóm sản phẩm (có `ON CONFLICT (code) DO NOTHING`) nếu chủ dự án xác nhận trong Phase 02; **KHÔNG** tạo sản phẩm giả (dummy products) trong production.

---

## 9. Storage Architecture

`[ĐÃ XÁC MINH]` Hiện dự án chưa có bucket hay policy nào trong Supabase Storage (`supabase/config.toml` đang có `file_size_limit = "50MiB"`, `image_transformation` tắt).

`[ĐỀ XUẤT]`

### 9.1. Bucket & Bảo mật
- **Tên bucket:** `purchasing-assets` (trong cùng Supabase project hiện tại).
- **Chế độ truy cập:** **`public = false` (Private bucket)** — đảm bảo ảnh nội bộ không bị truy cập công khai không kiểm soát.
- **Giới hạn mức bucket:**
  - `file_size_limit`: `5242880` (5 MB/file — thực tế ảnh lớn nhất trong repo cũ là 1.6 MB).
  - `allowed_mime_types`: `['image/jpeg', 'image/png', 'image/webp']`.
- **Policies trên `storage.objects`:**
  - Không cấp quyền trực tiếp cho `anon`.
  - Mọi thao tác upload / delete / download phía server thực hiện qua `createAdminClient().storage.from("purchasing-assets")` sau khi đã kiểm tra RBAC qua `authorizeRoute` / `authorizeAction`.
  - Hiển thị ảnh trên UI (Admin Web & PWA Mobile): Sử dụng Route Handler proxy nhẹ có kiểm tra session (`GET /api/purchasing/assets/[productId]?variant=thumb|original`) trả về binary ảnh với `Cache-Control: private, max-age=86400, stale-while-revalidate=604800` (hoặc cấp Signed URL có hạn 1 giờ). **Khuyến nghị dùng Signed URL ngắn hạn (1h) hoặc Proxy Route có `ETag`:**
    - *Ưu điểm Signed URL:* Giảm tải bandwidth cho Vercel Serverless, trình duyệt tải thẳng từ Supabase CDN; không cần cấu hình phức tạp.
    - *Lưu ý:* Nếu dùng `next/image` với Signed URL cần khai báo `images.remotePatterns` cho `*.supabase.co` trong `next.config.ts`, hoặc dùng thẻ `<img>` với `loading="lazy"` + `decoding="async"` (đơn giản, không tốn Vercel Image Optimization quota).

### 9.2. Cấu trúc đường dẫn (Object Keys)
Dùng UUID làm khóa đường dẫn thay vì tên tiếng Việt có dấu để tránh lỗi encoding URL và xung đột tên file khi đổi tên mẫu:

```text
purchasing-assets/
├── originals/
│   └── {group_id}/{product_id}.{ext}        # Ảnh gốc dùng để render overlay (JPEG/PNG/WebP)
└── thumbs/
    └── {group_id}/{product_id}.webp         # Thumbnail 320x320 quality 78 (~15–25 KB) cho danh sách & PWA
```

- Khi upload/import ảnh:
  1. Validate MIME thực tế bằng `sharp(buf).metadata()` (chống giả mạo đuôi file).
  2. Chuẩn hóa EXIF orientation (`.rotate()`). Nếu ảnh gốc vượt quá `1600px` cạnh dài, resize xuống max `1600px` để tiết kiệm dung lượng mà vẫn sắc nét khi gửi Zalo.
  3. Lưu ảnh gốc vào `originals/{group_id}/{product_id}.{ext}` (hoặc chuẩn hóa JPEG/WebP).
  4. Sinh đồng thời thumbnail `320×320` (`fit: "inside"`, WebP quality 78) lưu vào `thumbs/{group_id}/{product_id}.webp` → giúp PWA tải danh mục 500+ ảnh cực nhanh và tiết kiệm 4G/5G (~15 KB thay vì 1.2 MB).
  5. Khi thay ảnh mới cho cùng `product_id`, đổi hậu tố version (`{product_id}-{v}.webp`) hoặc thêm query `?v={updated_at}` để tránh cache cũ, và xóa file cũ sau khi DB update thành công.

### 9.3. Cơ chế Upload & Import hàng loạt từ thư mục
- Trình duyệt (Chrome/Edge trên Admin Web) hỗ trợ `<input type="file" webkitdirectory multiple accept="image/*" />`.
- **Luồng import hàng loạt (tránh timeout & giới hạn 4.5 MB của Vercel):**
  1. **Parse phía client:** Đọc `file.webkitRelativePath` (vd `Catalog/CCSILI/chó tai dài.png` → `groupCode = "CCSILI"`, `patternName = "chó tai dài"`).
  2. **Bước Preview (`POST /api/purchasing/import/preview`):** Chỉ gửi metadata JSON (tên nhóm, tên mẫu, kích thước file, MIME) — KHÔNG gửi binary ảnh. Server kiểm tra:
     - Nhóm nào đã tồn tại / nhóm nào chưa tồn tại (tùy chọn tạo nhóm mới hoặc bỏ qua).
     - Mẫu nào **trùng** (`group_id + normalized_name`) → cho Admin chọn chế độ: `Bỏ qua (skip)` / `Ghi đè ảnh (overwrite)`.
     - Cảnh báo file vượt quá 5 MB hoặc sai định dạng.
  3. **Bước Upload từng lô nhỏ (`POST /api/purchasing/import/commit-item` hoặc batch 3–5 ảnh/request):** Client đẩy tuần tự có giới hạn concurrency (vd 3 request song song), hiển thị progress bar `42 / 120 ảnh`, hỗ trợ thử lại các ảnh lỗi mà không phải import lại từ đầu.

### 9.4. Truy xuất ảnh cho Renderer phía server
- Renderer nhận danh sách `product_id` đã gom nhóm → truy vấn DB lấy `image_path` → tải `Buffer` song song có kiểm soát concurrency (vd 4–5 ảnh đồng thời) từ `createAdminClient().storage.from("purchasing-assets").download(image_path)`.
- Không đọc bất kỳ file ảnh sản phẩm nào từ filesystem cục bộ.

---

## 10. API Contract

`[ĐỀ XUẤT]` Toàn bộ API dùng chung cho Admin Web và PWA Mobile, tuân thủ format lỗi chuẩn của dự án (`{ success: false, errorCode?, errorMessage }`), validate bằng Zod 4 và authorize qua `authorizeRoute(permission)`.

### 10.1. Danh sách Endpoint

| Method & Path | Quyền | Mục đích |
| --- | --- | --- |
| `GET /api/purchasing/groups` | `purchasing:view` | Danh sách nhóm + số lượng mẫu + danh sách `group_sizes` mặc định. |
| `POST /api/purchasing/groups` | `purchasing:manage` | Tạo nhóm mới (và tùy chọn danh sách size mặc định). |
| `PATCH /api/purchasing/groups/[groupId]` | `purchasing:manage` | Cập nhật tên, thứ tự, `is_active`, ghi chú nhóm. |
| `PUT /api/purchasing/groups/[groupId]/sizes` | `purchasing:manage` | Lưu danh sách kích thước mặc định của nhóm (+ cờ `syncToExistingProducts`). |
| `GET /api/purchasing/products` | `purchasing:view` | Danh sách mẫu phân loại kèm `variants[]` và `thumbUrl` (hỗ trợ filter `groupId`, `q`, `includeInactive`, phân trang). |
| `POST /api/purchasing/products` | `purchasing:manage` | Tạo 1 mẫu phân loại (multipart/form-data: `groupId`, `name`, `file`, `sizes?`). |
| `PATCH /api/purchasing/products/[productId]` | `purchasing:manage` | Sửa tên, trạng thái, thay ảnh, hoặc tùy chỉnh `variants[]` của mẫu. |
| `POST /api/purchasing/import/preview` | `purchasing:manage` | Phân tích danh sách file từ thư mục, kiểm tra nhóm & phát hiện trùng. |
| `POST /api/purchasing/import/upload` | `purchasing:manage` | Upload 1 ảnh hoặc 1 mini-batch (tối đa 3 ảnh / ≤ 3.5 MB) sau khi preview. |
| `POST /api/purchasing/generate-text` | `purchasing:call` | Sinh text gọi hàng chuẩn từ danh sách `{ productId, variantId, quantity }[]` (tùy chọn — text generator là pure function nên client cũng có thể preview tức thì, server vẫn cung cấp endpoint chuẩn hóa/verify). |
| `POST /api/purchasing/render-images` | `purchasing:call` | Render ảnh gọi hàng theo danh sách `{ productId, variantId, quantity }[]`. **Giới hạn tối đa 10 ảnh/request** để an toàn dưới ngưỡng 4.5 MB và timeout Vercel. |
| `POST /api/purchasing/render-zip` | `purchasing:call` | (Admin Web) Stream file `application/zip` trực tiếp (hoặc khuyến nghị tạo ZIP phía client bằng `jszip` từ các JPEG đã render để giảm 50% băng thông và tránh giới hạn payload 4.5 MB). |

### 10.2. Chi tiết Contract trọng tâm: `POST /api/purchasing/render-images`

**Request (Zod validated):**
```json
{
  "items": [
    { "productId": "uuid-1", "variantId": "uuid-v1", "quantity": 2 },
    { "productId": "uuid-1", "variantId": "uuid-v2", "quantity": 3 }
  ]
}
```
- **Validation rules:**
  - `items`: mảng 1..100 dòng, `quantity` nguyên dương `1..999`.
  - Sau khi gom theo `productId`, tổng số ảnh cần render trong **1 request tối đa `MAX_RENDER_BATCH = 10` ảnh** (nếu giỏ có 25 ảnh, client tự động chia thành 3 request tuần tự: 10 + 10 + 5 và hiển thị tiến độ `Đang tạo ảnh 10/25...`).
  - Mọi `productId` và `variantId` phải tồn tại, thuộc cùng sản phẩm và đang active (nếu thiếu ảnh gốc trả `status: "missing_source"` cho item đó, không làm hỏng cả batch).

**Response (`200 OK`):**
```json
{
  "success": true,
  "batch": {
    "totalRequested": 1,
    "totalGenerated": 1,
    "totalMissing": 0,
    "totalErrors": 0
  },
  "images": [
    {
      "productId": "uuid-1",
      "groupCode": "CCSILI",
      "productName": "chó tai dài",
      "sizeSummary": "40x60(3) + 60x90(2)",
      "fileName": "CCSILI_cho-tai-dai.jpg",
      "mimeType": "image/jpeg",
      "width": 800,
      "height": 800,
      "bytes": 142310,
      "imageBase64": "...",
      "status": "generated"
    }
  ]
}
```

**Ước tính kích thước payload:** 10 ảnh JPEG 800×800 quality 90 trung bình ~150–250 KB/ảnh → raw ~1.5–2.5 MB → base64 ~2.0–3.3 MB, **an toàn dưới giới hạn 4.5 MB của Vercel Serverless**. (Nếu ảnh gốc lớn hơn, có thể giới hạn động xuống 6–8 ảnh/request hoặc đặt `maxBatch = 8`).

**Error Handling chuẩn:**
- `400`: `validation_error` / `batch_limit_exceeded`
- `401`: `unauthenticated` (session hết hạn)
- `403`: `forbidden` (không có quyền `purchasing:call` hoặc tài khoản bị khóa)
- `404`: `not_enabled` (khi feature flag `PURCHASING_ENABLED` tắt)
- `429`: `rate_limited` (nếu cấu hình giới hạn tần suất render)
- `500`: `render_failed` (log chi tiết phía server, trả thông báo tiếng Việt thân thiện)

---

## 11. Authentication và RBAC

`[ĐÃ XÁC MINH]` Hiện hệ thống có 3 vai trò trong `src/lib/auth/permissions.ts`: `admin`, `staff`, `viewer`. Toàn bộ luồng đăng nhập (`/login`, email hoặc username nội bộ, kiểm tra `profiles.is_active`, `safeNextPath`) đã hoạt động ổn định.

`[ĐỀ XUẤT]` **Không xây dựng bất kỳ hệ thống đăng nhập mới nào.** Bổ sung quyền chi tiết vào `PERMISSIONS` trong `src/lib/auth/permissions.ts`:

| Permission key | `admin` | `staff` | `viewer` | Mô tả |
| --- | :---: | :---: | :---: | --- |
| `app:purchasing` *(cập nhật từ `ALL` → `OPERATORS`)* | ✅ | ✅ | ❌ | Truy cập workspace Gọi hàng; với `whenDenied: "hide"`, card Gọi hàng sẽ ẩn khỏi App Hub của `viewer`. |
| `purchasing:view` *(mới)* | ✅ | ✅ | ❌ | Xem danh mục nhóm, mẫu phân loại, kích thước và ảnh sản phẩm. |
| `purchasing:call` *(mới)* | ✅ | ✅ | ❌ | Thêm vào giỏ gọi hàng, sinh text, sinh ảnh, tải ảnh và chia sẻ Zalo (cả Admin Web và PWA Mobile). |
| `purchasing:manage` *(mới)* | ✅ | ❌ | ❌ | Quản lý nhóm, kích thước, CRUD mẫu phân loại, upload ảnh và import hàng loạt. |

**Enforcement 3 lớp (giữ nguyên chuẩn dự án):**
1. **`src/proxy.ts`:** Chặn khách chưa đăng nhập (redirect `/login?next=/apps/purchasing/mobile`) và tài khoản bị vô hiệu hóa (`/account-disabled`).
2. **Server Component & API Route:** Mọi page gọi `requirePermission(...)`; mọi API gọi `authorizeRoute(...)`; mọi Server Action gọi `authorizeAction(...)`.
3. **PostgreSQL RLS:** Policy `SELECT` trên 4 bảng `purchasing_*` chỉ cho `public.has_any_role(ARRAY['admin', 'staff'])`.

---

## 12. Admin Web Architecture

### 12.1. Đánh giá đề xuất Routes theo convention dự án
`[ĐÃ XÁC MINH]` `src/lib/apps/registry.ts:81` đã gán `routePrefixes: ["/apps/purchasing"]` cho app `purchasing`. `src/lib/apps/apps.test.ts` kiểm tra tự động mọi page nằm trong `src/app/(authenticated)/(purchasing)/` phải khớp `appForPath(url) === "purchasing"`.

`[ĐỀ XUẤT]` Các route đề xuất đều **khớp 100% convention hiện tại** (tương đồng với `/apps/zalo/personal/*`):

| Route | Quyền | Chức năng chính |
| --- | --- | --- |
| `/apps/purchasing` | `purchasing:view` | Trang tổng quan: thống kê số nhóm, số mẫu, số mẫu thiếu ảnh, lối tắt nhanh tới "Gọi hàng", "Mở bản PWA Mobile", "Quản lý danh mục", "Import hàng loạt". |
| `/apps/purchasing/groups` | `purchasing:manage` | Quản lý 22+ nhóm sản phẩm (tạo/sửa/sắp xếp/ẩn-hiện) và cấu hình bảng kích thước mặc định (`size_code`, `size_label`, `image_label`, thứ tự) cho từng nhóm. |
| `/apps/purchasing/catalog` | `purchasing:manage` | Quản lý mẫu phân loại: lọc theo nhóm, tìm kiếm không dấu, xem thumbnail, thêm/sửa mẫu, đổi ảnh, tùy chỉnh kích thước riêng từng mẫu, bật/tắt `is_active`. |
| `/apps/purchasing/import` | `purchasing:manage` | Import hàng loạt từ thư mục ảnh (`webkitdirectory`): bảng xem trước theo nhóm, gắn cờ trùng/mới/lỗi, chọn chế độ skip/overwrite, tiến trình upload từng lô, tóm tắt kết quả. |
| `/apps/purchasing/call` | `purchasing:call` | Giao diện gọi hàng trên Desktop: cột trái duyệt/tìm danh mục theo nhóm + chọn size & số lượng; cột phải giỏ gọi hàng + live preview text gọi hàng + nút sinh ảnh + xem ảnh đã render + tải lẻ từng ảnh / tải ZIP. |
| `/apps/purchasing/mobile` | `purchasing:call` | Giao diện PWA Mobile-first (xem mục 13). |

### 12.2. Lưu ý UX cho Admin Web
- Tải ZIP trên Admin Web nên ưu tiên **ghép ZIP phía client bằng `jszip`** từ các JPEG buffer đã render theo từng batch (10 ảnh/batch) → vừa hiển thị tiến độ mượt, vừa không bao giờ đụng giới hạn 4.5 MB response của Vercel.
- Tái sử dụng hệ thống design system hiện có (`components/patterns/*`, `components/ui/*`) và accent `[data-app="purchasing"]`.

---

## 13. PWA Architecture

`[ĐÃ XÁC MINH]` Đã đọc `node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md` và `manifest.md` (Next.js 16). Hiện `src/app/` đã có `icon.png` (512×512) và `apple-icon.png` (180×180), chưa có `manifest.ts` hay Service Worker.

`[ĐỀ XUẤT]`

### 13.1. Web App Manifest (`src/app/manifest.ts`)
- `name`: `"Gọi hàng — Theo Dõi Hàng Về"` (hoặc tên ngắn gọn theo xác nhận chủ dự án)
- `short_name`: `"Gọi hàng"`
- `start_url`: `"/apps/purchasing/mobile"`
- `id`: `"/apps/purchasing/mobile"`
- `scope`: `"/"` — **Quyết định kiến trúc quan trọng:** Nếu đặt `scope: "/apps/purchasing/mobile"`, khi phiên đăng nhập hết hạn và `src/proxy.ts` redirect sang `/login?next=/apps/purchasing/mobile`, trình duyệt di động sẽ coi `/login` là "out-of-scope" và bật thanh địa chỉ browser (mất chế độ standalone). Đặt `scope: "/"` giữ nguyên trải nghiệm standalone xuyên suốt luồng `/login` → `/apps/purchasing/mobile`.
- `display`: `"standalone"`
- `orientation`: `"portrait"`
- `background_color`: `"#ffffff"`
- `theme_color`: khớp token accent Purchasing
- `icons`: chuẩn bị đủ `192×192`, `512×512` (và bản `maskable`) trong `public/icons/`.

### 13.2. Service Worker tối giản & An toàn (`public/sw.js`)
- Đăng ký chỉ từ client của `/apps/purchasing/mobile` với `{ scope: "/", updateViaCache: "none" }`.
- Cấu hình header trong `next.config.ts` đúng theo hướng dẫn Next.js 16:
  - `/sw.js`: `Content-Type: application/javascript; charset=utf-8`, `Cache-Control: no-cache, no-store, must-revalidate`.
- **Chính sách cache nghiêm ngặt (Security-first):**
  - **KHÔNG BAO GIỜ cache:** `/api/*`, `/login`, `/account-disabled`, mọi request có method khác `GET`, mọi HTML/RSC page cần xác thực, mọi ảnh đã render chứa dữ liệu đơn hàng.
  - **Chỉ cache:** Static assets có content-hash của Next (`/_next/static/*`) và icon tĩnh (`/icons/*`).
  - **Offline handling:** Nếu mất mạng khi mở trang, trả về một trang fallback HTML tĩnh nhẹ thông báo `"Không có kết nối mạng. Vui lòng kiểm tra Wi-Fi/4G và thử lại."` kèm nút tải lại.
- **Lưu nháp giỏ hàng trên thiết bị:**
  - Lưu vào `localStorage` với key `purchasing:cart:v1:${userId}` (chỉ chứa `{ productId, variantId, quantity, updatedAt }`, tuyệt đối không lưu token, cookie hay dữ liệu nhạy cảm).
  - Tự động dọn sạch khi bấm Đăng xuất hoặc hoàn tất/xóa giỏ.

### 13.3. Kiến trúc UI Mobile (`/apps/purchasing/mobile`)
- **Layout độc lập khỏi Desktop Sidebar:** Tách `/apps/purchasing/mobile` dùng Mobile Shell gọn nhẹ (sticky top search + group filter chips, lưới sản phẩm 2 cột tối ưu chạm ngón tay, bottom sheet chọn size & số lượng với nút `-` / `+` lớn, thanh sticky dưới đáy hiện tổng số mẫu/số lượng + nút `"Xem & Gọi hàng"`).
- **Hướng dẫn cài đặt PWA:** Hiển thị banner/nút cài đặt nhẹ khi chưa ở `display-mode: standalone`:
  - Android Chrome: hỗ trợ `beforeinstallprompt` (nếu có) + hướng dẫn menu trình duyệt.
  - iOS Safari: hướng dẫn 2 bước *"Chạm nút Chia sẻ → Thêm vào Màn hình chính"*.
- **Tích hợp session hiện tại:** Vì chạy cùng origin và cùng cookie Supabase Auth, người dùng đăng nhập 1 lần ở `/login` và được redirect thẳng về `/apps/purchasing/mobile` nhờ `?next=` có sẵn trong `src/proxy.ts`.

---

## 14. Text Generator Architecture

`[ĐỀ XUẤT]` Đặt tại `src/lib/purchasing/text-generator/` — **100% pure TypeScript**, không phụ thuộc DOM hay DB, chạy được cả ở client (live preview tức thì) lẫn server (API & unit test bằng `node --test`).

### 14.1. Quy tắc nghiệp vụ chuẩn hóa
1. **Input:** Danh sách các dòng giỏ hàng đã enrich metadata: `{ groupCode, groupSortOrder, productId, productName, productSortOrder, variantId, sizeCode, sizeLabel, sizeSortOrder, quantity }`.
2. **Cộng dồn:** Các dòng có cùng `(groupCode, productId, variantId)` (hoặc cùng `groupCode + normalizedName + sizeCode`) được cộng dồn `quantity`. Bỏ qua dòng `quantity <= 0`.
3. **Gom nhóm 2 cấp:** `groupCode` → `sizeCode` → danh sách `(productName, quantity)`.
4. **Thứ tự sắp xếp xác định (deterministic):**
   - Nhóm: theo `groupSortOrder ASC`, sau đó `groupCode ASC`.
   - Kích thước trong nhóm: theo `sizeSortOrder ASC`, sau đó `sizeLabel ASC`.
   - Mẫu trong cùng kích thước: theo `productSortOrder ASC`, sau đó số tự nhiên (`"01"`, `"02"`, `"08"`, `"10"`) trước chữ, rồi `localeCompare("vi")` (kế thừa `maKey` từ `lib/bali.ts`).
5. **Định dạng đầu ra:**
   - Dòng tiêu đề nhóm: `{groupCode}` (viết hoa, vd `CCSILI`).
   - Dòng kích thước: `{sizeLabel}: {item1}, {item2}`
   - Định dạng từng mẫu:
     - `quantity === 1` → `{productName}` (không hiển thị `(1)`)
     - `quantity > 1` → `{productName} ({quantity})` (có 1 dấu cách trước ngoặc, đúng ví dụ `60x90: chó tai dài (2)`)
   - Giữa các nhóm ngăn cách bằng đúng **1 dòng trống** (`\n\n`).

### 14.2. Ví dụ kiểm chứng
- Input: `(CCSILI, chó tai dài, 60x90, 2)` + `(CCSILI, mèo vàng, 60x90, 1)` + `(BACAU, 08, 120x160, 1)`
- Output:
```text
BACAU
120x160: 08

CCSILI
60x90: chó tai dài (2), mèo vàng
```

---

## 15. Image Generator Architecture

`[ĐỀ XUẤT]` Đặt tại `src/lib/purchasing/image-generator/` (`server-only`, chạy trên Node.js runtime).

### 15.1. Pipeline xử lý
```mermaid
flowchart LR
    In["Cart Items\n(productId, variantId, qty)"] --> Agg["1. Aggregate by productId\nCộng dồn qty theo variantId\nSort theo sizeSortOrder"]
    Agg --> Label["2. Build sizeSummary\nDùng image_label\nVD: 40x60(3) + 60x90(2)"]
    Label --> Fetch["3. Download ảnh gốc\nSupabase Storage\n(concurrency = 4)"]
    Fetch --> SVG["4. Build SVG Overlay\nInter Black 900, 8% width\nTrắng + viền đen, căn giữa"]
    SVG --> Resvg["5. @resvg/resvg-js\nSVG -> PNG trong suốt"]
    Resvg --> Sharp["6. sharp composite\nrotate + flatten(#fff) + composite\n-> JPEG quality 90"]
```

### 15.2. Chi tiết kỹ thuật kế thừa & nâng cấp từ `tham-goi-hang`
- **Gom theo sản phẩm:** 1 `productId` (tương ứng 1 nhóm + 1 mẫu phân loại) = **đúng 1 file ảnh đầu ra**, kể cả khi đặt nhiều kích thước.
- **Định dạng chuỗi trên ảnh (`sizeSummary`):**
  - Với mỗi variant của sản phẩm (đã sort theo `sizeSortOrder`):
    - `qty === 1` → `{image_label}` (vd `60x90` hoặc `M2`)
    - `qty > 1` → `{image_label}({qty})` (không có dấu cách trước ngoặc, đúng ví dụ `60x90(2)` và `40x60(3) + 60x90(2)`)
  - Nối các kích thước bằng `" + "`.
  - **Không hardcode `SIZE_DISPLAY_MAP` global:** Mỗi nhóm tự định nghĩa `image_label` trong bảng `purchasing_group_sizes`. Nhóm mặc định để `image_label = size_label` (`60x90`); nhóm nào chủ dự án muốn rút gọn (`120x160` → `M2`) chỉ cần cấu hình trong DB.
- **Phong cách render giữ nguyên 100% từ `tham-goi-hang`:**
  - Font: `Inter Black` (`inter-black.ttf`, `font-weight="900"`), `loadSystemFonts: false`.
  - Cỡ chữ: `clamp(24, 200, Math.round(imgWidth * 0.08))`.
  - Viền: `stroke="black"`, `stroke-width = Math.max(3, Math.round(fontSize * 0.12))`, `fill="white"`, `paint-order="stroke fill"`.
  - Căn giữa theo cả chiều ngang (`x = imgWidth / 2`, `text-anchor="middle"`) và chiều dọc.
  - Tự động xuống dòng tại `" + "` khi vượt quá `usableWidth = imgWidth * 0.9` (bổ sung fallback giảm nhẹ `fontSize` nếu một dòng đơn vẫn dài hơn 90% chiều rộng ảnh).
  - Xuất `JPEG quality 90` (thêm `.rotate()` và `.flatten({ background: "#ffffff" })` trước khi encode JPEG).
- **Cấu hình Next.js 16 (`next.config.ts`) cho Phase 05:**
  ```ts
  serverExternalPackages: ["sharp", "@resvg/resvg-js"],
  outputFileTracingIncludes: {
    "/api/purchasing/render-images": ["./src/lib/purchasing/image-generator/fonts/**/*"],
  },
  ```
- **Giới hạn an toàn:**
  - `export const runtime = "nodejs";`
  - `export const maxDuration = 60;` *(điều chỉnh theo gói Vercel thực tế)*
  - Tối đa `10` ảnh/request (`MAX_RENDER_BATCH = 10`), concurrency nội bộ `4` để tránh spike RAM trên serverless container.

---

## 16. Zalo Sharing Strategy

`[ĐỀ XUẤT]` Đây là tính năng ưu tiên số 1 trên PWA Mobile. **Không dùng ZIP làm phương thức mặc định trên điện thoại và không phụ thuộc module Trợ lý Zalo AI.**

### 16.1. Đặc tính Web Share API đã khảo sát
- Yêu cầu **HTTPS** (production Vercel đáp ứng sẵn) và **transient user activation** (phải gọi `navigator.share()` ngay trong sự kiện chạm/click của người dùng).
- **Cạm bẫy lớn nhất trên iOS Safari:** Nếu bấm nút "Chia sẻ" rồi mới `await fetch("/api/purchasing/render-images")` mất 2–4 giây sau đó mới gọi `navigator.share()`, Safari sẽ hủy user activation và ném `NotAllowedError`.
- **Giới hạn nền tảng:**
  - **Android Chrome / Android PWA:** Giới hạn tối đa **10 files** và **50 MB** mỗi lần gọi `navigator.share()`.
  - **iOS Safari / iOS PWA (iOS 15.4+):** Không có giới hạn cứng 10 files (phụ thuộc RAM), **nhưng** truyền kèm `text`/`title` cùng `files` có thể khiến một số app nhận (messenger) bỏ qua file hoặc lỗi → **chỉ truyền `{ files }` thuần túy khi chia sẻ ảnh**.
- **`[CHƯA THỂ XÁC MINH]`:** Khả năng ứng dụng **Zalo trên Android và Zalo trên iOS** nhận đồng thời nhiều file JPEG qua System Share Sheet (ví dụ có nhận đủ 5–10 ảnh hay chỉ nhận ảnh đầu tiên, có lỗi khi chạy từ PWA standalone không) **chỉ có thể khẳng định sau khi kiểm thử trên thiết bị thật ở Phase 06/07**.

### 16.2. Luồng trải nghiệm 2 bước chuẩn (Đảm bảo User Activation 100%)

```mermaid
flowchart TD
    S1["1. Người dùng chọn sản phẩm, size, SL\nvà bấm 'Tạo đơn gọi hàng'"] --> S2["2. Client sinh Text ngay lập tức\n+ Gọi /api/purchasing/render-images theo lô\n+ Chuyển base64 -> File[] (image/jpeg) sẵn trong RAM"]
    S2 --> S3["3. Màn hình Kết quả gọi hàng"]
    S3 --> Copy["Nút 'Sao chép text'\nnavigator.clipboard.writeText()"]
    S3 --> ShareBtn["Nút chính 'Chia sẻ ảnh sang Zalo'\n(Gọi đồng bộ trong onClick, KHÔNG await network)"]
    ShareBtn --> Check{"navigator.canShare({ files })?"}
    Check -- "Có & <= batchSize" --> Multi["navigator.share({ files })\n-> Chọn Zalo -> Chọn người/nhóm -> Gửi"]
    Check -- "Có & > batchSize" --> Batch["Chế độ chia lô (VD 8 ảnh/lô)\nNút 'Gửi lô 1/2 (8 ảnh)' -> 'Gửi lô 2/2 (4 ảnh)'\nMỗi lô = 1 lần chạm"]
    Check -- "Không hỗ trợ multi-file" --> Single["Fallback 1: Nút 'Chia sẻ' trên từng ảnh\nnavigator.share({ files: [singleFile] })"]
    Single --> Save["Fallback 2: Nút 'Lưu ảnh về máy'\n(download blob / xem full ảnh để lưu)"]
```

### 16.3. Quy tắc thiết kế `src/lib/purchasing/share/`
- Tạo đối tượng `File` chuẩn: `new File([bytes], safeFileName, { type: "image/jpeg" })`.
- Luôn kiểm tra `navigator.canShare({ files: batch })` trước khi gọi `navigator.share({ files: batch })`.
- Truyền **chỉ `{ files }`**, không truyền `text` hay `title` kèm theo.
- Bắt `AbortError` nhẹ nhàng (người dùng tự đóng Share Sheet không báo lỗi đỏ).
- Cho phép cấu hình `batchSize` mặc định `8` ảnh/lô trên mobile (an toàn dưới trần 10 files của Android Chrome và nhẹ RAM trên iOS), đồng thời luôn hiển thị sẵn nút **"Chia sẻ ảnh này"** và **"Lưu ảnh"** trên từng card ảnh để fallback tức thì nếu Zalo trên máy người dùng không nhận nhiều ảnh một lúc.

---

## 17. Cấu trúc thư mục dự kiến

`[ĐỀ XUẤT]` Tuân thủ chặt chẽ cấu trúc hiện tại của `theo-doi-hang-ve`:

```text
supabase/migrations/
└── 00082_purchasing_foundation.sql              # 4 bảng purchasing_*, indexes, triggers, RLS, storage bucket/policies

public/
├── sw.js                                        # Service Worker tối giản (không cache API/auth)
└── icons/                                       # PWA icons (192x192, 512x512, maskable)

src/
├── app/
│   ├── manifest.ts                              # Web App Manifest (Next.js 16 convention)
│   ├── (authenticated)/
│   │   └── (purchasing)/
│   │       ├── layout.tsx                       # AppShell cho desktop / MobileShell cho /mobile
│   │       └── apps/purchasing/
│   │           ├── page.tsx                     # Tổng quan Purchasing
│   │           ├── groups/page.tsx              # Quản lý nhóm & kích thước mặc định
│   │           ├── catalog/page.tsx             # Quản lý mẫu phân loại & ảnh
│   │           ├── import/page.tsx              # Import hàng loạt từ thư mục
│   │           ├── call/page.tsx                # Màn hình gọi hàng Admin Web
│   │           └── mobile/page.tsx              # Màn hình PWA Mobile
│   └── api/purchasing/
│       ├── groups/route.ts
│       ├── groups/[groupId]/route.ts
│       ├── groups/[groupId]/sizes/route.ts
│       ├── products/route.ts
│       ├── products/[productId]/route.ts
│       ├── import/preview/route.ts
│       ├── import/upload/route.ts
│       ├── render-images/route.ts
│       └── assets/[productId]/route.ts          # Proxy / redirect Signed URL có auth
├── components/purchasing/
│   ├── admin/                                   # Bảng nhóm, form sản phẩm, import wizard, desktop call UI
│   ├── mobile/                                  # Mobile shell, bottom nav, product grid, size sheet, share sheet
│   └── shared/                                  # Cart summary, text preview, rendered image gallery
└── lib/purchasing/
    ├── types.ts                                 # Domain types & Zod schemas
    ├── config.ts                                # Feature flag PURCHASING_ENABLED, batch limits
    ├── catalog/
    │   ├── normalizers.ts                       # Kế thừa normalizeSize, normalizePattern, looseKey
    │   ├── queries.ts                           # Server queries (admin client)
    │   ├── mutations.ts                         # CRUD nhóm, sản phẩm, variant, storage upload
    │   └── import-parser.ts                     # Pure parser cho folder import & dedupe preview
    ├── cart/
    │   ├── cart.ts                              # Pure cart operations (add, setQty, remove, merge)
    │   └── storage.ts                           # Client localStorage draft per userId
    ├── text-generator/
    │   ├── generator.ts                         # Pure text generator (group -> size -> pattern)
    │   └── generator.test.ts                    # Unit tests
    ├── image-generator/
    │   ├── fonts/inter-black.ttf                # Font Inter Black (327 KB)
    │   ├── svg-overlay.ts                       # Pure SVG overlay builder + sizeSummary
    │   ├── renderer.ts                          # Server-only sharp + @resvg/resvg-js
    │   └── renderer.test.ts                     # Unit + render tests
    └── share/
        └── web-share.ts                         # Capability detection, batching, fallbacks
```

---

## 18. Rủi ro kỹ thuật và phương án xử lý

| # | Rủi ro | Mức độ | Phương án xử lý |
| --- | --- | :---: | --- |
| 1 | **Zalo Android/iOS không nhận nhiều file từ `navigator.share({ files })`** `[CHƯA THỂ XÁC MINH]` | Cao | Không cam kết multi-share trước khi test máy thật. Thiết kế sẵn chia batch (8 ảnh/lô), fallback chia sẻ từng ảnh, và fallback lưu từng ảnh về thư viện. |
| 2 | **Vượt giới hạn 4.5 MB payload của Vercel Serverless** khi render nhiều ảnh hoặc import nhiều file | Cao | Render ảnh tối đa `10` ảnh/request (client tự chia batch); ZIP tạo phía client bằng `jszip`; import hàng loạt upload tối đa `3` ảnh/request sau bước preview metadata. |
| 3 | **Mất User Activation trên iOS Safari** khi bấm chia sẻ | Cao | Tách luồng 2 bước bắt buộc: Bước 1 render & nạp sẵn `File[]`; Bước 2 chạm nút "Chia sẻ sang Zalo" gọi `navigator.share()` trực tiếp không `await` network. |
| 4 | **`@resvg/resvg-js` hoặc font `inter-black.ttf` thiếu trên Vercel Lambda** | Trung bình | Khai báo `serverExternalPackages: ["sharp", "@resvg/resvg-js"]` và `outputFileTracingIncludes` trong `next.config.ts`; kiểm chứng bằng build + smoke test trên preview deployment ở Phase 05. |
| 5 | **Timeout Serverless Function trên Vercel Hobby** khi render batch lớn | Trung bình | Giữ `MAX_RENDER_BATCH <= 10`, tải ảnh Storage song song (`concurrency = 4`), resize ảnh gốc max `1600px` lúc upload để thời gian render trung bình ~150–300ms/ảnh (~2–3s cho 10 ảnh). |
| 6 | **Ảnh PNG có alpha channel bị nền đen khi chuyển JPEG** | Thấp | Bắt buộc `.rotate().flatten({ background: "#ffffff" })` trước `.composite()` và `.jpeg({ quality: 90 })`. |
| 7 | **Service Worker cache nhầm dữ liệu nhạy cảm hoặc auth** | Cao | Whitelist nghiêm ngặt chỉ cache `/_next/static/*` và `/icons/*`; mọi `/api/*`, HTML/RSC đều network-only; `sw.js` có `Cache-Control: no-cache, no-store, must-revalidate`. |
| 8 | **Mất chế độ Standalone khi hết phiên đăng nhập trên PWA** | Trung bình | Đặt `manifest.scope = "/"` và `start_url = "/apps/purchasing/mobile"` để redirect sang `/login?next=/apps/purchasing/mobile` vẫn nằm trong scope PWA. |
| 9 | **Sai lệch quy tắc nhãn size giữa các nhóm (vd `120x160` vs `M2`)** | Trung bình | Không hardcode global `SIZE_DISPLAY_MAP`; lưu `size_label` và `image_label` trong DB theo từng nhóm/variant. |
| 10 | **Vỡ unit test `apps.test.ts` khi đổi quyền/trạng thái `purchasing`** | Thấp | Cập nhật đồng bộ `src/lib/apps/apps.test.ts` trong cùng phase kích hoạt App Registry. |

---

## 19. Roadmap chi tiết từng Phase

| Phase | Mục tiêu & Deliverables chính | Test Cases & Acceptance Criteria |
| --- | --- | --- |
| **Phase 01: Audit & Architecture** *(hiện tại)* | Hoàn thành `docs/purchasing/PHASE_01_AUDIT.md`, chưa sửa code nghiệp vụ, chưa chạy migration. | Chủ dự án review & phê duyệt kiến trúc và các câu hỏi mục 21. |
| **Phase 02: Database & Foundation** | Migration `00082_purchasing_foundation.sql` (4 bảng, indexes, triggers, RLS, bucket `purchasing-assets`); cập nhật `PERMISSIONS` (`purchasing:view/call/manage`, `app:purchasing: OPERATORS`), feature flag `PURCHASING_ENABLED`, `src/lib/purchasing/{types,config}.ts`, `catalog/normalizers.ts`. | Unit test permissions + normalizers; Integration test DB constraints, unique `group+normalized_name`, RLS chặn `viewer` và `anon`, `admin`/`staff` đọc được; `npm test` và `npm run build` xanh. |
| **Phase 03: Admin Catalog & Bulk Import** | API + UI `/apps/purchasing`, `/groups`, `/catalog`, `/import`; upload ảnh gốc + sinh thumbnail WebP; import hàng loạt từ thư mục có preview, phát hiện trùng, skip/overwrite, tiến độ theo lô. | Integration test CRUD nhóm/size/sản phẩm/variant + import preview/dedupe; kiểm tra `staff` bị chặn `403` trên mọi trang/API quản lý; upload & hiển thị ảnh thật qua Supabase Storage. |
| **Phase 04: Calling Engine (Cart + Text Generator)** | `src/lib/purchasing/cart/` + `text-generator/`; màn hình `/apps/purchasing/call` chọn sản phẩm/size/SL, chỉnh sửa/xóa, live preview text gọi hàng, copy text. | Unit test toàn diện quy tắc text (gom nhóm, gom size, cộng dồn, ẩn `(1)`, dấu phẩy, dòng trống, sắp xếp); cả `admin` và `staff` gọi hàng được. |
| **Phase 05: Image Engine** | Cài `sharp`, `@resvg/resvg-js`, `jszip`; đưa font `inter-black.ttf` + `image-generator/`; API `POST /api/purchasing/render-images`; tích hợp tải lẻ + tạo ZIP client-side trên `/apps/purchasing/call`; cấu hình `next.config.ts`. | Unit test `buildOverlaySVG` & `sizeSummary`; Integration test render JPEG thực tế (chữ trắng viền đen, gộp nhiều size lên 1 ảnh, PNG alpha không bị nền đen, giới hạn batch, xử lý `missing_source`); kiểm chứng build production trên Vercel. |
| **Phase 06: PWA & Zalo Sharing** | `src/app/manifest.ts`, `public/sw.js`, icons; Mobile Shell + `/apps/purchasing/mobile`; lưu nháp giỏ localStorage theo `userId`; luồng 2 bước sinh ảnh → `web-share.ts` (batch, single fallback, save fallback); hướng dẫn cài PWA. | Kiểm tra PWA installability (Lighthouse / DevTools); kiểm tra SW không cache `/api/*` hay auth; test thực tế trên **điện thoại Android (Chrome) và iPhone (Safari + PWA Standalone)** chia sẻ ảnh sang **Zalo** (1 ảnh, 3 ảnh, 12 ảnh). |
| **Phase 07: QA & Production** | E2E Playwright (`scripts/e2e/purchasing.ts`), tối ưu hiệu năng tải ảnh/render, kiểm thử bảo mật RBAC & Storage, bật `PURCHASING_ENABLED=true`, tài liệu vận hành & hướng dẫn nhân viên. | 100% `npm test`, `npm run lint`, `npm run build` pass; zero regression cho Accounting, Shopee, Zalo AI; hoàn tất checklist nghiệm thu thực tế với chủ dự án. |

---

## 20. Acceptance Criteria cho Phase 02 (Database & Foundation)

Phase 02 chỉ được coi là hoàn thành khi đạt đủ các tiêu chí sau:
1. **Migration sạch & đúng convention:** File `supabase/migrations/00082_purchasing_foundation.sql` chạy thành công trên local Supabase (`supabase db reset` / `push`), tạo đủ 4 bảng `purchasing_groups`, `purchasing_group_sizes`, `purchasing_products`, `purchasing_variants` và bucket private `purchasing-assets`.
2. **Không ảnh hưởng hệ thống cũ:** Bảng `products` kế toán và toàn bộ 81 migrations trước đó không bị sửa đổi; toàn bộ test cũ trong `npm test` vẫn pass 100%.
3. **RBAC chặt chẽ ở cả App & DB:**
   - `viewer` không thấy app `Gọi hàng` ở `/apps`, bị redirect `/forbidden` nếu vào trực tiếp `/apps/purchasing`, và bị RLS chặn khi query bảng `purchasing_*`.
   - `staff` có `app:purchasing`, `purchasing:view`, `purchasing:call`, nhưng **không có** `purchasing:manage`.
   - `admin` có đủ toàn bộ quyền.
4. **Feature flag an toàn:** Khi `PURCHASING_ENABLED` tắt (mặc định), module vẫn ẩn và không gây lỗi production; khi bật, App Hub hiển thị đúng card `Gọi hàng`.
5. **Unit & Integration Tests:** Có file `src/lib/purchasing/purchasing-foundation.test.ts` và `purchasing-foundation.integration.test.ts` chạy qua `npm test`, kiểm chứng normalizers, unique constraints, cascade/set-null FKs và RLS policies.

---

## 21. Những vấn đề còn cần chủ dự án xác nhận

Trước khi triển khai Phase 02, nhờ chủ dự án chốt 6 điểm sau:

1. **Danh sách nhóm ban đầu (22 nhóm vs repo cũ):**
   - Trong `tham-goi-hang/public/assets/bali-to/` thực tế có thư mục **`TG`** (5 ảnh) nhưng **không có thư mục `NOEL`**, và có thêm thư mục **`cuu-to`** (453 ảnh).
   - *Câu hỏi:* Danh sách nhóm khởi tạo có giữ đúng 22 nhóm theo đề bài (có `NOEL`, không có `TG`), hay bổ sung thêm `TG` và `CUU`?
2. **Quy tắc nhãn kích thước trên ảnh (`image_label`):**
   - Nhóm mới như `CCSILI` hiển thị nguyên kích thước (`60x90(2)`, `40x60(3) + 60x90(2)`).
   - *Câu hỏi:* Các nhóm thảm lớn như `BACAU`, `BALI`, `NT`... có cần giữ nhãn rút gọn như repo cũ (`120x160` → `M2`, `140x200` → `M4`, `160x230` → `M6`, `200x300` → `2M`, `80x200` → `80`) hay chuẩn hóa hiển thị `WxH` cho tất cả nhóm? *(Kiến trúc đề xuất hỗ trợ cả hai nhờ cột `image_label` theo từng nhóm.)*
3. **Quyền của `viewer`:**
   - Xác nhận phương án mặc định: `viewer` **không** được truy cập module Purchasing (ẩn card trên App Hub, chặn ở Server & RLS).
4. **Gói dịch vụ Vercel & Supabase hiện tại `[CHƯA THỂ XÁC MINH]`:**
   - Xác nhận dự án đang chạy Vercel Hobby hay Pro (để chốt `maxDuration` và kích thước batch render), và Supabase Free hay Pro (để biết dung lượng Storage khả dụng — bộ ảnh hiện tại ~333 MB nếu import toàn bộ cả `bali-to` + `cuu-to`, hoặc ~205 MB nếu chỉ `bali-to`, có thể giảm xuống ~40–70 MB nếu chuẩn hóa JPEG/WebP khi import).
5. **Tên hiển thị icon PWA trên màn hình chính điện thoại:**
   - Đề xuất `short_name: "Gọi hàng"`, mở thẳng `/apps/purchasing/mobile`. Chủ dự án có muốn tên khác không?
6. **Chính sách dữ liệu seed ở Phase 02:**
   - Có muốn Phase 02 seed sẵn 22 mã nhóm trống (chưa có sản phẩm) để sẵn sàng import ảnh ở Phase 03, hay để trống hoàn toàn cho Admin tự tạo?
