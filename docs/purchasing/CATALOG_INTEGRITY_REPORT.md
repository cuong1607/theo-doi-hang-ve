# BÁO CÁO TOÀN VẸN DANH MỤC & STORAGE (CATALOG INTEGRITY REPORT)

**Ngày kiểm tra:** 2026-12-04  
**Công cụ chạy (Read-Only):** `scripts/purchasing/audit-catalog-integrity.ts`  
**Môi trường đã chạy thực tế:** Local Supabase (`http://127.0.0.1:55321`)  
**Trạng thái Production (`qjaopxeuftpsrcvrevyo.supabase.co`):** *CHƯA chạy trực tiếp từ môi trường dev để tuân thủ nguyên tắc không chạm production khi chưa được xác nhận; sử dụng đúng lệnh read-only bên dưới trên env production trước Go-live.*

---

## 1. Tổng hợp số liệu (Môi trường kiểm thử Local Supabase sau Hotfix 06.2)

| Chỉ số | Giá trị |
|---|---:|
| Tổng số nhóm (`purchasing_groups`) | **22** (22 đang hoạt động, 0 trùng mã, 0 tên lỗi) |
| Nhóm chưa cấu hình size mặc định | **13** (các nhóm chưa sử dụng/chưa có sản phẩm) |
| Nhóm chưa có sản phẩm | **19** |
| Tổng số mẫu sản phẩm (`purchasing_products`) | **50** (50 đang hoạt động, 0 trùng trong cùng nhóm, 0 mồ côi) |
| Số sản phẩm chế độ `inherit` | **10** (`ARAP`: 9 mẫu, `BACAU`: 1 mẫu) |
| Số sản phẩm chế độ `custom` | **40** (`CCSILI`: 40 mẫu legacy giữ nguyên cấu hình) |
| Tổng số biến thể (`purchasing_variants`) | **190** (0 inactive, 0 orphan, 0 trùng `(product_id, size)`) |
| Số sản phẩm thiếu ảnh (`image_path IS NULL`) | **0** |
| Số sản phẩm thiếu kích thước (0 active variants) | **0** |
| Số mẫu `inherit` thiếu size nhóm | **0** |
| Số mẫu `custom` khác size nhóm | **0** |
| Tổng số ảnh gốc trong Storage (`originals/*`) | **50** |
| Tổng số thumbnail trong Storage (`thumbnails/*`) | **50** |
| Tổng dung lượng Storage (`purchasing-products`) | **49.10 MB** |
| Trạng thái Bucket `purchasing-products` | **Tồn tại, Private (`public = false`)** |
| Số đường dẫn DB trỏ tới ảnh không tồn tại (broken) | **0** (originals: 0, thumbnails: 0) |
| Số file mồ côi trong Storage (orphan objects) | **0** |
| **Tổng số dữ liệu bất thường (Anomalies)** | **0** |

---

## 2. Phân tách theo nhóm có dữ liệu (Local)

| Nhóm | Số mẫu | Size mặc định active | Phân bổ `size_mode` | Thiếu size | Bất thường |
|---|---:|---:|---|---:|---:|
| **ARAP** | 9 | 7 (`100x150, 80x150, 80x200, 120x160, 140x200, 160x230, 200x300`) | 9 `inherit` | 0 | 0 |
| **BACAU** | 1 | 7 (`100x150, 80x150, 80x200, 120x160, 140x200, 160x230, 200x300`) | 1 `inherit` | 0 | 0 |
| **CCSILI** | 40 | 3 (`40x60, 50x70, 60x90`) | 40 `custom` (đủ 3/3 size) | 0 | 0 |

---

## 3. Quy trình kiểm tra & xử lý trên Production trước Go-Live

1. **Chạy Audit Read-Only trên Production** (không ghi dữ liệu):
   ```bash
   node --env-file=.env.production.local scripts/purchasing/audit-catalog-integrity.ts
   node --env-file=.env.production.local scripts/purchasing/audit-group-sizes.ts
   ```
2. **Phân loại kết quả trước khi sửa:**
   - Nếu mẫu thuộc nhóm `ARAP` (hoặc nhóm khác) bị thiếu size do import trước khi cấu hình đủ size nhóm → dùng UI `/apps/purchasing/groups` → **Đồng bộ** (chế độ `add_missing`, xem Preview) hoặc CLI `backfill-group-sizes.ts --group=ARAP --switch-to-inherit` (dry-run trước, `--apply` sau khi xác nhận).
   - Nếu mẫu có ít size hơn nhóm vì chủ ý bán riêng một vài size → giữ chế độ `custom`, không ép đồng bộ.
   - Nếu phát hiện file mồ côi trong Storage → **không tự xóa hàng loạt**; đối chiếu danh sách `orphanStorageSample` trước khi dọn.
3. **Tuyệt đối không chuyển bucket `purchasing-products` sang `public`.**
