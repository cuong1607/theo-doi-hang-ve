-- ============================================================
-- PHASE 02 ROLLBACK SCRIPT — Purchasing Database & Storage Foundation
--
-- Manual rollback for migrations 00082 & 00083.
-- Run ONLY when you intentionally want to remove the Purchasing schema.
-- Note: Empty the `purchasing-products` Storage bucket before deleting it,
-- because Supabase refuses to delete a non-empty bucket via SQL.
-- ============================================================

DROP POLICY IF EXISTS purchasing_products_storage_delete ON storage.objects;
DROP POLICY IF EXISTS purchasing_products_storage_update ON storage.objects;
DROP POLICY IF EXISTS purchasing_products_storage_insert ON storage.objects;
DROP POLICY IF EXISTS purchasing_products_storage_select ON storage.objects;

-- Only succeeds once all objects in the bucket have been removed:
DELETE FROM storage.buckets WHERE id = 'purchasing-products';

DROP TABLE IF EXISTS public.purchasing_variants;
DROP TABLE IF EXISTS public.purchasing_products;
DROP TABLE IF EXISTS public.purchasing_group_sizes;
DROP TABLE IF EXISTS public.purchasing_groups;

NOTIFY pgrst, 'reload schema';
