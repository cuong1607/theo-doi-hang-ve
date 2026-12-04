-- ============================================================
-- PHASE 06.2 ROLLBACK — Revert `size_mode` column on purchasing_products
--
-- Safe rollback: drops only the index and column added by
-- `00084_purchasing_product_size_mode.sql`. Does NOT delete any
-- products or variants.
-- ============================================================

DROP INDEX IF EXISTS public.idx_purchasing_products_group_size_mode;

ALTER TABLE public.purchasing_products
  DROP CONSTRAINT IF EXISTS purchasing_products_size_mode_valid;

ALTER TABLE public.purchasing_products
  DROP COLUMN IF EXISTS size_mode;

NOTIFY pgrst, 'reload schema';
