# PRODUCTION BACKUP & ROLLBACK RUNBOOK — PURCHASING MODULE

**Repository:** `theo-doi-hang-ve`  
**Production URL:** `https://theo-doi-hang-ve.vercel.app`  
**Release Candidate Branch:** `feature/purchasing-pwa`  
**Base Production Commit (trước Purchasing):** `400eb39` (`phase 7: Zalo Personal production hardening & controlled auto-reply`)

---

## 1. Danh sách Migration Purchasing

| Migration | Nội dung | Tính tương thích ngược |
|---|---|---|
| `00082_purchasing_foundation.sql` | Tạo 4 bảng `purchasing_groups`, `purchasing_group_sizes`, `purchasing_products`, `purchasing_variants`, RLS và private Storage bucket `purchasing-products` | Hoàn toàn độc lập, không sửa bảng kế toán/Shopee/Zalo |
| `00083_purchasing_seed_groups.sql` | Seed 22 nhóm sản phẩm mặc định (idempotent `ON CONFLICT DO NOTHING`) | An toàn chạy lại |
| `00084_purchasing_product_size_mode.sql` | Thêm cột `size_mode` (`DEFAULT 'custom'`) và index trên `purchasing_products` | Tương thích ngược hoàn toàn với dữ liệu cũ |

---

## 2. Checklist Trước Khi Go-Live (Backup & Pre-Flight)

1. **Xác nhận Supabase Backup:** kiểm tra trên Supabase Dashboard → *Database → Backups* đã bật Daily Backups / Point-in-Time Recovery (hoặc tạo manual snapshot/export bảng `purchasing_*` trước khi chạy backfill).
2. **Biến môi trường trên Vercel Production:**
   - `PURCHASING_ENABLED=true` (khi muốn bật module cho Admin & Staff; đặt `false` để tắt nhanh tức thì).
   - Giữ nguyên toàn bộ biến Supabase & Auth hiện tại (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).
3. **Apply migration chưa chạy trên Production:**
   - Kiểm tra `00084_purchasing_product_size_mode.sql` đã được apply trên Supabase production trước khi bật tính năng Sync/Inherit.
4. **Bảo vệ ảnh gốc trong Storage:**
   - Bucket `purchasing-products` luôn giữ `public = false`.
   - Không bao giờ xóa ảnh gốc trong quá trình rollback.

---

## 3. Quy trình Rollback Khẩn Cấp (Ưu tiên từ nhanh & an toàn nhất)

### Mức 1 — Tắt nhanh module Purchasing (MTTR < 2 phút, không cần rollback code)
1. Vào **Vercel Dashboard → Project `theo-doi-hang-ve` → Settings → Environment Variables**.
2. Đổi `PURCHASING_ENABLED` từ `true` sang `false` (Production).
3. Redeploy hoặc Promote lại deployment hiện tại.
4. **Kết quả:** Module Purchasing ẩn khỏi App Hub và toàn bộ route `/apps/purchasing/*`, `/api/purchasing/*` trả `/forbidden` / `403`. Các module Kế toán, Shopee, Zalo AI, System tiếp tục hoạt động bình thường 100%, toàn bộ dữ liệu & ảnh Purchasing được bảo toàn nguyên vẹn.

### Mức 2 — Rollback Deployment Vercel (MTTR < 2 phút)
1. Vào **Vercel Dashboard → Deployments**.
2. Tìm deployment ổn định ngay trước bản phát hành (ghi nhận Deployment ID trước khi deploy).
3. Bấm **⋯ → Instant Rollback**.
4. **Lưu ý tương thích schema:** Cột `size_mode` của migration `00084` có `DEFAULT 'custom'` nên rollback code về bản cũ trước `00084` vẫn chạy bình thường mà không cần hạ schema.

### Mức 3 — Rollback Schema `00084` (Chỉ dùng nếu thực sự cần)
- **KHÔNG** chạy destructive down migration (`phase-02-rollback.sql` xóa bảng) trên production khi đã có dữ liệu danh mục thật!
- Nếu chỉ cần gỡ cột `size_mode` của Hotfix 06.2: chạy `docs/purchasing/phase-06-2-rollback.sql` (chỉ drop cột `size_mode` & index, giữ nguyên toàn bộ sản phẩm, biến thể và ảnh gốc).

---

## 4. Hướng dẫn xem Vercel Runtime Logs (P7.17)

1. Vào **Vercel Dashboard → Project `theo-doi-hang-ve` → Logs**.
2. Lọc theo từ khóa `"module":"purchasing"` hoặc lọc theo route:
   - `/api/purchasing/generate`
   - `/api/purchasing/generate-images`
   - `/api/purchasing/groups/[groupId]/sync-sizes`
   - `/api/purchasing/import/execute`
3. Mỗi dòng log lỗi có cấu trúc JSON gồm: `ts`, `correlationId`, `route`, `category` (`catalog | import | size_sync | calling | storage | image_render | font | api`), `errorCode`, `durationMs`, `jobCount`, `successCount`, `failureCount`. Không chứa mật khẩu, token hay khóa bí mật.
