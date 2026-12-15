// ============================================================
// Payments (Lịch sử thanh toán) — Excel export E2E
// Seeds 2 suppliers + invoices + >1000 payments (tagged), then via the real UI:
//   01 no filter → file contains ALL payments (proves 1000-row paging)
//   02 supplier filter, 03 date range, 04 search, 05 combined filters
//   06 unauthenticated request rejected
// Cleans up every seeded row at the end.
//
// Run: node --env-file=.env.local scripts/e2e/payments-export.ts http://localhost:3000
// ============================================================
import { createClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { chromium, type Page } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const TAG = `payx${Date.now()}`;
const PW = `Pw-${TAG}-x!`;
const email = `${TAG}@example.test`;
const NOTE_BULK = `${TAG} bulk`;
const NOTE_SPECIAL = `${TAG} dac biet`;
const EXPORT_LINK = /Xuất Excel/;
const ids: { user?: string; sA?: string; sB?: string; pA?: string; pB?: string; invA?: string; invB?: string } = {};

const results: Array<{ name: string; ok: boolean; msg?: string }> = [];
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS ${name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    results.push({ name, ok: false, msg });
    console.log(`  FAIL ${name} - ${msg}`);
  }
}
function expect(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function supplier(code: string, name: string) {
  const { data, error } = await db.from("suppliers").insert({ code, name, supplier_type: "business_household" }).select("id").single();
  if (error) throw error;
  return data.id as string;
}
async function product(supplierId: string, sku: string) {
  const { data, error } = await db.from("products").insert({ sku, name: `SP ${sku}`, unit: "cái", current_price: 1000, supplier_id: supplierId }).select("id").single();
  if (error) throw error;
  return data.id as string;
}
async function invoice(supplierId: string, productId: string, no: string, qty: number) {
  const amt = qty * 1000;
  const { data, error } = await db.rpc("create_invoice", {
    p_supplier_id: supplierId, p_invoice_no: no, p_invoice_date: "2030-01-01", p_note: null, p_created_by: null,
    p_items: [{ product_id: productId, unit_price: 1000, quantity: qty }],
    p_subtotal: amt, p_discount_type: null, p_discount_value: null, p_discount_amount: 0, p_vat_rate: 0, p_vat_amount: 0, p_final_amount: amt,
  });
  if (error) throw new Error(error.message);
  return data[0].invoice_id as string;
}
async function pay(supplierId: string, invoiceId: string, date: string, amount: number, note: string) {
  const { error } = await db.rpc("create_payment", { p_supplier_id: supplierId, p_payment_date: date, p_note: note, p_created_by: ids.user ?? null, p_items: [{ invoice_id: invoiceId, amount }] });
  if (error) throw new Error(error.message);
}

async function cleanup() {
  await db.from("payments").delete().like("note", `${TAG}%`);
  for (const i of [ids.invA, ids.invB].filter(Boolean)) await db.from("invoices").delete().eq("id", i!);
  const pids = [ids.pA, ids.pB].filter(Boolean) as string[];
  if (pids.length) {
    await db.from("inventory_cost_ledger").delete().in("product_id", pids);
    await db.from("products").delete().in("id", pids);
  }
  for (const s of [ids.sA, ids.sB].filter(Boolean)) await db.from("suppliers").delete().eq("id", s!);
  if (ids.user) await db.auth.admin.deleteUser(ids.user);
}

/** Parses the downloaded workbook → data rows (between header and TỔNG CỘNG). */
async function readExport(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  const filterLine = String(ws.getRow(2).getCell(1).value ?? "");
  let headerRow = 0;
  ws.eachRow((row, n) => {
    if (!headerRow && row.getCell(1).value === "STT") headerRow = n;
  });
  const rows: Array<{ code: string; note: string; amount: number; date: Date }> = [];
  let total = NaN;
  for (let n = headerRow + 1; n <= ws.rowCount; n++) {
    const r = ws.getRow(n);
    if (r.getCell(5).value === "TỔNG CỘNG") {
      total = Number(r.getCell(7).value);
      break;
    }
    rows.push({ code: String(r.getCell(3).value), note: String(r.getCell(8).value ?? ""), amount: Number(r.getCell(7).value), date: r.getCell(2).value as Date });
  }
  return { filterLine, rows, total };
}

async function download(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), page.getByRole("link", { name: EXPORT_LINK }).click()]);
  const path = await dl.path();
  const fs = await import("node:fs/promises");
  return { name: dl.suggestedFilename(), data: await readExport(await fs.readFile(path!)) };
}

/** On-screen "Tổng tiền" box → { amount, count } (VND has no decimals). */
async function screenTotal(page: Page) {
  const box = page.getByTestId("payment-total");
  const label = await box.locator("p").first().innerText();
  const value = await box.locator("p").last().innerText();
  return { amount: Number(value.replace(/\D/g, "")), count: Number(label.match(/(\d+) phiếu/)?.[1] ?? NaN), label };
}

async function expectScreenMatchesFile(page: Page, file: { rows: unknown[]; total: number }, filtered: boolean) {
  const s = await screenTotal(page);
  expect(s.amount === file.total, `screen total ${s.amount} vs file ${file.total}`);
  expect(s.count === file.rows.length, `screen count ${s.count} vs file ${file.rows.length}`);
  expect(s.label.includes(filtered ? "theo bộ lọc" : "tất cả"), `label ${s.label}`);
}

async function dbCount(filter: { supplier?: string; from?: string; to?: string; noteLike?: string }) {
  let q = db.from("v_payment_summary").select("id", { count: "exact", head: true });
  if (filter.supplier) q = q.eq("supplier_id", filter.supplier);
  if (filter.from) q = q.gte("payment_date", filter.from);
  if (filter.to) q = q.lte("payment_date", filter.to);
  if (filter.noteLike) q = q.ilike("note", filter.noteLike);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

try {
  console.log("Seeding...");
  const { data: u, error: uErr } = await db.auth.admin.createUser({ email, password: PW, email_confirm: true, user_metadata: { full_name: "E2E Export" } });
  if (uErr || !u.user) throw uErr ?? new Error("createUser");
  ids.user = u.user.id;
  await db.from("profiles").update({ role: "viewer", is_active: true, full_name: "E2E Export" }).eq("id", ids.user);

  ids.sA = await supplier(`${TAG}A`, `NCC Alpha ${TAG}`);
  ids.sB = await supplier(`${TAG}B`, `NCC Beta ${TAG}`);
  ids.pA = await product(ids.sA, `${TAG}PA`);
  ids.pB = await product(ids.sB, `${TAG}PB`);
  ids.invA = await invoice(ids.sA, ids.pA, `HD-${TAG}-A`, 5000);
  ids.invB = await invoice(ids.sB, ids.pB, `HD-${TAG}-B`, 100);
  // A: 1005 bulk payments spread over Jan–Mar 2030 (more than the 1000-row PostgREST cap)
  for (let i = 0; i < 1005; i++) {
    const month = (i % 3) + 1;
    const day = (i % 28) + 1;
    await pay(ids.sA, ids.invA, `2030-0${month}-${String(day).padStart(2, "0")}`, 1000 + (i % 7), NOTE_BULK);
  }
  // B: 5 payments in Feb 2030, one with a distinctive note
  for (let i = 0; i < 4; i++) await pay(ids.sB, ids.invB, `2030-02-1${i}`, 2000, NOTE_BULK);
  await pay(ids.sB, ids.invB, "2030-02-20", 3000, NOTE_SPECIAL);
  console.log("Seeded 1010 payments.");

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto(`${BASE}/login`, { timeout: 90_000 });
  await page.fill("#email", email);
  await page.fill("#password", PW);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 });

  await step("01 no filter -> exports every payment (>1000, paged)", async () => {
    await page.goto(`${BASE}/payments`, { timeout: 90_000 });
    const href = await page.getByRole("link", { name: EXPORT_LINK }).getAttribute("href");
    expect(href === "/api/payments/export", `href ${href}`);
    const all = await dbCount({});
    const { name, data } = await download(page);
    expect(name === "LichSuThanhToan_TatCa.xlsx", `filename ${name}`);
    expect(data.filterLine.includes("Tất cả dữ liệu"), `filter line ${data.filterLine}`);
    expect(data.rows.length === all && all >= 1010, `rows ${data.rows.length} vs db ${all}`);
    const sum = data.rows.reduce((s, r) => s + r.amount, 0);
    expect(sum === data.total, `total ${data.total} vs sum ${sum}`);
    await expectScreenMatchesFile(page, data, false);
  });

  await step("02 supplier filter (via UI select)", async () => {
    await page.locator("#paySupplier").click();
    await page.getByRole("option", { name: new RegExp(`${TAG}B`) }).click();
    await page.waitForURL(/supplier=/);
    const href = await page.getByRole("link", { name: EXPORT_LINK }).getAttribute("href");
    expect(href?.includes(`supplier=${ids.sB}`), `href ${href}`);
    const { data } = await download(page);
    expect(data.rows.length === 5, `rows ${data.rows.length}`);
    expect(data.rows.every((r) => r.code === `${TAG}B`), "wrong supplier in file");
    expect(data.filterLine.includes(`NCC Beta ${TAG}`), `filter line ${data.filterLine}`);
    expect(data.total === 11000, `total ${data.total}`);
    await expectScreenMatchesFile(page, data, true);
  });

  await step("03 date range on supplier A (>1000 total, Feb only)", async () => {
    await page.goto(`${BASE}/payments?supplier=${ids.sA}`, { waitUntil: "networkidle" });
    await page.fill("#payFrom", "2030-02-01");
    await page.waitForURL(/from=2030-02-01/, { waitUntil: "commit" }).catch((e) => {
      throw new Error(`after from: url=${page.url()} input=${e}`);
    });
    await page.waitForLoadState("networkidle");
    await page.fill("#payTo", "2030-02-28");
    await page.waitForURL(/from=2030-02-01.*to=2030-02-28|to=2030-02-28.*from=2030-02-01/, { waitUntil: "commit" });
    await page.waitForFunction(() => document.querySelector('a[href*="/api/payments/export"]')?.getAttribute("href")?.includes("to=2030-02-28"));
    const expected = await dbCount({ supplier: ids.sA, from: "2030-02-01", to: "2030-02-28" });
    const { name, data } = await download(page);
    expect(name === "LichSuThanhToan_2030-02-01_den_2030-02-28.xlsx", `filename ${name}`);
    expect(data.rows.length === expected && expected === 335, `rows ${data.rows.length} vs ${expected}`);
    expect(data.rows.every((r) => r.date.getUTCMonth() === 1 && r.date.getUTCFullYear() === 2030), "date outside range");
    expect(data.filterLine.includes("Từ ngày 01/02/2030") && data.filterLine.includes("Đến ngày 28/02/2030"), data.filterLine);
    // 335 rows > 20/page → proves the on-screen total covers every page, not just page 1
    await expectScreenMatchesFile(page, data, true);
  });

  await step("04 search only", async () => {
    await page.goto(`${BASE}/payments`);
    await page.fill("#paySearch", NOTE_SPECIAL);
    await page.waitForURL(/q=/);
    const { data } = await download(page);
    expect(data.rows.length === 1 && data.rows[0].note === NOTE_SPECIAL, `rows ${JSON.stringify(data.rows)}`);
    expect(data.total === 3000, `total ${data.total}`);
  });

  await step("05 combined filters match the on-screen list", async () => {
    await page.goto(`${BASE}/payments?supplier=${ids.sB}&from=2030-02-11&to=2030-02-20&q=${encodeURIComponent(TAG)}`);
    const { data } = await download(page);
    expect(data.rows.length === 4, `rows ${data.rows.length}`); // 11,12,13,20
    const shown = await page.locator("tbody tr").count();
    expect(shown === data.rows.length, `screen ${shown} vs file ${data.rows.length}`);
    await expectScreenMatchesFile(page, data, true);
    expect(data.total === 9000, `total ${data.total}`); // 3×2000 + 3000
  });

  await step("06 unauthenticated request rejected", async () => {
    const res = await fetch(`${BASE}/api/payments/export`, { redirect: "manual" });
    expect(res.status === 401 || res.status === 307 || res.status === 302, `status ${res.status}`);
    expect(!(res.headers.get("content-type") ?? "").includes("spreadsheet"), "file leaked");
  });

  await step("07 no page errors", async () => {
    expect(pageErrors.length === 0, pageErrors.join(" | "));
  });

  await browser.close();
} finally {
  console.log("Cleaning up...");
  await cleanup();
  const left = await dbCount({ noteLike: `${TAG}%` });
  console.log(`Leftover tagged payments: ${left}`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
