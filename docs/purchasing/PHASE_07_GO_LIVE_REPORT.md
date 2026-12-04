# PHASE 07 — QA, PRODUCTION READINESS & GO-LIVE REPORT

**Repository:** `theo-doi-hang-ve`  
**Branch:** `feature/purchasing-pwa`  
**Release Candidate:** sau commit `c10b2d1` + các bản hoàn thiện Phase 07  
**Ngày lập báo cáo:** 2026-12-04  
**Trạng thái Go-Live Gate:** **CONDITIONAL GO (Đạt 100% kiểm thử tự động & Production Build 0 lỗi / 0 cảnh báo; còn 2 cổng xác nhận cuối từ chủ dự án trước khi bật rộng rãi trên Production: (1) Audit & Backfill dữ liệu Production theo quy trình an toàn, (2) Xác nhận chia sẻ ảnh thật sang ứng dụng Zalo trên 1 máy Android thật + 1 máy iPhone thật qua HTTPS Preview/Production).**

---

## 1. Tóm tắt Full Source Code Audit (P7.01 & P7.05)

| Hạng mục kiểm tra | Kết quả | Hành động đã thực hiện trong Phase 07 |
|---|---|---|
| Dead code | Phát hiện 1 file không còn dùng (`src/components/purchasing/foundation-placeholder.tsx` từ Phase 02) | **Đã xóa** |
| Turbopack dynamic tracing (`font-loader.ts`, P7.05) | `npm run build` ban đầu báo **2 cảnh báo** `Dynamic filesystem access causes tracing of the whole project` tại `fs.existsSync` dòng 24 & 36 | **Đã sửa** bằng `/*turbopackIgnore: true*/` (font đã được đóng gói qua `outputFileTracingIncludes` trong `next.config.ts`). Chạy lại `npm run build`: **0 cảnh báo, 0 lỗi**. |
| Client / Server import boundary | Kiểm tra tự động toàn bộ `src/components/purchasing/**` | **PASS**: 0 client component import `sharp`, `@resvg/resvg-js`, `font-loader`, hay `supabase/admin` |
| Structured Logging & Error Hygiene (P7.17) | Các route Calling / Image / Sync chưa có structured log JSON thống nhất; `/api/purchasing/generate` từng trả `err.message` thô ở 500 | **Đã tạo** `src/lib/purchasing/logger.ts` (JSON single-line có `correlationId`, `route`, `category`, `errorCode`, `durationMs`, `jobCount`, `successCount`, `failureCount`, không log mật khẩu/token/service key) và gắn vào `/api/purchasing/generate`, `/api/purchasing/generate-images`, `/api/purchasing/groups/[groupId]/sync-sizes`. Chuẩn hóa thông báo lỗi tiếng Việt an toàn. |
| Hardcoded groups / sizes | Kiểm tra toàn bộ Calling Engine, Image Engine, Backfill | **PASS**: Không hardcode 7 size ARAP hay quy đổi M2/M4; toàn bộ đọc từ Supabase DB. |

---

## 2. Database & Storage Integrity Audit (P7.02 & P7.03)

Chi tiết đầy đủ tại `docs/purchasing/CATALOG_INTEGRITY_REPORT.md`.
- **Môi trường Local Supabase (đã chạy `audit-catalog-integrity.ts`):**
  - 22 nhóm, 50 sản phẩm (10 `inherit`, 40 `custom`), 190 biến thể (0 inactive, 0 orphan).
  - Bucket `purchasing-products` tồn tại và ở trạng thái **Private (`public = false`)**.
  - 50 ảnh gốc + 50 thumbnails (49.10 MB), **0 ảnh hỏng, 0 đường dẫn gãy, 0 file mồ côi, 0 bất thường**.
- **Môi trường Production:** *NOT EXECUTED từ máy dev* (để tuân thủ nguyên tắc an toàn production). Chủ dự án chạy read-only bằng lệnh `node --env-file=.env.production.local scripts/purchasing/audit-catalog-integrity.ts`.

---

## 3. Kết quả Kiểm thử Tự động (P7.04–P7.14, P7.19)

| Suite / Hạng mục | Lệnh thực thi | Kết quả |
|---|---|---|
| Full Unit + Integration + QA + Security + Benchmark (App Shell, Auth/Role/Permissions, Purchasing Foundation, Catalog, Size Sync, Calling Engine, Image Engine, Web Share, Phase 07 QA) | `node --env-file=.env.local --test --test-concurrency=1 ...` (15 file test) | **PASS (74/74)** |
| Playwright E2E — Hotfix 04.1 + Calling + Image JPEG Download (Desktop & Mobile Staff) | `scripts/e2e/purchasing-call.ts` | **PASS (7/7, 0 console/network errors)** |
| Playwright E2E — PWA Manifest/SW/Icons, Mobile Shell, 320–430px Responsive, Web Share Mock, Logout, Viewer Blocked | `scripts/e2e/purchasing-pwa.ts` | **PASS (5/5)** |
| Playwright E2E — Hotfix 06.2 Group Sync Dialog, ARAP-02 7/7 sizes giống hệt Desktop & PWA, `160x230` SL 3 sinh text & JPEG | `scripts/e2e/purchasing-group-sync.ts` | **PASS (3/3)** |
| TypeScript | `npx tsc --noEmit` | **PASS (0 errors)** |
| ESLint | `npm run lint` | **PASS (0 errors; 1 warning có sẵn ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`)** |
| **Next.js Production Build** (P7.05, P7.15) | `npm run build` (Next.js 16.3.5 Turbopack) | **PASS (0 errors, 0 Turbopack warnings)** |
| **Next.js Production Server (`next start`) Header Check** | `npx next start -p 3010` kiểm tra `/login`, `manifest.webmanifest`, `sw.js`, `offline.html`, `icon-192.png` | **PASS (5/5 HTTP 200 đúng Content-Type & `Service-Worker-Allowed: /apps/purchasing/`)** |

*(Ghi chú minh bạch: Do `.env.production.local` trong workspace trỏ tới Supabase production `qjaopxeuftpsrcvrevyo.supabase.co`, bundle build lấy `NEXT_PUBLIC_SUPABASE_URL` từ `.env.production.local`; do đó không chạy kịch bản E2E ghi dữ liệu lên server port 3010 để tuyệt đối bảo vệ dữ liệu production. Toàn bộ 15/15 E2E test có ghi/đọc DB được chạy trên local Supabase `127.0.0.1:55321`.)*

---

## 4. Kết quả Benchmark Hiệu năng Thực tế (P7.14)

Đo trực tiếp trên máy dev qua `src/lib/purchasing/phase07-qa.test.ts` (không dùng số liệu giả):

### Calling Engine (Aggregate + Normalize + Text + Image Jobs)
| Số dòng variants | Số mẫu (ảnh) | Độ dài text | Thời gian xử lý |
|---:|---:|---:|---:|
| 10 | 4 | 224 ký tự | **0.34 ms** |
| 50 | 17 | 903 ký tự | **0.37 ms** |
| 100 | 34 | 1,513 ký tự | **0.47 ms** |
| 300 | 100 | 3,953 ký tự | **2.45 ms** |

### Image Engine (Sharp + `@resvg/resvg-js`, ảnh nguồn 800×800, concurrency = 3)
| Số lượng ảnh | Tổng thời gian | Trung bình / ảnh | P95 latency | Dung lượng TB |
|---:|---:|---:|---:|---:|
| 1 ảnh | **49 ms** | 48 ms | 48 ms | 30 KB |
| 5 ảnh | **204 ms** | 96 ms | 120 ms | 30 KB |
| 10 ảnh | **420 ms** | 111 ms | 133 ms | 30 KB |
| 30 ảnh | **1,198 ms** | 114 ms | 158 ms | 30 KB |
| 50 ảnh | **1,880 ms** | 110 ms | 172 ms | 30 KB |

---

## 5. Bảo mật (P7.13) & Hồi quy các module cũ (P7.19)

- **RBAC:** `admin` toàn quyền Purchasing; `staff` chỉ `purchasing:view` + `purchasing:call`; `viewer` và `anon` bị chặn hoàn toàn ở cả Proxy, Page, API, RLS và Storage (đã kiểm chứng bằng `permissions.test.ts`, `apps.test.ts`, `purchasing-foundation.integration.test.ts`, `purchasing-pwa.ts`).
- **Validation & Injection:** Zod chặn số lượng âm/0/thập phân/>999/UUID giả; `buildSafeOutputFileName` loại bỏ `../`, `/`, `\`; `escapeXml` vô hiệu hóa SVG/XML injection; `safeNextPath` chặn open redirect; `cartDraftStorageKey` phân tách theo `userId`; toàn bộ API trả `Cache-Control: private, no-store`.
- **Regression:** 16/16 test `apps.test.ts`, 6/6 test `permissions.test.ts`, 3/3 test `role.test.ts` PASS — xác nhận không ảnh hưởng Kế toán, Hàng về, Hóa đơn, Công nợ, Shopee, Zalo AI, App Hub và Login.

---

## 6. Bug Triage (P7.21)

- **P0 — Blocker:** **0** (đã khắc phục toàn bộ, bao gồm cảnh báo Turbopack project-wide tracing ở `font-loader.ts`).
- **P1 — High:** **0** (còn hạng mục xác nhận máy thật Android/iPhone + Zalo bên dưới).
- **P2 / P3 Backlog (không chặn Go-Live):**
  - 1 cảnh báo ESLint có sẵn ngoài phạm vi Purchasing tại `scripts/zalo-personal/_demo-seed.ts:38`.
  - Bổ sung chụp screenshot thật vào tài liệu hướng dẫn sau khi Go-live trên Production.

---

## 7. Hạng mục NOT VERIFIED (Cần Chủ dự án xác nhận trước khi bật rộng rãi)

| Hạng mục | Trạng thái | Hướng dẫn xác nhận |
|---|---|---|
| **Vercel Preview Verification (P7.16)** | **NOT VERIFIED** (môi trường dev không có quyền deploy Vercel) | Push branch `feature/purchasing-pwa` → mở Preview URL → kiểm tra `/apps/purchasing/*` (login, gọi hàng, sinh ảnh, manifest, SW). |
| **Android thật (Chrome + PWA) chia sẻ ảnh sang Zalo (P7.12)** | **NOT VERIFIED** | Mở Preview/Production HTTPS trên Android Chrome → cài PWA → gọi hàng → chia sẻ 1 ảnh, 5 ảnh, và chia đợt >10 ảnh vào nhóm test Zalo. |
| **iPhone thật (Safari + PWA) chia sẻ ảnh sang Zalo (P7.12)** | **NOT VERIFIED** | Mở Preview/Production HTTPS trên iPhone Safari → Thêm vào Màn hình chính → gọi hàng → chia sẻ 1 ảnh & nhiều ảnh vào nhóm test Zalo (hoặc dùng fallback Lưu ảnh nếu iOS giới hạn). |
| **Production DB Audit + Migration `00084` + Backfill ARAP** | **NOT EXECUTED** | Thực hiện theo mục 14 của `PHASE_06_2_HOTFIX_REPORT.md` và `PRODUCTION_ROLLBACK_RUNBOOK.md`. |

---

## 8. Bộ tài liệu bàn giao Go-Live (P7.18, P7.20)

- Báo cáo toàn vẹn danh mục & Storage: `docs/purchasing/CATALOG_INTEGRITY_REPORT.md`
- Sổ tay Backup & Rollback Production: `docs/purchasing/PRODUCTION_ROLLBACK_RUNBOOK.md`
- Hướng dẫn sử dụng cho Admin: `docs/purchasing/ADMIN_USER_GUIDE.md`
- Hướng dẫn sử dụng PWA cho Nhân viên: `docs/purchasing/PWA_USER_GUIDE.md`
- Báo cáo QA & Go-Live tổng thể: `docs/purchasing/PHASE_07_GO_LIVE_REPORT.md`
- Báo cáo hỗ trợ sản phẩm không có kích thước (Phase 07.1): `docs/purchasing/PHASE_07_1_SIZELESS_PRODUCTS_REPORT.md`

### Cập nhật Acceptance Criteria (Phase 07.1 — Sản phẩm không có kích thước)
- [x] Sản phẩm chế độ `size_mode = 'none'` cho phép nhập trực tiếp số lượng, thêm vào giỏ, cộng dồn, giỏ hỗn hợp (có size + không size) trên cả Desktop và PWA.
- [x] Server từ chối `variantId: null` đối với sản phẩm có size (kể cả khi toàn bộ variants đang bị ẩn).
- [x] Text Generator định dạng `BEP\n01 (3), 02` (không `null`/`N/A`/`Freesize`/dấu `:` thừa) và gom dòng không size ngay dưới các dòng có size trong cùng nhóm.
- [x] Image Generator xuất JPEG sạch không chèn chữ khi `quantity = 1` và chèn `(N)` khi `quantity > 1`; tải lẻ, ZIP và Web Share hoạt động đồng nhất.
- [x] Group Size Synchronization không tự phát sinh size cho sản phẩm `none`.
