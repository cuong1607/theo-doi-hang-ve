# PHASE 04.1 — HOTFIX REPORT: QUANTITY & CART

> **Ngày hoàn thành:** 2026-12-04  
> **Branch:** `feature/purchasing-pwa`  
> **Trạng thái:** Đã debug trực tiếp trên source code + Playwright live browser (`http://localhost:3000`), áp dụng hotfix cho Quantity Selector, Cart Input và Draft Hydration Race Condition, bổ sung Playwright E2E regression suite và xác minh pass toàn bộ kịch bản Desktop (Admin) & Mobile (Staff).

---

## 1. Bug Description

Sau khi triển khai Phase 04, người dùng báo lỗi tại giao diện gọi hàng (`/apps/purchasing/call` và `/apps/purchasing/mobile`):
- Bấm nút tăng số lượng (`+`) nhưng số lượng không tăng ổn định / bị mất lượt hoặc không thấy số rõ.
- Nhập trực tiếp số lượng trong giỏ bị kẹt khi xóa ký tự (`Backspace`).
- Nguy cơ giỏ bị ghi đè số lượng mới bằng dữ liệu nháp cũ khi vừa mở trang và thao tác nhanh.

---

## 2. Các bước tái hiện bug

1. Chạy `npm run dev` trên `http://localhost:3000` với `PURCHASING_ENABLED=true` và Supabase local (`127.0.0.1:55321`).
2. Đăng nhập bằng tài khoản `admin` hoặc `staff` → mở `/apps/purchasing/call` và `/apps/purchasing/mobile`.
3. Chạm một mẫu sản phẩm đang hoạt động (vd `CCSILI` hoặc `ARAP`) → mở `VariantPickerDialog`.
4. Kiểm thử:
   - Bấm nhanh nút `+` liên tục nhiều lần (`Promise.all([click, click, click])`).
   - Nhập số trực tiếp và nhập giá trị không hợp lệ (`2.5`, `-1`).
   - Thêm vào giỏ, sửa số lượng trực tiếp trong giỏ bằng `Backspace` + gõ số mới.
   - Refresh trang và bấm `+` trong lúc `POST /api/purchasing/cart/validate` đang chạy.

---

## 3. Root Cause thực tế

Qua kiểm tra toàn bộ luồng `Product Card → VariantPickerDialog → Quantity State → Add to Cart → Cart Engine → Draft Validation`, phát hiện **4 nguyên nhân gốc trong code Phase 04**:

1. **Stale closure khi bấm `+` / `-` liên tục (`variant-picker-dialog.tsx`):**
   - Nút `+` và `-` gọi `setQty(v.id, qty + 1)` và `setQty(v.id, qty - 1)` sử dụng biến `qty` chụp từ render closure thay vì functional state updater (`prev => (prev[id] ?? 0) + 1`), dẫn đến mất lượt cập nhật khi bấm nhanh liên tiếp.
2. **Input `type="number"` trên chiều rộng hẹp `w-16` kết hợp `value={qty === 0 ? "" : String(qty)}` (`variant-picker-dialog.tsx`):**
   - Trên Chrome/Edge desktop, `<input type="number">` hiển thị mũi tên spinner nội bộ chiếm ~20px cùng padding `px-2.5`, làm hẹp vùng hiển thị số và dễ gây hiểu nhầm giá trị rỗng vs `0` hoặc hành vi không nhất quán khi gõ dấu `-` / `.`.
   - Tính `totalSelected` theo `Object.values(quantities)` thay vì lọc trực tiếp từ `activeVariants`.
3. **Kẹt nhập số trực tiếp trong Giỏ hàng (`cart-and-result-panel.tsx`):**
   - Ô số lượng trong giỏ dùng `parseInt(e.target.value, 10)` và bỏ qua khi `NaN` → người dùng không thể bấm `Backspace` xóa số cũ để nhập số mới.
4. **Race condition giữa Draft Validation và thao tác người dùng (`call-workspace.tsx`):**
   - Khi khôi phục nháp `localStorage`, `setCart(saved)` ghi đè toàn bộ state và khi `POST /api/purchasing/cart/validate` trả về, `refreshedByKey.get(...)` **ghi đè cả `quantity` cũ từ `saved`** lên item mà người dùng vừa bấm tăng số lượng.

---

## 4. File và dòng code gây lỗi

- `src/components/purchasing/calling/variant-picker-dialog.tsx` (dòng 47–75, 164, 169–187)
- `src/components/purchasing/calling/cart-and-result-panel.tsx` (dòng 248–277)
- `src/components/purchasing/calling/call-workspace.tsx` (dòng 98–137)

---

## 5. Phương án Hotfix

1. **`VariantPickerDialog` (`variant-picker-dialog.tsx`):**
   - Chuyển sang `incrementQuantity(variantId)` và `decrementQuantity(variantId)` dùng **functional state updater** (`setQuantities(prev => ...)`), kết hợp `e.stopPropagation()`.
   - Chuyển ô số lượng sang `type="text" inputMode="numeric" pattern="[0-9]*"` với `value={String(qty)}` và `onFocus={(e) => e.currentTarget.select()}`: hiển thị rõ `0`, `1`, `2`, `3` không bị spinner che, gõ số mới mượt mà, từ chối mọi ký tự không phải số nguyên dương (âm, thập phân, chữ).
   - Tính `selectedItems` và `canAddToCart = selectedItems.length > 0` trực tiếp từ `activeVariants`.
   - Chỉ reset `quantities` và đóng dialog khi `onAddItems(selectedItems)` trả về thành công; nếu lỗi giữ nguyên số lượng để thử lại.
2. **`CartAndResultPanel` (`cart-and-result-panel.tsx`):**
   - Chuyển ô nhập số lượng trong giỏ sang `type="text" inputMode="numeric"` kết hợp state `editingQty` tạm theo dòng, cho phép `Backspace` và gõ trực tiếp số mới thoải mái, tự đồng bộ lại khi bấm `+`/`-` hoặc `onBlur`.
3. **`PurchasingCallWorkspace` (`call-workspace.tsx`):**
   - Khi khôi phục nháp: dùng functional updater `setCart(prev => prev.length > 0 ? addItems(saved, prev) : saved)`.
   - Khi `POST /api/purchasing/cart/validate` trả về: chỉ cập nhật metadata hiển thị từ DB và **luôn giữ nguyên `quantity: item.quantity` hiện tại của người dùng** (`{ ...refreshed, quantity: item.quantity }`), chấm dứt hoàn toàn việc ghi đè ngược số lượng.

---

## 6. Danh sách file đã sửa / thêm mới

### Chỉnh sửa (Modified)
- `src/components/purchasing/calling/variant-picker-dialog.tsx`
- `src/components/purchasing/calling/cart-and-result-panel.tsx`
- `src/components/purchasing/calling/call-workspace.tsx`

### Tạo mới (Added)
- `scripts/e2e/purchasing-call.ts` — Playwright E2E regression suite cho Phase 04 & 04.1 (Desktop Admin + Mobile 390px Staff)
- `docs/purchasing/PHASE_04_1_HOTFIX_REPORT.md`

---

## 7. Kết quả trước và sau khi sửa

| Hạng mục | Trước hotfix | Sau hotfix |
| --- | --- | --- |
| Bấm nhanh `+` 3 lần liên tiếp | Có thể mất lượt do closure `qty + 1` | Tăng chính xác `0 → 3` (`Promise.all([click, click, click])` PASS) |
| Hiển thị ô số lượng trong Dialog | `type="number"` bị spinner chiếm chỗ, hiện rỗng khi `0` | `type="text" inputMode="numeric"`, hiện rõ `0`, chọn toàn bộ khi focus |
| Nhập số trực tiếp trong Giỏ | Không xóa được bằng `Backspace` | Xóa & gõ trực tiếp mượt mà, từ chối số âm/thập phân |
| Khôi phục nháp + thao tác nhanh | `/cart/validate` có thể ghi đè lại `quantity` cũ | Luôn giữ `quantity` mới nhất của người dùng |

---

## 8. Regression Tests đã bổ sung & thực thi

| Hạng mục | Lệnh chạy thực tế | Kết quả |
| --- | --- | --- |
| **Playwright E2E (`purchasing-call.ts`)** | `node --env-file=.env.local scripts/e2e/purchasing-call.ts http://localhost:3000` | **PASS — 7/7 tests passed**, `Console errors: []`, `Network errors: []` |
| **Purchasing + Auth + App Shell Unit & Integration Tests** | `node --env-file=.env.local --test --test-concurrency=1 src/lib/purchasing/purchasing-foundation.test.ts src/lib/purchasing/catalog/catalog.test.ts src/lib/purchasing/calling-engine/calling-engine.test.ts src/lib/auth/permissions.test.ts src/lib/auth/role.test.ts src/lib/apps/apps.test.ts src/lib/purchasing/calling-engine/calling-engine.integration.test.ts` | **PASS — 44/44 tests passed (0 fail)** |
| **TypeScript Type Check** | `npx tsc --noEmit` | **PASS — 0 errors** |
| **ESLint** | `npm run lint` | **PASS — 0 errors** (1 pre-existing warning ngoài phạm vi tại `scripts/zalo-personal/_demo-seed.ts`) |
| **Production Build (`npm run build`)** | Không chạy đè trong lúc `next dev` của người dùng đang giữ `.next/` trên port 3000 | **CHƯA CHẠY LẠI SAU HOTFIX** (TypeScript + ESLint + dev server compile đều PASS; người dùng có thể tắt `next dev` và chạy `npm run build` nếu cần) |

---

## 9. Kết quả kiểm thử Desktop (`/apps/purchasing/call`, `1280×850`, Admin)

- **Test 01:** Bấm `+` 3 lần liên tiếp (`0 → 3`), bấm `-` (`3 → 2`), gõ trực tiếp `5`, nhập `2.5` bị từ chối → **PASS**.
- **Test 02:** Chọn nhiều size độc lập trên cùng 1 mẫu (size 1 = `3`, size 2 = `0`, size cuối = `2`), nút `Thêm vào giỏ` bật và thêm vào giỏ tổng `5` → **PASS**.
- **Test 03:** Thêm lại đúng variant size 1 thêm `2` → cộng dồn đúng trên 1 dòng, tổng tăng lên `7` → **PASS**.
- **Test 04:** Thêm sản phẩm thứ 2 (`+1` → tổng `8`), chuyển sang nhóm `ARAP` → giỏ vẫn giữ nguyên `8` → **PASS**.
- **Test 08:** Reload trang → khôi phục đúng `8`; bấm `+` trong giỏ lên `9` → reload lại vẫn giữ `9` → **PASS**.

---

## 10. Kết quả kiểm thử Mobile (`/apps/purchasing/mobile`, `390×844`, Staff)

- **Test 07:** Kiểm tra `document.documentElement.scrollWidth <= window.innerWidth + 2` (không tràn ngang), tài khoản **Staff** mở mẫu, bấm `+` 2 lần → `2`, bấm `Thêm vào giỏ`, thanh đáy hiện `1 mẫu · 2 chiếc`, mở modal `Giỏ gọi hàng`, bấm `Gọi hàng (2)` → sinh text thành công, `0 console errors`, `0 network errors` → **PASS**.

---

## 11. Kết quả kiểm thử giỏ hàng và sinh text

- **Test 05 & 06:** Bấm `Gọi hàng (9)` → `POST /api/purchasing/generate` trả `200 { success: true }`, nội dung `<pre>` có text chuẩn định dạng, `summary.totalQuantity === 9`, tổng số lượng của `imageJobs` khớp tuyệt đối `9`, nút `Sao chép text` hoạt động bình thường → **PASS**.

---

## 12. Các blocker còn tồn tại

- **Không còn blocker chức năng** cho Phase 04.
- Lưu ý duy nhất: `npm run build` chưa chạy lại sau 3 file hotfix vì `next dev` của bạn đang chạy trên port 3000 giữ thư mục `.next/`.

---

## 13. Hướng dẫn chủ dự án kiểm thử lại

1. Tại trình duyệt đang mở `http://localhost:3000/apps/purchasing/call`, bấm **Ctrl + Shift + R** (Hard Reload) để chắc chắn nạp bundle mới sau hotfix.
2. Chạm vào một mẫu bất kỳ (vd nhóm `CCSILI` hoặc `ARAP`):
   - Bấm `+` nhiều lần liên tiếp → kiểm tra số tăng `0 → 1 → 2 → 3` ngay lập tức.
   - Bấm `-` → kiểm tra giảm từng đơn vị, dừng ở `0`.
   - Chạm vào ô số lượng và gõ trực tiếp `5` → nút **Thêm vào giỏ** tự bật sáng.
3. Chọn nhiều size trên cùng mẫu (vd size 1 = `3`, size 2 = `0`, size 3 = `2`) → bấm **Thêm vào giỏ** → kiểm tra giỏ bên phải hiện đủ 2 dòng size.
4. Sửa số lượng trực tiếp trong giỏ, bấm **Refresh (F5)** kiểm tra giỏ không bị mất, rồi bấm **Gọi hàng** và **Sao chép text**.
5. Mở `/apps/purchasing/mobile` (hoặc thu nhỏ DevTools xuống 390px) và lặp lại thao tác tương tự.
