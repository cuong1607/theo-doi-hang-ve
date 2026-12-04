# PHASE 05 — REPORT: PURCHASING IMAGE ENGINE

> **Ngày hoàn thành:** 2026-12-04  
> **Branch phát triển:** `feature/purchasing-pwa`  
> **Trạng thái:** Hoàn thành Shared Image Engine (`sharp` + `@resvg/resvg-js` + `Inter Black`), lấy ảnh gốc từ Supabase Storage private bucket `purchasing-products`, endpoint binary `POST /api/purchasing/generate-images`, tích hợp trực tiếp vào UI Desktop & Mobile (xem trước, tải lẻ `.jpg`, tải ZIP trên Desktop, retry ảnh lỗi, chuẩn bị `File` objects sẵn sàng cho Phase 06 Web Share API). Đã chạy unit tests, integration tests, benchmark và Playwright E2E trên live dev server. Chưa triển khai Phase 06 (PWA & Zalo Sharing), chưa merge `master`, chưa apply production.

---

## 1. Executive Summary

Phase 05 tích hợp trực tiếp bộ sinh ảnh gọi hàng từ repository tham chiếu `tham-goi-hang` vào `theo-doi-hang-ve`, nâng cấp nguồn ảnh từ filesystem cục bộ sang **Supabase Storage private bucket (`purchasing-products`)** và gắn liền vào giao diện gọi hàng Phase 04 (Admin Web & Mobile):
- **Giữ nguyên 100% phong cách render của `tham-goi-hang`:** ảnh sản phẩm gốc, chữ trắng, viền đen dày 12%, font `Inter Black` (`weight 900`), căn giữa ảnh, cỡ chữ 8% chiều rộng (clamp `[24, 200]`), tự động xuống dòng tại `" + "`, xuất JPEG `quality: 90` — chữ nằm trực tiếp trong pixel của file JPEG.
- **Kiến trúc binary per-job + concurrency queue (`3`):** Tránh giới hạn payload JSON 4.5 MB của Vercel Serverless, bỏ hoàn toàn +33% overhead của base64, hiển thị tiến độ thực tế theo từng ảnh, retry từng ảnh lỗi và tạo sẵn đối tượng `File (image/jpeg)` cho Phase 06 Web Share API.
- **Playwright E2E thực tế PASS 7/7** trên cả Desktop (Admin) và Mobile 390px (Staff), xác nhận tải về file `.jpg` có header JPEG `FF D8 FF` hợp lệ, `0 console errors`, `0 network errors`.

---

## 2. Kết quả kiểm tra Phase 04 và Hotfix 04.1

- Toàn bộ 7 kịch bản Playwright E2E của Phase 04 & Hotfix 04.1 (tăng/giảm `+`/`-`, nhập số trực tiếp, từ chối số thập phân, chọn nhiều size độc lập, cộng dồn trùng, chuyển nhóm không mất giỏ, khôi phục nháp `localStorage`, sinh text) tiếp tục **PASS 100%**, không làm tái phát bug Phase 04.1.

---

## 3. Commit SHA của repository tham chiếu

- Repository: `https://github.com/cuong1607/tham-goi-hang` (branch `main`, đọc read-only, không chỉnh sửa).
- **Commit SHA:** `be61558` (`update 3`).

---

## 4. Danh sách file và hàm renderer đã tái sử dụng

| Nguồn trong `tham-goi-hang` (`be61558`) | Đích trong `theo-doi-hang-ve` | Mức độ tái sử dụng |
| --- | --- | --- |
| `fonts/inter-black.ttf` (327,260 bytes) | `src/lib/purchasing/image-generator/fonts/inter-black.ttf` | Sao chép nguyên bản 100% |
| `lib/bali-image/renderer.ts` → `escapeXml()`, `buildOverlaySVG()` | `src/lib/purchasing/image-generator/overlay.ts` | Kế thừa nguyên công thức font 8%, stroke 12%, `paint-order="stroke fill"`, căn giữa, wrap tại `" + "` |
| `lib/bali-image/renderer.ts` → `renderSvgToPng()`, `renderImage()` | `src/lib/purchasing/image-generator/renderer.ts` | Kế thừa pipeline `Resvg` + `sharp().composite().jpeg({ quality: 90 })` |
| `lib/bali-image/normalizers.ts` → `buildSizeSummary()` | `src/lib/purchasing/image-generator/index.ts` | Kế thừa format `60x90(2)`, `40x60(3) + 60x90(2)` nhưng bỏ hardcode `M2`/`M4` toàn cục |
| `app/api/bali-to-images/generate/route.ts` → logic `JSZip` | `src/lib/purchasing/image-generator/client-files.ts` | Chuyển `JSZip` sang client-side (Desktop) để tránh phình payload serverless |

---

## 5. Những thay đổi so với renderer cũ

1. **Nguồn ảnh từ Supabase Storage (`source-image.ts`):** Bỏ `findSourceImage()` đọc filesystem theo tên file; thay bằng tải `Buffer` từ private bucket `purchasing-products` theo `imagePath` đã xác minh trong DB (`originals/{group_id}/{product_id}.*`).
2. **Xử lý EXIF & PNG alpha:** Thêm `.rotate()` và `.flatten({ background: "#ffffff" })` trước `.composite()` và `.jpeg({ quality: 90 })` để ảnh PNG có kênh alpha không bị nền đen và ảnh chụp điện thoại không bị xoay ngược.
3. **Chống tràn ảnh khi nội dung cực dài (`overlay.ts`):** Giữ nguyên công thức cũ cho mọi trường hợp bình thường; chỉ thu nhỏ nhẹ `fontSize` (xuống tối thiểu 4% width, `>= 18px`) nếu một dòng đơn vẫn vượt quá 90% chiều rộng hoặc tổng chiều cao chữ vượt 85% chiều cao ảnh.
4. **Không ghi file font ra `process.cwd()` (`font-loader.ts`):** Đọc trực tiếp từ bundle `src/lib/purchasing/image-generator/fonts/inter-black.ttf` (đóng gói qua `outputFileTracingIncludes` trong `next.config.ts`) và guard `import.meta.dirname` cho Turbopack.
5. **Không hardcode quy đổi size `M2`/`M4`/`M6` toàn cục:** Dùng `displaySize` theo cấu hình danh mục từng nhóm/mẫu.

---

## 6. Dependencies mới

- `@resvg/resvg-js` — render SVG overlay sang PNG buffer bằng WASM/native không phụ thuộc system fonts (tương thích Vercel).
- `jszip` — tạo file `.zip` phía client trên Desktop từ các JPEG `Blob` đã render.
- `sharp` (`^0.35.4`) — đã khai báo từ Phase 03, dùng chung một bộ xử lý ảnh duy nhất.
- `next.config.ts`: cập nhật `serverExternalPackages: ["sharp", "@resvg/resvg-js"]` và `outputFileTracingIncludes` cho `/api/purchasing/generate-images`.

---

## 7. Kiến trúc Image Engine (`src/lib/purchasing/image-generator/`)

```text
src/lib/purchasing/image-generator/
├── fonts/inter-black.ttf        # Font Inter Black (327 KB) từ tham-goi-hang
├── overlay.ts                   # Pure: escapeXml, buildOverlayLayout, buildOverlaySVG, buildSafeOutputFileName
├── font-loader.ts               # Server-only: resolve & cache đường dẫn inter-black.ttf (Turbopack-safe)
├── source-image.ts              # Server-only: tải ảnh gốc từ private bucket purchasing-products + phân loại lỗi
├── renderer.ts                  # Server-only: renderSvgToPng (@resvg/resvg-js) + renderCallImage (sharp)
├── index.ts                     # Pure: aggregateCallItemsForImages, buildImageSizeSummary, PublicImageJobSummary
├── client-files.ts              # Client: RenderedImageAsset (Blob + File + objectUrl), download lẻ, Desktop ZIP, Phase 06 File[]
├── image-generator.test.ts      # Pure unit tests
└── image-generator.integration.test.ts # Integration tests + benchmark trên Sharp/Resvg/Supabase local
```

---

## 8. Storage Source Image Architecture

- Truy xuất duy nhất từ private bucket `purchasing-products` bằng `createAdminClient()` phía server (`loadVerifiedOriginalImage`).
- Kiểm tra nghiêm ngặt regex `^originals/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$` — chặn hoàn toàn path traversal, URL ngoài (SSRF) và thumbnail.
- Không chỉnh sửa hay ghi đè ảnh gốc (đã kiểm chứng bằng `Buffer.compare` trong integration test).
- Phân biệt rõ mã lỗi: `missing_image`, `storage_not_found`, `storage_forbidden`, `corrupt_image`, `unsupported_format`, `image_too_large`, `font_error`, `render_error`. Không bao giờ sinh ảnh trắng/ảnh giả khi thiếu ảnh gốc.

---

## 9. Image Job Contract

- Kế thừa nguyên vẹn `NormalizedCallSnapshot` từ Phase 04 (`resolveAndGenerateCall` trong `calling-engine/server.ts`).
- 1 `productId` = 1 `AggregatedCallItem` = 1 ảnh JPEG đầu ra.
- Tổng số lượng của `imageJobs` luôn khớp tuyệt đối với `Cart`, `NormalizedCallSnapshot` và `Text Generator`.

---

## 10. Size Summary Formatter

- `quantity === 1` → `40x60` (không hiện `(1)`).
- `quantity > 1` → `60x90(2)`.
- Nhiều size trên cùng mẫu → `40x60(3) + 50x70 + 60x90(2)` (sắp xếp bằng `compareSizeValues` đồng bộ 100% với Text Generator).
- Tôn trọng `displaySize` đã cấu hình theo nhóm; không tự động đổi `120x160 → M2` cho nhóm khác.

---

## 11. API Contract thực tế

### `POST /api/purchasing/generate-images` (`runtime = "nodejs"`, `maxDuration = 30`)
- **Quyền:** `purchasing:call` (`admin`, `staff` đang active).
- **Request JSON (giới hạn `16 KB`):**
  ```json
  {
    "productId": "uuid",
    "items": [{ "productId": "uuid", "variantId": "uuid", "quantity": 2 }],
    "expectedSizeSummary": "60x90(2)"
  }
  ```
- **Xác minh phía server:** Tự truy vấn lại `resolveAndGenerateCall()` từ Supabase DB (không tin `imagePath`, `sizeSummary`, `productName` hay `groupCode` từ client); nếu `expectedSizeSummary` lệch với dữ liệu mới nhất → trả `409 snapshot_out_of_sync`.
- **Response `200 OK`:** Trả trực tiếp **raw binary `image/jpeg`** kèm `Cache-Control: private, no-store`, `Content-Disposition` hỗ trợ UTF-8 và headers metadata (`X-Purchasing-Product-Id`, `X-Purchasing-File-Name`, `X-Purchasing-Size-Summary`, `X-Purchasing-Width`, `X-Purchasing-Height`).
- **Lý do chọn Binary Single-Job Response:** Loại bỏ hoàn toàn +33% dung lượng base64 và nguy cơ vượt trần 4.5 MB JSON response của Vercel Serverless khi gọi 30–50 ảnh, không tạo file rác trên Storage tạm, hỗ trợ tiến độ & retry từng ảnh, và client nhận thẳng `Blob` để tạo `File (image/jpeg)` cho Phase 06.

---

## 12. Cơ chế render batch

- Client (`call-workspace.tsx`) chạy hàng đợi giới hạn **`IMAGE_RENDER_CONCURRENCY = 3`** request song song sau khi text đã hiển thị ngay.
- Dùng `AbortController`: nếu người dùng sửa giỏ, bấm "Tạo lượt mới" hoặc đóng trang, toàn bộ request đang chạy lập tức bị hủy để không hiển thị ảnh cũ.

---

## 13. File Lifecycle

- Ảnh gọi hàng không lưu vĩnh viễn trên DB hay Storage (không tạo file tồn đọng vô hạn).
- Client giữ `RenderedImageAsset` (`blob`, `file`, `objectUrl`) trong bộ nhớ của lượt gọi hàng hiện tại và tự gọi `revokeRenderedImageAssets()` mỗi khi retry, sửa giỏ, tạo lượt mới hoặc unmount component.
- Tên file giữ dấu tiếng Việt hợp lệ qua `buildSafeOutputFileName()` (vd `CCSILI_chó tai dài.jpg`), loại bỏ ký tự đặc biệt/path traversal và tự chống trùng tên khi đóng gói ZIP.

---

## 14. Download Architecture

- **Desktop (`/apps/purchasing/call`):** Xem trước ảnh thực tế + lightbox phóng to, tải từng ảnh `.jpg`, chọn nhiều ảnh bằng checkbox và bấm **Tải ZIP (N ảnh)** (ghép ZIP phía client bằng `jszip`).
- **Mobile (`/apps/purchasing/mobile`):** Xem trước ảnh thực tế + tải từng ảnh `.jpg` riêng lẻ; không ép tải ZIP và không tự động kích hoạt hàng loạt download.

---

## 15. Chuẩn bị Web Share API (Phase 06)

- Mỗi ảnh render xong đã được đóng gói sẵn trong `RenderedImageAsset.file` là đối tượng **`File` thực tế (`new File([jpegBlob], fileName, { type: "image/jpeg" })`)** và helper `getShareableImageFiles(assets)` trong `src/lib/purchasing/image-generator/client-files.ts`.
- Sẵn sàng để Phase 06 gọi đồng bộ `navigator.canShare({ files })` / `navigator.share({ files })` ngay trong sự kiện chạm của người dùng (đảm bảo user activation trên iOS Safari và Android Chrome) mà không cần render lại ảnh.

---

## 16. Authentication và RBAC

- Tái sử dụng hoàn toàn `authorizePurchasingApi("purchasing:call")` (Admin & Staff active được sinh ảnh; `viewer`, `anon`, `inactive` bị từ chối `401`/`403`; khi `PURCHASING_ENABLED=false` trả `404`).
- `Cache-Control: private, no-store` trên mọi response ảnh đã render.

---

## 17. Danh sách file đã thay đổi / thêm mới

### Chỉnh sửa (Modified)
- `package.json`, `package-lock.json` — thêm `@resvg/resvg-js`, `jszip` và đăng ký tests Phase 05
- `next.config.ts` — thêm `@resvg/resvg-js` vào `serverExternalPackages` & `outputFileTracingIncludes` cho font
- `src/lib/purchasing/image-generator/index.ts` — dùng `buildSafeOutputFileName()` giữ dấu tiếng Việt
- `src/components/purchasing/calling/cart-and-result-panel.tsx` — thay placeholder bằng `RenderedImagesSection`
- `src/components/purchasing/calling/call-workspace.tsx` — tích hợp hàng đợi render ảnh concurrency = 3, `AbortController`, retry & cleanup `objectUrl`
- `scripts/e2e/purchasing-call.ts` — mở rộng Playwright E2E kiểm tra render ảnh JPEG thật & xác minh file tải về

### Tạo mới (Added)
- `src/lib/purchasing/image-generator/fonts/inter-black.ttf`
- `src/lib/purchasing/image-generator/overlay.ts`
- `src/lib/purchasing/image-generator/font-loader.ts`
- `src/lib/purchasing/image-generator/source-image.ts`
- `src/lib/purchasing/image-generator/renderer.ts`
- `src/lib/purchasing/image-generator/client-files.ts`
- `src/lib/purchasing/image-generator/image-generator.test.ts`
- `src/lib/purchasing/image-generator/image-generator.integration.test.ts`
- `src/app/api/purchasing/generate-images/route.ts`
- `src/components/purchasing/calling/rendered-images-section.tsx`
- `docs/purchasing/PHASE_05_REPORT.md`

---

## 18. Migrations bổ sung

**Không cần migration mới trong Phase 05.** Tái sử dụng hoàn toàn schema và Storage bucket `purchasing-products` từ Phase 02.

---

## 19. Kết quả Benchmark thực tế

Chạy trên môi trường local Windows (Node.js v24.16.0, `sharp 0.35.4`, `@resvg/resvg-js`, ảnh `800×800`, `concurrency = 3`, overlay `"40x60(3) + 60x90(2)"`):

| Số lượng ảnh | Tổng thời gian render | Trung bình / ảnh | Dung lượng trung bình | Lỗi |
| ---: | ---: | ---: | ---: | ---: |
| **1 ảnh** | `107 ms` | `107 ms` | ~28 KB *(ảnh màu phẳng test; ảnh sản phẩm thật ~100–250 KB)* | 0 |
| **5 ảnh** | `512 ms` | `102 ms` | ~28 KB | 0 |
| **10 ảnh** | `1,104 ms` | `110 ms` | ~28 KB | 0 |
| **30 ảnh** | `1,739 ms` | `58 ms` | ~28 KB | 0 |

*(Với kiến trúc binary single-job `concurrency = 3`, mỗi request chỉ tốn ~100–300 ms trên server bao gồm cả tải ảnh từ Storage, nên kể cả lượt 50 ảnh cũng hoàn tất trong vài giây mà không bao giờ đụng giới hạn timeout hay payload 4.5 MB của Vercel.)*

---

## 20. Kết quả từng test đã chạy

| Hạng mục | Lệnh thực tế | Kết quả |
| --- | --- | --- |
| **Image Engine Integration + Benchmark** | `node --env-file=.env.local --test src/lib/purchasing/image-generator/image-generator.integration.test.ts` | **PASS — 3/3 tests passed** |
| **Full Purchasing + Auth + App Shell Unit & Integration Tests** | 12 test files (`purchasing-foundation`, `catalog`, `calling-engine`, `image-generator`, `auth`, `apps`) | **PASS — 68/68 tests passed (0 fail)** |
| **Playwright E2E (Desktop Admin + Mobile 390px Staff + Live JPEG render & `.jpg` download)** | `node --env-file=.env.local scripts/e2e/purchasing-call.ts http://localhost:3000` | **PASS — 7/7 tests passed**, `Console errors: []`, `Network errors: []` |
| **TypeScript Type Check** | `npx tsc --noEmit` | **PASS — 0 errors** |
| **ESLint** | `npm run lint` | **PASS — 0 errors** (1 pre-existing warning ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`) |
| **Production Build (`npm run build`)** | Chưa chạy đè trong lúc `next dev` của bạn đang giữ `.next/` trên port 3000 | **CHƯA CHẠY** (khuyến nghị tắt `next dev` và chạy `npm run build` để kiểm tra production bundle trước khi deploy) |

---

## 21. So sánh renderer cũ (`tham-goi-hang`) và mới

- **Giống 100% về hình học & kiểu chữ:** cùng font `inter-black.ttf` (`weight 900`), cùng cỡ chữ `clamp(24, 200, round(w * 0.08))` (`64px` trên ảnh `800×800`), cùng viền đen `round(64 * 0.12) = 8px`, cùng `paint-order="stroke fill"`, cùng căn giữa X/Y, cùng logic xuống dòng tại `" + "` (`"40x60(3) + 60x90(2)"` trên `800×800` tự xuống 2 dòng cân đối `40x60(3)` và `60x90(2)`), cùng JPEG `quality: 90`.
- **Cải tiến kỹ thuật:** ảnh PNG trong suốt được flatten nền trắng (tránh nền đen), ảnh có EXIF orientation được tự xoay chuẩn, và chỉ thu nhỏ chữ khi 1 dòng đơn vượt quá 90% chiều rộng ảnh.

---

## 22. Screenshot giao diện kết quả

Đã xác minh trực tiếp giao diện kết quả, ảnh preview `blob:` và download `.jpg` thật bằng Playwright E2E trên cả Desktop (`1280×850`) và Mobile (`390×844`) với `0` lỗi console/network (chưa xuất file ảnh screenshot tĩnh vào repo).

---

## 23. Các lỗi và hạn chế còn tồn tại

1. **Bug phát hiện & đã sửa ngay trong Phase 05:** `import.meta.dirname` trả `undefined` trong Next.js Turbopack dev server tại `font-loader.ts` gây HTTP 500 trên `/api/purchasing/generate-images`; đã guard `typeof import.meta.dirname === "string"` và xác minh Playwright E2E PASS 7/7.
2. **Production build (`npm run build`):** chưa chạy đè vì `next dev` đang chạy trên port 3000.
3. **Chia sẻ trực tiếp sang Zalo (Web Share API) & PWA:** sẽ triển khai ở Phase 06.

---

## 24. Hướng dẫn kiểm thử thủ công

1. Mở `http://localhost:3000/apps/purchasing/call` (Desktop) hoặc `/apps/purchasing/mobile` (Mobile), bấm **Ctrl + Shift + R**.
2. Chọn 1–3 mẫu sản phẩm có nhiều kích thước → bấm **Thêm vào giỏ** → bấm **Gọi hàng**.
3. Xác nhận:
   - Text gọi hàng hiện ngay lập tức và sao chép được.
   - Khu vực **Ảnh gọi hàng** chạy tiến độ và hiển thị ảnh preview đã chèn chữ trắng viền đen trực tiếp trên ảnh gốc.
   - Bấm kính lúp để xem ảnh phóng to, bấm **Tải ảnh (.jpg)** mở trên Windows Photos kiểm tra chữ nằm trực tiếp trong file ảnh.
   - Trên Desktop, bấm **Tải ZIP** giải nén kiểm tra đủ ảnh và đúng tên tiếng Việt.
   - Sửa số lượng trong giỏ → xác nhận kết quả & ảnh cũ bị xóa sạch để tránh nhầm lẫn.

---

## 25. Acceptance Checklist Phase 05

- [x] Kế thừa trực tiếp renderer (`sharp` + `@resvg/resvg-js` + `inter-black.ttf`) từ `tham-goi-hang` (`be61558`).
- [x] Lấy ảnh gốc từ private bucket `purchasing-products` trên Supabase Storage theo `productId`, không thay đổi ảnh gốc.
- [x] Text và ảnh dùng chung `NormalizedCallSnapshot`, 1 mẫu = 1 ảnh, nhiều size gộp đúng (`40x60(3) + 60x90(2)`), SL=1 không có ngoặc.
- [x] Giữ nguyên phong cách chữ trắng viền đen, JPEG quality 90, chữ nằm trực tiếp trong pixel JPEG.
- [x] API binary `POST /api/purchasing/generate-images` (Node.js runtime, xác minh lại DB + snapshot sync, `Cache-Control: private, no-store`).
- [x] Tích hợp trực tiếp vào UI Desktop & Mobile: xem trước, tải lẻ `.jpg`, tải ZIP (Desktop), retry ảnh lỗi, hủy render cũ khi sửa giỏ.
- [x] Chuẩn bị sẵn `File (image/jpeg)` objects trong `client-files.ts` cho Phase 06 Web Share API.
- [x] 68/68 unit/integration tests, 7/7 Playwright E2E, `tsc --noEmit`, `npm run lint` PASS.
- [x] Không tái phát bug Phase 04.1, không merge `master`, không deploy/apply production, chưa triển khai Phase 06.

---

## 26. Contract và hướng dẫn tích hợp Phase 06 (PWA & Zalo Sharing)

Phase 06 chỉ cần tiêu thụ trực tiếp `RenderedImageAsset` đã có sẵn từ Phase 05:
- **Lấy danh sách `File[]` sẵn sàng chia sẻ:** `getShareableImageFiles(readyAssets)` trong `src/lib/purchasing/image-generator/client-files.ts` (mỗi phần tử là `File` với `type: "image/jpeg"` và tên file hợp lệ, đã nạp sẵn trong RAM → gọi `navigator.share({ files })` **đồng bộ ngay trong `onClick`** mà không mất user activation trên iOS Safari!).
- **Chia lô cho Android Chrome (trần 10 file):** dùng sẵn `splitIntoShareBatches(files, 8)` trong `src/lib/purchasing/share/index.ts`.
- **Gắn nút "Chia sẻ sang Zalo"** trực tiếp vào `src/components/purchasing/calling/rendered-images-section.tsx` (kèm fallback chia sẻ từng ảnh & nút `Tải ảnh (.jpg)` đã có sẵn).
