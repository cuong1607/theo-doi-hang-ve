-- ============================================================
-- PHASE 07.1 ROLLBACK — Revert `size_mode = 'none'` CHECK constraint
--
-- Note: Only run if no rows currently have `size_mode = 'none'`
-- (or after converting any 'none' rows to 'custom').
-- ============================================================

UPDATE public.purchasing_products
  SET size_mode = 'custom'
  WHERE size_mode = 'none';

ALTER TABLE public.purchasing_products
  DROP CONSTRAINT IF EXISTS purchasing_products_size_mode_valid;

ALTER TABLE public.purchasing_products
  ADD CONSTRAINT purchasing_products_size_mode_valid
    CHECK (size_mode IN ('inherit', 'custom'));

NOTIFY pgrst, 'reload schema';
