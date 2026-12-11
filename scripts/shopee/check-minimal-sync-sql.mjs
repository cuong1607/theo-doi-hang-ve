// Runs entirely inside a temporary PostgreSQL engine. No cloud credentials.
// node scripts/shopee/check-minimal-sync-sql.mjs <path-to-pglite/dist/index.js>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const read = (p) => readFileSync(p, "utf8");
const source = read("supabase/migrations/00070_shopee_product_analytics.sql");
function table(name) {
  const start = source.indexOf(`CREATE TABLE public.${name} (`);
  return source.slice(start, source.indexOf("\n);", start) + 3);
}
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE public.shops (id uuid PRIMARY KEY, is_active boolean DEFAULT true);
CREATE TABLE public.product_analytics_shop_settings (shop_id uuid PRIMARY KEY, sales_sync_enabled boolean DEFAULT false, extra_info_enabled boolean DEFAULT false, sales_backfill_done_at timestamptz, last_sales_backfill_slot_at timestamptz, last_sales_hot_slot_at timestamptz);
CREATE TABLE public.shopee_ads_shop_settings (shop_id uuid PRIMARY KEY, last_hot_shop_slot_at timestamptz, last_hot_campaign_slot_at timestamptz, last_hot_hourly_slot_at timestamptz);
CREATE TABLE public.channel_shop_sync_controls (shop_id uuid PRIMARY KEY, sync_enabled boolean DEFAULT true, paused_until timestamptz);
CREATE TABLE public.channel_sync_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id uuid, sync_type text, mode text DEFAULT 'incremental',
 status text DEFAULT 'pending', priority integer DEFAULT 3, lane text DEFAULT 'pa_hot',
 created_at timestamptz DEFAULT now(), started_at timestamptz, finished_at timestamptz,
 next_attempt_at timestamptz, locked_at timestamptz, lock_owner text, attempt_count integer DEFAULT 0
);
CREATE TABLE public.channel_api_snapshots (entity_type text, api_name text, payload jsonb);
CREATE TABLE public.channel_sync_logs (sync_type text);
INSERT INTO public.channel_api_snapshots VALUES ('order','v2.order.get_order_detail','{"fixture":"old-private-data"}'), ('ads','ads.daily','{}');
INSERT INTO public.channel_sync_logs VALUES ('order'), ('ads_shop_performance_read');
CREATE FUNCTION public.noop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
`);
const triggers = {
  receipt_items: ["cost_receipt_items_insert", "cost_receipt_items_update", "cost_receipt_items_delete"],
  receipts: ["cost_receipt_date_change"], invoice_receipt_days: ["cost_invoice_days_insert", "cost_invoice_days_delete"],
  cost_settings: ["cost_default_vat_change"], invoices: ["cost_invoice_vat_change"], suppliers: ["cost_supplier_type_change"],
};
for (const [name, names] of Object.entries(triggers)) {
  await db.exec(`CREATE TABLE public.${name} (id uuid);`);
  for (const t of names) await db.exec(`CREATE TRIGGER ${t} BEFORE INSERT ON public.${name} FOR EACH ROW EXECUTE FUNCTION public.noop();`);
}
await db.exec(table("shopee_products"));
await db.exec(table("shopee_product_sales_facts"));
await db.exec(table("shopee_product_extra_snapshots"));
await db.exec(read("supabase/migrations/00086_minimal_sales_fair_sync.sql"));
const ids = Array.from({ length: 5 }, (_, i) => `00000000-0000-0000-0000-00000000000${i + 1}`);
for (const id of ids) {
  await db.query("INSERT INTO shops(id) VALUES ($1)", [id]);
  await db.query("INSERT INTO product_analytics_shop_settings(shop_id) VALUES ($1)", [id]);
  for (const [type, priority] of [["ads_shop_performance_read", 2], ["product_sales_facts_read", 3]]) {
    await db.query("INSERT INTO channel_sync_jobs(shop_id,sync_type,priority) VALUES ($1,$2,$3)", [id, type, priority]);
  }
}
async function claim() {
  return (await db.query("SELECT * FROM claim_next_sync_job('test-worker',3,NULL,NULL,1,2)")).rows[0];
}
const served = [];
for (let i = 0; i < 5; i++) {
  const j = await claim(); assert.ok(j); served.push(j.shop_id);
  await db.query("UPDATE channel_sync_jobs SET status='success' WHERE id=$1", [j.id]);
}
assert.equal(new Set(served).size, 5, "each shop gets its first live turn before any shop gets a second");
const running = [await claim(), await claim(), await claim()];
assert.equal(new Set(running.map((j) => j.shop_id)).size, 3);
assert.equal(await claim(), undefined, "global cap of three is enforced");
await db.exec("UPDATE channel_sync_jobs SET status='success' WHERE status='running';");
// Remaining live work always wins over queued history.
await db.query("INSERT INTO channel_sync_jobs(shop_id,sync_type,priority,lane) VALUES ($1,'product_sales_facts_read',8,'pa_cold')", [ids[4]]);
assert.equal((await claim()).priority, 3);
await db.exec("UPDATE channel_sync_jobs SET status='success' WHERE priority<=5;");
for (const id of ids.slice(0, 2)) await db.query("INSERT INTO channel_sync_jobs(shop_id,sync_type,priority,lane) VALUES ($1,'product_sales_facts_read',8,'pa_cold')", [id]);
assert.equal((await claim()).priority, 8);
assert.equal(await claim(), undefined, "history uses at most one running slot");
await assert.rejects(db.query("INSERT INTO channel_sync_jobs(shop_id,sync_type) VALUES ($1,'order')", [ids[0]]), /legacy_module_disabled/);
await assert.rejects(db.exec("INSERT INTO channel_api_snapshots VALUES ('order','v2.order.get_order_detail','{}')"), /raw_order_snapshot_disabled/);
await db.query("SELECT advance_product_sales_watermark($1,now()-interval '20 minutes')", [ids[0]]);
const before = (await db.query("SELECT sales_hot_watermark_at FROM product_analytics_shop_settings WHERE shop_id=$1", [ids[0]])).rows[0].sales_hot_watermark_at;
await db.query("SELECT advance_product_sales_watermark($1,now()-interval '30 minutes')", [ids[0]]);
assert.deepEqual((await db.query("SELECT sales_hot_watermark_at FROM product_analytics_shop_settings WHERE shop_id=$1", [ids[0]])).rows[0].sales_hot_watermark_at, before, "late completion cannot move watermark backwards");
const row = { provider_order_id: "A", provider_line_item_id: "1", provider_item_id: "2", provider_model_id: "3", model_sku: "SKU-M", model_name: "M", order_status: "SHIPPED", status_class: "open", is_cancelled: false, is_completed: false, is_valid_for_sales: true, order_created_at: "2026-12-11T04:00:00Z", order_updated_at: "2026-12-11T05:00:00Z", source_updated_at: "2026-12-11T05:00:00Z", quantity: 2, unit_discounted_price: "125000.50", currency: "VND", item_name: "Thảm", item_sku: "SKU", buyer_username: "MUST_NOT_PERSIST" };
await db.query("SELECT * FROM upsert_shopee_product_sales_facts($1,$2)", [ids[0], JSON.stringify([row])]);
const stored = (await db.query("SELECT * FROM shopee_product_sales_facts WHERE shop_id=$1", [ids[0]])).rows[0];
assert.equal(stored.model_sku, "SKU-M");
assert.equal(Number(stored.valid_amount), 250001);
assert.ok(!JSON.stringify(stored).includes("MUST_NOT_PERSIST"));
await db.query("SELECT * FROM upsert_shopee_product_sales_facts($1,$2)", [ids[0], JSON.stringify([{ ...row, order_status: "CANCELLED", is_cancelled: true, is_valid_for_sales: false, order_updated_at: "2026-12-11T05:10:00Z", source_updated_at: "2026-12-11T05:10:00Z" }])]);
assert.equal(Number((await db.query("SELECT valid_amount FROM shopee_product_sales_facts WHERE shop_id=$1", [ids[0]])).rows[0].valid_amount), 0);
assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'cost_%' AND tgenabled <> 'D'")).rows[0].n, 0);
const freshness = (await db.query("SELECT sales_last_success_at FROM product_analytics_freshness($1)", [[ids[0]]])).rows[0];
assert.deepEqual(freshness.sales_last_success_at, before, "freshness uses frozen hot watermark, not historical sync completion");
const cleanup = read("scripts/shopee/purge-legacy-order-snapshots.sql");
await assert.rejects(db.exec(cleanup), /Deletion not confirmed/);
await db.exec("ROLLBACK; SET app.confirm_legacy_snapshot_purge='yes';");
await db.exec(cleanup);
assert.deepEqual((await db.query("SELECT entity_type FROM channel_api_snapshots")).rows, [{ entity_type: "ads" }]);
assert.deepEqual((await db.query("SELECT sync_type FROM channel_sync_logs")).rows, [{ sync_type: "ads_shop_performance_read" }]);
assert.equal((await db.query("SELECT count(*)::int AS n FROM shopee_product_sales_facts")).rows[0].n, 1, "cleanup preserves minimal facts");
await db.close();
console.log("PASS: migration; 5-shop live rotation; concurrency; history cap; privacy guard; monotonic watermark; SKU/money upsert; cancelled sales; COGS triggers disabled.");
