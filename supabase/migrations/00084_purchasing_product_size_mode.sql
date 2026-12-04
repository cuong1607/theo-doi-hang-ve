-- ============================================================
-- PHASE 06.2 (HOTFIX-03): Product Size Inheritance (`size_mode`)
--
-- Distinguishes products that inherit group default sizes (`inherit`)
-- from products with manually customized sizes (`custom`).
--
-- Safety for legacy data:
--   - Existing rows default to `'custom'` so NO legacy product is
--     silently overwritten until Admin reviews & confirms via Preview/Sync.
--   - Newly created / imported products without custom sizes explicitly
--     set `size_mode = 'inherit'` in application code.
-- ============================================================

ALTER TABLE public.purchasing_products
  ADD COLUMN IF NOT EXISTS size_mode text NOT NULL DEFAULT 'custom'
  CONSTRAINT purchasing_products_size_mode_valid
    CHECK (size_mode IN ('inherit', 'custom'));

CREATE INDEX IF NOT EXISTS idx_purchasing_products_group_size_mode
  ON public.purchasing_products (group_id, size_mode, is_active);

NOTIFY pgrst, 'reload schema';
