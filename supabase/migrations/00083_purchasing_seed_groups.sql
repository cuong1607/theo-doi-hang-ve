-- ============================================================
-- PHASE 02: Purchasing (Gọi hàng) — Idempotent Initial Groups Seed
--
-- Seeds the 22 initial product groups. Safe to re-run (ON CONFLICT DO NOTHING).
-- Does NOT create any dummy products, images, or sizes.
-- ============================================================

INSERT INTO public.purchasing_groups (code, name, sort_order, is_active)
VALUES
  ('ARAP',     'ARAP',     10,  true),
  ('BACAU',    'BACAU',    20,  true),
  ('BALI',     'BALI',     30,  true),
  ('BEP',      'BEP',      40,  true),
  ('BEPSILI',  'BEPSILI',  50,  true),
  ('CARO',     'CARO',     60,  true),
  ('CCSILI',   'CCSILI',   70,  true),
  ('CHUICHAN', 'CHUICHAN', 80,  true),
  ('GOC',      'GOC',      90,  true),
  ('HD',       'HD',       100, true),
  ('LOTLY',    'LOTLY',    110, true),
  ('MAYGIAT',  'MAYGIAT',  120, true),
  ('NOEL',     'NOEL',     130, true),
  ('NT',       'NT',       140, true),
  ('NTNEW',    'NTNEW',    150, true),
  ('OVAL',     'OVAL',     160, true),
  ('TET',      'TET',      170, true),
  ('THD',      'THD',      180, true),
  ('TIM',      'TIM',      190, true),
  ('TRON',     'TRON',     200, true),
  ('VINTAGE',  'VINTAGE',  210, true),
  ('XANH',     'XANH',     220, true)
ON CONFLICT (code) DO NOTHING;
