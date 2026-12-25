// node --test src/lib/inventory-cost/purchase-cost.test.ts  (pure: fake client, no DB)
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { costOfPurchase, loadLatestPurchaseCosts, type PurchaseLine } from "./purchase-cost.ts";

const line = (o: Partial<PurchaseLine> = {}): PurchaseLine => ({ itemId: "i", productId: "p", receiptId: "r", receiptNo: "PN1", receiptDate: "2026-12-20", supplierId: "s", supplierName: "NCC", supplierType: "company", unitPrice: 100_000, ...o });

test("VAT rule: household raw, invoice VAT (0 % included), default VAT, unknown stays null", () => {
  const at = (l: PurchaseLine, inv: number | null, def: number | null) => { const c = costOfPurchase(l, inv, def); return [c.unitCost, c.vatRate, c.basis]; };
  assert.deepEqual(at(line({ supplierType: "business_household" }), 10, 8), [100_000, null, "raw"]);
  assert.deepEqual(at(line({ supplierType: null }), null, 8), [100_000, null, "raw"]);
  assert.deepEqual(at(line(), 10, 8), [110_000, 10, "invoice_vat"]);
  assert.deepEqual(at(line(), 0, 8), [100_000, 0, "invoice_vat"]);
  assert.deepEqual(at(line(), null, 8), [108_000, 8, "provisional_vat"]);
  assert.deepEqual(at(line(), null, null), [null, null, "vat_pending"]);
  assert.equal(costOfPurchase(line({ unitPrice: 33_333.33 }), 8, null).unitCost, 35_999.9964);
});

function fakeDb(tables: Record<string, unknown[]>, calls: string[] = []) {
  return {
    from(table: string) {
      let range: [number, number] | null = null;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "gt", "order"]) q[m] = () => q;
      q.range = (a: number, b: number) => { range = [a, b]; return q; };
      q.maybeSingle = async () => ({ data: tables[table]?.[0] ?? null, error: null });
      q.then = (ok: (v: unknown) => unknown) => { calls.push(table); const rows = tables[table] ?? []; return Promise.resolve({ data: range ? rows.slice(range[0], range[1] + 1) : rows, error: null }).then(ok); };
      return q;
    },
  } as unknown as SupabaseClient;
}
const item = (product: string, date: string, price: number, type = "company") => ({ id: `${product}-${date}`, product_id: product, unit_price: price, receipts: { id: `r-${date}`, receipt_no: `PN-${date}`, receipt_date: date, supplier_id: "s1", suppliers: { name: "NCC", supplier_type: type } } });

test("newest receipt per product; VAT of that supplier's day; a product never received is absent", async () => {
  const db = fakeDb({
    receipt_items: [item("a", "2026-12-20", 120_000), item("b", "2026-12-18", 50_000), item("a", "2026-12-01", 100_000)],
    invoice_receipt_days: [{ supplier_id: "s1", receipt_date: "2026-12-20", invoices: { vat_rate: "10.00" } }],
    cost_settings: [{ default_vat_rate: "8.00" }],
  });
  const m = await loadLatestPurchaseCosts(db, ["a", "b", "c"]);
  assert.equal(m.get("a")?.unitCost, 132_000);
  assert.equal(m.get("a")?.receiptNo, "PN-2026-12-20");
  assert.deepEqual([m.get("b")?.unitCost, m.get("b")?.basis], [54_000, "provisional_vat"]);
  assert.equal(m.has("c"), false);
});

test("reads past the 1000-row cap, and stops as soon as every product is found", async () => {
  const many = Array.from({ length: 1000 }, (_, i) => item("a", `2026-12-${String(28 - (i % 28)).padStart(2, "0")}`, 1, "business_household"));
  const calls: string[] = [];
  const m = await loadLatestPurchaseCosts(fakeDb({ receipt_items: [...many, item("b", "2026-01-02", 70_000, "business_household")] }, calls), ["a", "b"]);
  assert.equal(m.get("b")?.unitCost, 70_000);
  assert.deepEqual(calls, ["receipt_items", "receipt_items"]);
  calls.length = 0;
  await loadLatestPurchaseCosts(fakeDb({ receipt_items: many }, calls), ["a"]);
  assert.deepEqual(calls, ["receipt_items"]);
  calls.length = 0;
  assert.equal((await loadLatestPurchaseCosts(fakeDb({}, calls), [])).size, 0);
  assert.deepEqual(calls, []);
});
