-- ============================================================
-- PHASE 02: Purchasing (Gọi hàng) — Database & Storage Foundation
--
-- Dedicated schema for the Purchasing module, completely isolated from
-- the accounting `products` / `receipts` / `invoices` / `debts` tables.
--
-- Tables:
--   1. public.purchasing_groups       — product groups (e.g. CCSILI, BACAU)
--   2. public.purchasing_group_sizes  — default size templates per group
--   3. public.purchasing_products     — pattern catalog items per group
--   4. public.purchasing_variants     — concrete size variants per product
--
-- Storage:
--   - Private bucket `purchasing-products`
--   - Originals:  originals/{group_id}/{product_id}.{ext}
--   - Thumbnails: thumbnails/{group_id}/{product_id}.{ext}
--
-- Security:
--   - RLS enabled on all 4 tables; anon has zero access; viewer has zero
--     access; active admin/staff may SELECT; all writes go through
--     server-side service_role after app RBAC enforcement.
--   - Storage policies mirror the same RBAC matrix: active admin/staff
--     may SELECT, active admin may INSERT/UPDATE/DELETE.
-- ============================================================

-- ------------------------------------------------------------
-- 1. public.purchasing_groups
-- ------------------------------------------------------------
CREATE TABLE public.purchasing_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE
    CONSTRAINT purchasing_groups_code_format
      CHECK (code = upper(btrim(code)) AND code ~ '^[A-Z0-9_-]{1,32}$'),
  name text NOT NULL
    CONSTRAINT purchasing_groups_name_not_empty
      CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_purchasing_groups_active_sort
  ON public.purchasing_groups (is_active, sort_order, code);

DROP TRIGGER IF EXISTS set_purchasing_groups_updated_at ON public.purchasing_groups;
CREATE TRIGGER set_purchasing_groups_updated_at
  BEFORE UPDATE ON public.purchasing_groups
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 2. public.purchasing_group_sizes
-- ------------------------------------------------------------
CREATE TABLE public.purchasing_group_sizes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.purchasing_groups(id) ON DELETE CASCADE,
  size text NOT NULL
    CONSTRAINT purchasing_group_sizes_size_not_empty
      CHECK (length(btrim(size)) BETWEEN 1 AND 40),
  display_size text NOT NULL
    CONSTRAINT purchasing_group_sizes_display_size_not_empty
      CHECK (length(btrim(display_size)) BETWEEN 1 AND 40),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchasing_group_sizes_group_size_unique UNIQUE (group_id, size)
);

CREATE INDEX idx_purchasing_group_sizes_group_active
  ON public.purchasing_group_sizes (group_id, is_active, sort_order, size);

DROP TRIGGER IF EXISTS set_purchasing_group_sizes_updated_at ON public.purchasing_group_sizes;
CREATE TRIGGER set_purchasing_group_sizes_updated_at
  BEFORE UPDATE ON public.purchasing_group_sizes
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 3. public.purchasing_products
-- ------------------------------------------------------------
CREATE TABLE public.purchasing_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.purchasing_groups(id) ON DELETE RESTRICT,
  name text NOT NULL
    CONSTRAINT purchasing_products_name_not_empty
      CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  normalized_name text NOT NULL
    CONSTRAINT purchasing_products_normalized_name_not_empty
      CHECK (length(btrim(normalized_name)) BETWEEN 1 AND 160),
  image_path text
    CONSTRAINT purchasing_products_image_path_format
      CHECK (
        image_path IS NULL
        OR image_path ~ '^originals/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
      ),
  thumbnail_path text
    CONSTRAINT purchasing_products_thumbnail_path_format
      CHECK (
        thumbnail_path IS NULL
        OR thumbnail_path ~ '^thumbnails/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$'
      ),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchasing_products_group_normalized_unique UNIQUE (group_id, normalized_name)
);

CREATE INDEX idx_purchasing_products_group_active
  ON public.purchasing_products (group_id, is_active, sort_order, name);

CREATE INDEX idx_purchasing_products_normalized_name
  ON public.purchasing_products (normalized_name text_pattern_ops);

DROP TRIGGER IF EXISTS set_purchasing_products_updated_at ON public.purchasing_products;
CREATE TRIGGER set_purchasing_products_updated_at
  BEFORE UPDATE ON public.purchasing_products
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 4. public.purchasing_variants
-- ------------------------------------------------------------
CREATE TABLE public.purchasing_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.purchasing_products(id) ON DELETE CASCADE,
  size text NOT NULL
    CONSTRAINT purchasing_variants_size_not_empty
      CHECK (length(btrim(size)) BETWEEN 1 AND 40),
  display_size text NOT NULL
    CONSTRAINT purchasing_variants_display_size_not_empty
      CHECK (length(btrim(display_size)) BETWEEN 1 AND 40),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchasing_variants_product_size_unique UNIQUE (product_id, size)
);

CREATE INDEX idx_purchasing_variants_product_active
  ON public.purchasing_variants (product_id, is_active, sort_order, size);

DROP TRIGGER IF EXISTS set_purchasing_variants_updated_at ON public.purchasing_variants;
CREATE TRIGGER set_purchasing_variants_updated_at
  BEFORE UPDATE ON public.purchasing_variants
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 5. Row Level Security & Grants (aligned with 00036_auth_rbac)
-- ------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'purchasing_groups',
    'purchasing_group_sizes',
    'purchasing_products',
    'purchasing_variants'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS purchasing_operators_select ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY purchasing_operators_select ON public.%I FOR SELECT TO authenticated USING (public.has_any_role(ARRAY[''admin'', ''staff'']))',
      t
    );
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- 6. Supabase Storage bucket & policies (`purchasing-products`)
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'purchasing-products',
  'purchasing-products',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS purchasing_products_storage_select ON storage.objects;
CREATE POLICY purchasing_products_storage_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'purchasing-products'
    AND public.has_any_role(ARRAY['admin', 'staff'])
  );

DROP POLICY IF EXISTS purchasing_products_storage_insert ON storage.objects;
CREATE POLICY purchasing_products_storage_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'purchasing-products'
    AND public.has_any_role(ARRAY['admin'])
    AND (
      name ~ '^originals/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
      OR name ~ '^thumbnails/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$'
    )
  );

DROP POLICY IF EXISTS purchasing_products_storage_update ON storage.objects;
CREATE POLICY purchasing_products_storage_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'purchasing-products'
    AND public.has_any_role(ARRAY['admin'])
  )
  WITH CHECK (
    bucket_id = 'purchasing-products'
    AND public.has_any_role(ARRAY['admin'])
    AND (
      name ~ '^originals/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
      OR name ~ '^thumbnails/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$'
    )
  );

DROP POLICY IF EXISTS purchasing_products_storage_delete ON storage.objects;
CREATE POLICY purchasing_products_storage_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'purchasing-products'
    AND public.has_any_role(ARRAY['admin'])
  );

NOTIFY pgrst, 'reload schema';
