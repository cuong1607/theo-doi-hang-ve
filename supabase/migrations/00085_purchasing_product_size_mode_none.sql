-- ============================================================
-- PHASE 07.1: Support Products Without Size (`size_mode = 'none'`)
--
-- Extends `purchasing_products.size_mode` CHECK constraint from
-- ('inherit', 'custom') to ('inherit', 'custom', 'none').
--
-- Safety:
--   - Does NOT modify any existing rows.
--   - Does NOT delete any variants.
--   - Does NOT auto-convert products with 0 variants to 'none'.
-- ============================================================

ALTER TABLE public.purchasing_products
  DROP CONSTRAINT IF EXISTS purchasing_products_size_mode_valid;

ALTER TABLE public.purchasing_products
  ADD CONSTRAINT purchasing_products_size_mode_valid
    CHECK (size_mode IN ('inherit', 'custom', 'none'));

NOTIFY pgrst, 'reload schema';
