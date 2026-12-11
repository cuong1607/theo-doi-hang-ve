import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupplierPayables } from "../ai-system/tools/payables.ts";
import { oaReportText } from "../ai-system/oa-report.ts";
import { oaAdapter } from "../ai-system/channels.ts";
import type { AssistantResponse, ToolContext } from "../ai-system/types.ts";
import { groupSupplierDebt } from "../notifications/supplier-debt-report-message.ts";

type Row = { invoice_no: string; invoice_id: string; invoice_date: string; supplier_id: string; supplier_name: string; supplier_code: string; final_amount: number; paid_amount: number; remaining_amount: number };
const row = (id: number, remaining: number, supplier = "A", date = "2026-12-01"): Row => ({ invoice_no: `HD-${id}`, invoice_id: String(id).padStart(6, "0"), invoice_date: date, supplier_id: supplier, supplier_name: `NCC ${supplier}`, supplier_code: supplier, final_amount: 1000, paid_amount: 1000 - remaining, remaining_amount: remaining });
function context(rows: Row[]): ToolContext {
  const db = { from(table: string) {
    let filtered = [...rows]; let start = 0, end = 999;
    const q = {
      select() { return q; }, gt(key: keyof Row, n: number) { filtered = filtered.filter((r) => Number(r[key]) > n); return q; },
      lte(key: keyof Row, n: string) { filtered = filtered.filter((r) => String(r[key]) <= n); return q; },
      eq(key: keyof Row, n: string) { filtered = filtered.filter((r) => r[key] === n); return q; },
      order() { filtered.sort((a, b) => a.invoice_id.localeCompare(b.invoice_id)); return q; },
      range(a: number, b: number) { start = a; end = b; return q; }, abortSignal() { return q; }, limit() { return q; },
      maybeSingle() { return Promise.resolve({ data: { updated_at: "2026-12-11T03:00:00Z" }, error: null }); },
      then(resolve: (r: unknown) => unknown) { return Promise.resolve(resolve({ data: table === "v_invoice_debt" ? filtered.slice(start, end + 1) : [{ id: "A", code: "A", name: "NCC A" }], error: null })); },
    }; return q;
  } } as unknown as SupabaseClient;
  return { db, actor: { userId: "test", role: "admin", active: true }, now: new Date("2026-12-11T09:00:00Z"), maxRows: 20, flags: { adsRealData: false }, signal: new AbortController().signal };
}

test("debt totals exclude paid, overpaid and future invoices, retain partial and unpaid", async () => {
  const r = await getSupplierPayables.run(getSupplierPayables.input.parse({}), context([row(1, 0), row(2, -100), row(3, 400), row(4, 1000, "B"), row(5, 800, "C", "2027-01-01")]));
  const totals = r.data!.totals as Record<string, unknown>;
  assert.deepEqual(totals, { invoiced: "2.000 ₫", paid: "600 ₫", remaining: "1.400 ₫", open_invoices: 2, suppliers: 2 });
  assert.match(r.source!.coverage, /Chỉ hóa đơn còn dư nợ/);
  assert.match(r.lines.join("\n"), /HĐ HD-3 · Ngày 01\/12\/2026\n  Còn nợ: 400 ₫/);
  assert.ok(!r.lines.join("\n").includes("HĐ HD-1 "));
  assert.ok(!r.lines.join("\n").includes("Toàn bộ hóa đơn"));
  assert.throws(() => getSupplierPayables.input.parse({ includeSettled: true }));
});

test("debt totals include every API page and all suppliers before top-five display", async () => {
  const r = await getSupplierPayables.run(getSupplierPayables.input.parse({}), context(Array.from({ length: 1005 }, (_, i) => row(i, 1000, String(i % 7)))));
  const totals = r.data!.totals as Record<string, unknown>;
  assert.equal(totals.remaining, "1.005.000 ₫"); assert.equal(totals.open_invoices, 1005);
  assert.equal(totals.suppliers, 7); assert.equal((r.data!.suppliers as unknown[]).length, 5);
  assert.match(r.lines.at(-1)!, /Còn 2 NCC khác/);
});

test("supplier-specific debt retains its filter, zero debt is empty", async () => {
  const r = await getSupplierPayables.run(getSupplierPayables.input.parse({ supplier: "A" }), context([row(1, 400), row(2, 900, "B")]));
  assert.equal((r.data!.totals as Record<string, unknown>).remaining, "400 ₫");
  const empty = await getSupplierPayables.run(getSupplierPayables.input.parse({}), context([row(1, 0)]));
  assert.equal(empty.outcome, "empty"); assert.match(empty.lines.join("\n"), /Không còn hóa đơn/);
  assert.equal(groupSupplierDebt("2026-12-11", [{ supplier_id: "A", supplier_name: "A", invoice_date: "2026-12-01", remaining_amount: 0 }]).invoiceCount, 0);
});

function response(tool = "get_supplier_payables"): AssistantResponse {
  return { requestId: null, status: "answered", answer: "🔴 TỔNG CÒN PHẢI TRẢ: 1.400 ₫", points: [{ text: "NCC A\nCòn nợ: 400 ₫\n1 hóa đơn chưa trả hết", sourceIds: ["T1"] }], sources: [{ id: "T1", tool, label: "Công nợ NCC", origin: "view", href: null, readAt: "2026-12-11T09:00:00Z", dataUpdatedAt: "2026-12-11T03:14:12Z", freshness: "manual_entry", coverage: "Chỉ hóa đơn còn dư nợ" }], caveats: [], tools: [{ name: tool, title: "Công nợ nhà cung cấp", outcome: "ok" }], meta: { generatedAt: "2026-12-11T09:00:00Z", planner: "rules", synthesis: "formatter", model: null, notice: null } };
}

test("OA report keeps figures, numbered groups and VN timestamps without citation/ISO noise", () => {
  const text = oaReportText(response());
  assert.ok(text.startsWith("💰 CÔNG NỢ")); assert.match(text, /① NCC A\nCòn nợ: 400 ₫/);
  assert.match(text, /10:14/); assert.match(text, /11\/12\/2026/);
  assert.ok(!text.includes("[T1]") && !text.includes("T03:") && !text.includes("**"));
});

test("all OA business reports have icons, preserve caveats and respect message limits", () => {
  for (const tool of ["get_receiving_status", "get_outstanding_goods", "get_invoices", "get_payment_summary", "get_shopee_overview", "get_shopee_revenue", "get_top_selling_products", "get_shopee_ads_performance"]) {
    const r = response(tool); r.caveats = ["Dữ liệu hôm nay chưa đồng bộ đủ."]; r.sources[0]!.freshness = "stale";
    const rendered = oaAdapter.render(r, { channel: "zalo_oa", audience: "private", conversationRef: null, constraints: { maxChars: 6000, canSend: false } });
    assert.ok(rendered.parts.every((p) => p.length <= 1900));
    assert.match(rendered.parts.join("\n"), /Dữ liệu hôm nay chưa đồng bộ đủ/);
    assert.match(rendered.parts.join("\n"), /chưa cập nhật gần đây/);
  }
});
