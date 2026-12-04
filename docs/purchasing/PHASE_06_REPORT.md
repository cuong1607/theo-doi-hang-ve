# PHASE 06 — PURCHASING PWA & ZALO SHARING REPORT

**Repository:** `theo-doi-hang-ve`  
**Branch:** `feature/purchasing-pwa`  
**Ngày hoàn thành:** 2026-12-04  
**Trạng thái tổng quan:** Đã hoàn tất triển khai và kiểm thử tự động toàn bộ phạm vi Phase 06 (Mobile Shell, PWA Manifest + Icons + Scoped Service Worker, Web Share API & Batch Sharing, Unit/Integration/Playwright E2E, tài liệu hướng dẫn). **Cần chủ dự án kiểm thử trực tiếp trên điện thoại Android & iPhone thật với ứng dụng Zalo qua HTTPS** trước khi chốt nghiệm thu Phase 06.

---

## 1. Tóm tắt mục tiêu Phase 06

Hoàn thiện trải nghiệm gọi hàng trên điện thoại (`/apps/purchasing/mobile`), cài đặt ứng dụng PWA lên màn hình chính, và chia sẻ trực tiếp file ảnh JPEG gọi hàng sang Zalo qua Web Share API (hỗ trợ ảnh lẻ, chọn nhiều ảnh, và chia đợt 5/10/15/20 ảnh/đợt mà không ép tải ZIP).

## 2. Xác nhận trạng thái các Phase trước & Git

- Phase 01, 02, 03, 04, 04.1, 05 đã hoàn tất và ổn định trên branch `feature/purchasing-pwa`.
- Không ghi đè thay đổi chưa commit của người dùng; không merge `master`; không chỉnh sửa repo `tham-goi-hang`; không chạy migration production hay deploy production.

## 3. Kiến trúc Route Group & Mobile Shell (P6.02)

Tách `src/app/(authenticated)/(purchasing)/` thành 2 nested route group giữ nguyên 100% URL:
- `(desktop)/layout.tsx`: giữ nguyên `<AppShell app="purchasing">` cho toàn bộ trang Admin Web (`/apps/purchasing`, `/groups`, `/catalog`, `/import`, `/call`).
- `(mobile)/layout.tsx`: dùng `<PurchasingMobileShell>` riêng cho `/apps/purchasing/mobile`:
  - Kiểm tra đầy đủ `canAccessApp(user.role, "purchasing")` và `isPurchasingEnabled()` tương đương `AppShell`.
  - **Không render** desktop sidebar (`DomainSidebar`) hay desktop header (`ShellHeader`) trên mobile.
  - Export `metadata` (`manifest`, `appleWebApp`, `icons`) và `viewport` (`viewportFit: "cover"`, `themeColor: "#a82450"`).
  - Đảm bảo toàn bộ invariant trong `src/lib/apps/apps.test.ts` (16/16 tests) tiếp tục PASS 100%.

## 4. Giao diện Mobile-First & Bottom Navigation (P6.02, P6.12)

Cập nhật `src/components/purchasing/calling/call-workspace.tsx` cho `mode="mobile"`:
- Compact sticky header với logo thương hiệu + nút chuyển nhanh sang giỏ khi có sản phẩm.
- **Bottom Navigation cố định 3 tab** (`env(safe-area-inset-bottom)`, touch target ≥ 48–56px):
  1. **Danh mục**: tìm kiếm, lọc size, thanh cuộn ngang nhóm sản phẩm, lưới 2 cột, Load More.
  2. **Giỏ gọi hàng**: hiển thị badge tổng số lượng; toàn bộ giỏ, kết quả text, ảnh gọi hàng và bảng chia sẻ Zalo hiển thị trực tiếp toàn màn hình (thay thế modal chật hẹp của Phase 04).
  3. **Cá nhân**: thông tin tài khoản (`displayName`, `email`, badge vai trò), thẻ hướng dẫn/cài đặt PWA (`PwaInstallCard`), link chuyển App Hub & Quản trị (chỉ hiện với `purchasing:manage`), nút **Đăng xuất** an toàn.

## 5. PWA Manifest (P6.03)

- File: `public/apps/purchasing/manifest.webmanifest`
- Cấu hình:
  - `id`: `"/apps/purchasing/mobile"`
  - `name`: `"CONGTRANGBEDDING - Gọi hàng"`
  - `short_name`: `"Gọi hàng"`
  - `start_url`: `"/apps/purchasing/mobile"`
  - `scope`: `"/apps/purchasing/"`
  - `display`: `"standalone"`
  - `lang`: `"vi"`
  - `theme_color`: `"#a82450"`, `background_color`: `"#ffffff"`
- Header trong `next.config.ts`: `Content-Type: application/manifest+json; charset=utf-8`.

## 6. Bộ Icon PWA (P6.03)

Sinh từ `src/app/icon.png` bằng `sharp` tại `public/icons/purchasing/`:
- `icon-192.png` (192×192, `purpose: "any"`)
- `icon-512.png` (512×512, `purpose: "any"`)
- `icon-512-maskable.png` (512×512 với safe-zone padding 384×384 trên nền `#fff5f6`, `purpose: "maskable"`)
- `apple-touch-icon-180.png` (180×180 cho iOS Safari)

## 7. Scoped Service Worker & Cache Safety (P6.04)

- File: `public/apps/purchasing/sw.js`
- Scope đăng ký: `/apps/purchasing/` với `updateViaCache: "none"` (không ảnh hưởng module Kế toán, Shopee, Zalo AI, hoặc `/login`).
- Headers trong `next.config.ts`:
  - `Content-Type: application/javascript; charset=utf-8`
  - `Cache-Control: no-cache, no-store, must-revalidate`
  - `Service-Worker-Allowed: /apps/purchasing/`
  - `X-Content-Type-Options: nosniff`
- Quy tắc an toàn bắt buộc trong SW:
  - Cache name theo phiên bản riêng `purchasing-pwa-v1`; `activate` chỉ xóa cache cũ có prefix `purchasing-pwa-`.
  - Pre-cache duy nhất 4 asset tĩnh công khai: `/apps/purchasing/offline.html` và 3 file icon.
  - **Không bao giờ cache**: `/api/*`, `/login`, `/account-disabled`, `/forbidden`, request có header `rsc` / `next-router-state-tree` / `authorization`, ảnh private, ảnh gọi hàng, hay bất kỳ response nào chứa `Set-Cookie`, `Cache-Control: private`, `Cache-Control: no-store`.
  - Navigation tới `/apps/purchasing/*` luôn **network-only**; chỉ trả `/apps/purchasing/offline.html` (tĩnh, không có dữ liệu người dùng) khi mất mạng hoàn toàn.
  - Không tự động `skipWaiting()` + ép reload trang đang gọi hàng/chia sẻ.

## 8. Bảo vệ Proxy & Auth cho PWA Assets (P6.05)

- Cập nhật `PUBLIC_PATHS` trong `src/proxy.ts` cho phép truy cập không cần phiên đăng nhập đối với đúng 3 file tĩnh không chứa dữ liệu nhạy cảm:
  - `/apps/purchasing/manifest.webmanifest`
  - `/apps/purchasing/sw.js`
  - `/apps/purchasing/offline.html`
- Giữ nguyên bảo vệ tuyệt đối:
  - `/apps/purchasing/mobile` khi chưa đăng nhập → redirect `/login?next=%2Fapps%2Fpurchasing%2Fmobile` và quay lại đúng `/apps/purchasing/mobile` sau khi đăng nhập.
  - Toàn bộ `/api/purchasing/*` và trang quản trị giữ nguyên RBAC (`admin`, `staff`, chặn `viewer`).

## 9. Trải nghiệm Offline & Mạng yếu (P6.05)

- `public/apps/purchasing/offline.html`: trang thông báo mất mạng tiếng Việt với nút **Thử tải lại**, không chứa dữ liệu cá nhân.
- `PurchasingPwaRuntime`: lắng nghe `online`/`offline` hiển thị thanh cảnh báo ngay khi rớt mạng và tự ẩn khi có mạng lại.

## 10. Hướng dẫn cài đặt PWA (Android / iPhone / In-app Browser) (P6.06)

- File: `src/components/purchasing/mobile/pwa-runtime.tsx`
- Tự động ẩn hướng dẫn cài đặt khi `display-mode: standalone` hoặc `navigator.standalone === true`.
- Android Chrome: bắt sự kiện `beforeinstallprompt`, hiển thị banner và nút **Cài đặt** trong tab **Cá nhân**.
- iPhone Safari: hiển thị hướng dẫn 4 bước tiếng Việt (Chia sẻ → Thêm vào Màn hình chính).
- Trình duyệt nội bộ (Zalo / Facebook / Messenger / Line / Instagram WebView): hiển thị lưu ý khuyên mở bằng Chrome hoặc Safari.

## 11. Shared Web Share Utility (P6.08, P6.09)

- File: `src/lib/purchasing/share/index.ts`
- Các hàm chính:
  - `isSecureShareContext(env?)`
  - `canShareFiles(files, env?)` (bọc `try/catch` an toàn)
  - `detectShareSupport(sampleFiles?, env?)` → `"multi-file" | "single-file" | "download-only"` + giải thích tiếng Việt.
  - `shareFiles(files, options?, env?)`:
    - Chia sẻ thuần `File[]` (`image/jpeg`), không gửi URL, không tự đính kèm `text` mặc định để Zalo nhận ảnh sạch.
    - Khóa single-flight chống bấm đúp (`in-progress`).
    - Phân loại rõ: `handed-off`, `cancelled-or-unavailable` (`AbortError`), `user-activation-required` (`NotAllowedError`), `in-progress` (`InvalidStateError`), `invalid-data` (`DataError` / rỗng), `unsupported`, `failed`.
    - **Không bao giờ tự tuyên bố “đã gửi sang Zalo thành công”** — chỉ báo “Đã chuyển N ảnh sang hộp thoại chia sẻ. Hãy kiểm tra trong Zalo để chắc chắn tin nhắn đã gửi.”

## 12. Batch Sharing Engine (P6.10, P6.11)

- `SHARE_BATCH_SIZE_OPTIONS = [5, 10, 15, 20]` (mặc định `10`).
- `splitIntoShareBatches(items, batchSize)`: giữ nguyên thứ tự ảnh, đánh số `startNumber..endNumber` (ví dụ `Ảnh 1–10`), không trùng, không thiếu.
- Mỗi đợt có nút **Chia sẻ đợt này** độc lập (gọi đồng bộ ngay trong click handler để bảo toàn user activation trên mobile), trạng thái riêng (`Chưa chia sẻ`, `Đang mở chia sẻ`, `Đã chuyển sang chia sẻ`, `Đã hủy / đóng`, `Không hỗ trợ`, `Thất bại`), nút **Chia sẻ lại đợt này**, và checkbox **Tôi đã gửi đợt này** do người dùng tự xác nhận.

## 13. Tích hợp UI Chia sẻ Ảnh & Fallback (P6.12, P6.13)

- File: `src/components/purchasing/calling/rendered-images-section.tsx`
- Hỗ trợ chọn nhiều ảnh trên cả Mobile và Desktop (mặc định chọn tất cả ảnh đã sinh xong; có nút Chọn tất cả / Bỏ chọn tất cả; hiển thị số lượng ảnh + tổng dung lượng KB/MB).
- Nút chính **Chia sẻ ảnh (N)** (tự động chuyển sang chế độ chia đợt khi số ảnh > `batchSize`), nút **Chia sẻ** lẻ trên từng ảnh và trong modal phóng to.
- Cảnh báo rõ khi có ảnh sinh lỗi một phần (partial success).
- Fallback rõ ràng bằng tiếng Việt khi trình duyệt không hỗ trợ Web Share file + nút **Lưu (.jpg)** cho từng ảnh.
- Desktop giữ nguyên tải lẻ `.jpg` và tải `.zip`.

## 14. Đăng xuất an toàn & Quản lý bộ nhớ (P6.07, P6.14)

- Khi bấm **Đăng xuất** ở tab **Cá nhân**:
  1. Hủy toàn bộ render đang chạy (`AbortController`) và `URL.revokeObjectURL()` toàn bộ ảnh đã sinh trong RAM.
  2. Xóa giỏ nháp cục bộ (`clearAllPurchasingDrafts()`).
  3. Gọi Server Action `logout()` hiện có của hệ thống để hủy phiên Supabase và điều hướng về `/login`.

## 15. Kiểm thử tự động đã thực thi (P6.16, P6.17, P6.18, P6.20)

| Hạng mục | Lệnh chạy | Kết quả |
|---|---|---|
| Unit tests (App Shell + Permissions + Purchasing Foundation/Catalog/Calling/Image/Share) | `node --env-file=.env.local --test --test-concurrency=1 src/lib/apps/apps.test.ts src/lib/auth/permissions.test.ts src/lib/purchasing/purchasing-foundation.test.ts src/lib/purchasing/catalog/catalog.test.ts src/lib/purchasing/calling-engine/calling-engine.test.ts src/lib/purchasing/image-generator/image-generator.test.ts src/lib/purchasing/share/share.test.ts` | **PASS (51/51)** |
| Integration tests (DB + RLS + Storage + Calling + Image Render + Benchmark) | `node --env-file=.env.local --test --test-concurrency=1 src/lib/purchasing/*.integration.test.ts src/lib/purchasing/*/*.integration.test.ts` | **PASS (11/11)** |
| Phase 06 PWA & Mobile E2E (Playwright) | `node --env-file=.env.local scripts/e2e/purchasing-pwa.ts http://localhost:3000` | **PASS (5/5)** |
| Phase 04–05 Calling & Image E2E Regression (Playwright) | `node --env-file=.env.local scripts/e2e/purchasing-call.ts http://localhost:3000` | **PASS (7/7, 0 console/network errors)** |
| TypeScript | `npx next typegen; npx tsc --noEmit` | **PASS (0 errors)** |
| ESLint | `npm run lint` | **PASS (0 errors; 1 cảnh báo có sẵn ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`)** |

## 16. Chi tiết kịch bản Unit Test Web Share & Batch (P6.16, P6.17)

`src/lib/purchasing/share/share.test.ts` (8 test cases PASS):
- Kiểm tra `isSecureShareContext`, `detectShareSupport` (HTTP insecure, không có API, single-file, multi-file, `canShare` throw exception).
- Kiểm tra `canShareFiles` với mảng rỗng, HTTP, thiếu API, throw.
- Kiểm tra `shareFiles` chỉ truyền `File[]` (không `text`, không `url`), trả `handed-off`, không khẳng định “đã gửi sang Zalo thành công”.
- Kiểm tra đủ lỗi: `AbortError`, `NotAllowedError`, `InvalidStateError`, `DataError`, lỗi không xác định, mảng rỗng, không hỗ trợ.
- Kiểm tra single-flight guard chặn double-tap khi hộp thoại đang mở và nhả khóa sau khi xong.
- Kiểm tra `splitIntoShareBatches` cho 1, 5, 10, 15, 20, 35, 50, 100 ảnh trên đủ mức 5/10/15/20: bảo toàn thứ tự, không trùng, không thiếu.
- Kiểm tra tĩnh manifest JSON, tồn tại 4 icon PNG, `offline.html`, và các quy tắc không cache private/API/Set-Cookie trong `sw.js`.

## 17. Chi tiết kịch bản Playwright E2E Phase 06 (P6.20)

`scripts/e2e/purchasing-pwa.ts` (5/5 PASS trên `http://localhost:3000`):
1. Manifest (200 JSON), `sw.js` (200 JS, không phải HTML `/login`), `offline.html` (200), 4 icon PNG (200), và `/apps/purchasing/mobile` chưa đăng nhập redirect đúng `/login?next=...`.
2. Tài khoản `viewer` bị chặn → `/forbidden`.
3. Tài khoản `staff` vào `/apps/purchasing/mobile`: render `PurchasingMobileShell`, 0 desktop sidebar, hiển thị đủ 3 tab bottom nav, `<link rel="manifest">` đúng đường dẫn, **0px horizontal overflow** ở cả 4 kích thước màn hình `320px / 375px / 390px / 430px`, 0 console errors.
4. Luồng đầy đủ Staff Mobile: chọn mẫu → `+2` số lượng → thêm vào giỏ → tab Giỏ gọi hàng → bấm Gọi hàng → sinh xong ảnh JPEG → bấm Chia sẻ ảnh (mock `navigator.share` xác nhận nhận đúng `File[]` MIME `image/jpeg`, không đính kèm `text`, phản hồi `handed-off` trung thực; mô phỏng `AbortError` phản hồi đúng) → tab Cá nhân (không thấy link quản trị) → Đăng xuất → về `/login`.
5. Tài khoản `admin` trên Mobile thấy link **Quản trị danh mục Gọi hàng** và badge **Quản trị viên**.

## 18. Danh sách hạng mục CHƯA thể kiểm thử từ môi trường dev (BẮT BUỘC test máy thật)

Các kiểm thử dưới đây **không thể chạy trên môi trường dev máy tính** và cần chủ dự án kiểm tra trực tiếp trên điện thoại thật qua HTTPS (Vercel Preview hoặc Cloudflare Tunnel):

- [ ] **Android thật (Chrome) + Zalo:**
  - Cài đặt PWA từ banner/menu Chrome lên màn hình chính, mở chế độ `standalone`.
  - Chia sẻ 1 ảnh, 5 ảnh, 10 ảnh trực tiếp sang Zalo (cá nhân & nhóm): ảnh hiển thị đúng hình + chữ size/SL, không vỡ chữ, không mất ảnh.
  - Chia sẻ đơn > 15–20 ảnh bằng chế độ chia đợt (Đợt 1, Đợt 2...): mỗi đợt mở hộp thoại chia sẻ mượt, không bị treo.
  - Bấm hủy ở hộp thoại chia sẻ / Zalo → app báo “Đã hủy” và cho chia sẻ lại bình thường.
- [ ] **iPhone thật (Safari) + Zalo:**
  - Cài đặt PWA qua *Share → Add to Home Screen*, mở chế độ `standalone`, kiểm tra safe-area tai thỏ / home indicator.
  - Chia sẻ 1 ảnh và nhiều ảnh (3, 5, 10 ảnh) sang Zalo trên iOS Safari và trong PWA standalone.
  - Kiểm tra giới hạn thực tế của iOS + Zalo với số lượng ảnh/đợt (điều chỉnh chọn đợt 5 hoặc 10 nếu Zalo iOS giới hạn).
- [ ] **Mở link trong trình duyệt nội bộ Zalo / Facebook:**
  - Kiểm tra thông báo hướng dẫn mở bằng Chrome / Safari hiển thị rõ ràng.
- [ ] **Kiểm thử mất mạng (Airplane mode):**
  - Mở ứng dụng khi tắt mạng → hiển thị trang `offline.html` tiếng Việt và banner mất mạng khi đang dùng.

## 19. Danh sách file tạo mới / chỉnh sửa trong Phase 06

**Tạo mới:**
- `public/icons/purchasing/icon-192.png`
- `public/icons/purchasing/icon-512.png`
- `public/icons/purchasing/icon-512-maskable.png`
- `public/icons/purchasing/apple-touch-icon-180.png`
- `public/apps/purchasing/manifest.webmanifest`
- `public/apps/purchasing/offline.html`
- `public/apps/purchasing/sw.js`
- `src/components/purchasing/mobile/pwa-runtime.tsx`
- `src/components/purchasing/mobile/mobile-shell.tsx`
- `src/app/(authenticated)/(purchasing)/(desktop)/layout.tsx`
- `src/app/(authenticated)/(purchasing)/(mobile)/layout.tsx`
- `src/lib/purchasing/share/share.test.ts`
- `scripts/e2e/purchasing-pwa.ts`
- `docs/purchasing/PWA_USER_GUIDE.md`
- `docs/purchasing/PHASE_06_REPORT.md`

**Chỉnh sửa / di chuyển route group:**
- `src/proxy.ts` (thêm 3 đường dẫn tĩnh PWA vào `PUBLIC_PATHS`)
- `next.config.ts` (thêm `headers()` cho `sw.js` và `manifest.webmanifest`)
- `src/lib/purchasing/share/index.ts` (hoàn thiện Web Share API & Batch Sharing utility)
- `src/components/purchasing/calling/rendered-images-section.tsx` (tích hợp chọn nhiều ảnh, chia sẻ lẻ/nhiều/theo đợt, fallback)
- `src/components/purchasing/calling/call-workspace.tsx` (Mobile-first 3-tab bottom nav, Cá nhân, Đăng xuất an toàn)
- `src/app/(authenticated)/(purchasing)/layout.tsx` + chuyển các page sang `(desktop)/apps/purchasing/*` và `(mobile)/apps/purchasing/mobile/page.tsx`
- `package.json` (đăng ký `share.test.ts` vào script `test`)

## 20. Không ảnh hưởng các module hiện hữu

- Module Kế toán, Shopee, Zalo AI, System và App Hub không bị ảnh hưởng (SW giới hạn tuyệt đối trong `/apps/purchasing/`, 16/16 test `apps.test.ts` PASS, 6/6 test `permissions.test.ts` PASS).
- Không tạo thêm bảng DB, không thay đổi schema, không tự xây hệ thống Auth mới.

## 21. Khuyến nghị bước tiếp theo

1. Chủ dự án triển khai lên môi trường Preview HTTPS (hoặc mở tunnel HTTPS) và chạy checklist mục 18 trên điện thoại Android + iPhone thật với ứng dụng Zalo.
2. Sau khi xác nhận trải nghiệm chia sẻ Zalo trên máy thật đạt yêu cầu, có thể chuyển sang Phase 07 (Hardening, Performance, UAT & Rollout) theo kế hoạch.
