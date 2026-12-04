// ============================================================
// PHASE 04.1: Purchasing Calling Engine — Playwright E2E Regression Suite
// Covers Tests 01–08 on Desktop (/apps/purchasing/call) & Mobile (/apps/purchasing/mobile)
// with both Admin and Staff accounts.
//
// Run: node --env-file=.env.local scripts/e2e/purchasing-call.ts http://localhost:3000
// ============================================================
import { createClient } from "@supabase/supabase-js";
import { chromium, type Page } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

const TAG = `p41e2e${Date.now()}`;
const PW = `Pw-${TAG}-x!`;
const adminEmail = `${TAG}a@example.test`;
const staffEmail = `${TAG}s@example.test`;

const createdUserIds: string[] = [];
const results: Array<{ name: string; ok: boolean; msg?: string }> = [];

async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS ${name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    results.push({ name, ok: false, msg });
    console.log(`  FAIL ${name} — ${msg}`);
  }
}

function expect(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function createUser(email: string, role: "admin" | "staff") {
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: PW,
    email_confirm: true,
    user_metadata: { full_name: `E2E ${role}` },
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  createdUserIds.push(data.user.id);
  const { error: pErr } = await db.from("profiles").update({ role, is_active: true }).eq("id", data.user.id);
  if (pErr) throw pErr;
  return data.user.id;
}

async function login(page: Page, email: string) {
  await page.goto(`${BASE}/login`, { timeout: 60_000 });
  await page.fill("#email", email);
  await page.fill("#password", PW);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/apps", { timeout: 30_000 });
}

const consoleErrors: string[] = [];
const networkErrors: string[] = [];

await createUser(adminEmail, "admin");
await createUser(staffEmail, "staff");

const browser = await chromium.launch();

try {
  // ---------------- DESKTOP (ADMIN) ----------------
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const page = await desktopCtx.newPage();
  page.on("pageerror", (e) => consoleErrors.push(`desktop pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`desktop console.error: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("favicon")) {
      networkErrors.push(`desktop HTTP ${r.status()} ${r.url()}`);
    }
  });

  await login(page, adminEmail);
  await page.goto(`${BASE}/apps/purchasing/call`, { waitUntil: "networkidle", timeout: 60_000 });

  // Filter to CCSILI group
  const ccsiliBtn = page.locator("button", { hasText: /^CCSILI/ }).first();
  if ((await ccsiliBtn.count()) > 0) {
    await ccsiliBtn.click();
    await page.waitForTimeout(400);
  }

  await step("Test 01 — Tăng/giảm & nhập trực tiếp số lượng", async () => {
    const firstCard = page.locator('div.grid > [data-slot="card"]').first();
    await firstCard.click();
    const dialog = page.locator('[data-slot="dialog-content"]');
    await dialog.waitFor({ state: "visible", timeout: 5000 });

    const firstPlus = dialog.locator('button[aria-label^="Tăng"]').first();
    const firstMinus = dialog.locator('button[aria-label^="Giảm"]').first();
    const firstInput = dialog.locator('input[inputmode="numeric"]').first();

    expect((await firstInput.inputValue()) === "0", `initial value should be "0", got ${await firstInput.inputValue()}`);

    // Click + three times rapidly without waiting
    await Promise.all([firstPlus.click(), firstPlus.click(), firstPlus.click()]);
    await page.waitForTimeout(150);
    expect((await firstInput.inputValue()) === "3", `expected 3 after 3 rapid clicks, got ${await firstInput.inputValue()}`);

    // Click - once -> 2
    await firstMinus.click();
    expect((await firstInput.inputValue()) === "2", `expected 2 after minus, got ${await firstInput.inputValue()}`);

    // Direct input 5 -> 5
    await firstInput.fill("5");
    expect((await firstInput.inputValue()) === "5", `expected 5 after direct input, got ${await firstInput.inputValue()}`);

    // Invalid decimal rejected (keeps 5)
    await firstInput.fill("2.5");
    expect((await firstInput.inputValue()) === "5", `decimal must be rejected, got ${await firstInput.inputValue()}`);

    // Close dialog without adding yet
    await dialog.locator("button", { hasText: "Đóng" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 5000 });
  });

  await step("Test 02 — Chọn nhiều kích thước độc lập & Thêm vào giỏ", async () => {
    const firstCard = page.locator('div.grid > [data-slot="card"]').first();
    await firstCard.click();
    const dialog = page.locator('[data-slot="dialog-content"]');
    await dialog.waitFor({ state: "visible", timeout: 5000 });

    const inputs = dialog.locator('input[inputmode="numeric"]');
    const count = await inputs.count();
    expect(count >= 2, `expected >= 2 sizes, got ${count}`);

    // Size 1 -> 3, Size 2 -> 0 (untouched), Size 3 (if exists else Size 2) -> 2
    await inputs.nth(0).fill("3");
    const targetIdx = count >= 3 ? 2 : 1;
    await inputs.nth(targetIdx).fill("2");

    expect((await inputs.nth(0).inputValue()) === "3", "size 1 stayed 3");
    if (count >= 3) expect((await inputs.nth(1).inputValue()) === "0", "size 2 stayed 0");
    expect((await inputs.nth(targetIdx).inputValue()) === "2", "last size stayed 2");

    const addBtn = dialog.locator("button", { hasText: "Thêm vào giỏ" });
    expect(!(await addBtn.isDisabled()), "Thêm vào giỏ must be enabled");
    await addBtn.click();
    await dialog.waitFor({ state: "hidden", timeout: 5000 });

    // Cart should now show total 5
    const callBtn = page.locator("button", { hasText: /Gọi hàng \(5\)/ });
    await callBtn.waitFor({ state: "visible", timeout: 5000 });
  });

  await step("Test 03 — Cộng dồn sản phẩm trùng (SL 3 + 2 -> 5 trên cùng 1 dòng)", async () => {
    const firstCard = page.locator('div.grid > [data-slot="card"]').first();
    await firstCard.click();
    const dialog = page.locator('[data-slot="dialog-content"]');
    await dialog.waitFor({ state: "visible", timeout: 5000 });

    const inputs = dialog.locator('input[inputmode="numeric"]');
    await inputs.nth(0).fill("2"); // size 1 had 3 -> should become 5!
    await dialog.locator("button", { hasText: "Thêm vào giỏ" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 5000 });

    // Total should now be 7 (5 + 2)
    await page.locator("button", { hasText: /Gọi hàng \(7\)/ }).waitFor({ state: "visible", timeout: 5000 });
  });

  await step("Test 04 — Thêm sản phẩm thứ 2 & chuyển nhóm không mất giỏ", async () => {
    const secondCard = page.locator('div.grid > [data-slot="card"]').nth(1);
    await secondCard.click();
    const dialog = page.locator('[data-slot="dialog-content"]');
    await dialog.waitFor({ state: "visible", timeout: 5000 });
    await dialog.locator('button[aria-label^="Tăng"]').first().click();
    await dialog.locator("button", { hasText: "Thêm vào giỏ" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 5000 });

    // Switch group -> cart total MUST stay 8
    await page.locator("button", { hasText: /^ARAP/ }).first().click();
    await page.waitForTimeout(400);
    await page.locator("button", { hasText: /Gọi hàng \(8\)/ }).waitFor({ state: "visible", timeout: 5000 });
  });

  await step("Test 08 — Lưu nháp localStorage & không bị ghi đè sau refresh", async () => {
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("button", { hasText: /Gọi hàng \(8\)/ }).waitFor({ state: "visible", timeout: 5000 });

    // Increment 1 item inside Cart -> total 9 -> reload -> stays 9
    const cartPlus = page.locator('button[aria-label^="Tăng "]').first();
    await cartPlus.click();
    await page.locator("button", { hasText: /Gọi hàng \(9\)/ }).waitFor({ state: "visible", timeout: 5000 });

    await page.reload({ waitUntil: "networkidle" });
    await page.locator("button", { hasText: /Gọi hàng \(9\)/ }).waitFor({ state: "visible", timeout: 5000 });
  });

  await step("Test 05 & 06 — Sinh text gọi hàng & Image Contract khớp số lượng", async () => {
    let apiPayload: Record<string, unknown> | null = null;
    page.once("response", async (res) => {
      if (res.url().includes("/api/purchasing/generate")) {
        apiPayload = await res.json();
      }
    });

    await page.locator("button", { hasText: /Gọi hàng \(9\)/ }).click();
    await page.locator("text=Kết quả gọi hàng").waitFor({ state: "visible", timeout: 10_000 });

    const preText = (await page.locator("pre").textContent())?.trim() ?? "";
    expect(preText.length > 0, "generated text must not be empty");
    expect(apiPayload?.success === true, "generate API returned success");
    const summary = apiPayload?.summary as { totalQuantity: number; imageCount: number };
    const imageJobs = apiPayload?.imageJobs as Array<{ sizes: Array<{ quantity: number }>; sizeSummary: string }>;
    expect(summary.totalQuantity === 9, `expected totalQuantity 9, got ${summary.totalQuantity}`);
    const imgSum = imageJobs.reduce((s, j) => s + j.sizes.reduce((a, b) => a + b.quantity, 0), 0);
    expect(imgSum === 9, `imageJobs sum (${imgSum}) must equal summary.totalQuantity (9)`);

    // Copy text button works
    await page.locator("button", { hasText: "Sao chép text" }).click();
    await page.waitForTimeout(200);

    // Phase 05: wait for live rendered JPEG previews & verify download produces a valid JPEG file
    await page.locator("text=Đã sinh đủ").waitFor({ state: "visible", timeout: 25_000 });
    const renderedImgs = page.locator('img[src^="blob:"]');
    const renderedCount = await renderedImgs.count();
    expect(renderedCount >= 1, `expected >= 1 rendered blob: JPEG preview, got ${renderedCount}`);

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 10_000 }),
      page.locator("button", { hasText: /Lưu \(\.jpg\)|Tải ảnh \(\.jpg\)/ }).first().click(),
    ]);
    const suggested = download.suggestedFilename();
    expect(suggested.toLowerCase().endsWith(".jpg"), `expected .jpg filename, got ${suggested}`);
    const dlPath = await download.path();
    expect(Boolean(dlPath), "downloaded file path exists");
    const fsMod = await import("node:fs");
    const bytes = fsMod.readFileSync(dlPath!);
    expect(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff, "downloaded file must have valid JPEG magic bytes");
  });

  await desktopCtx.close();

  // ---------------- MOBILE (STAFF, 390x844) ----------------
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mPage = await mobileCtx.newPage();
  mPage.on("pageerror", (e) => consoleErrors.push(`mobile pageerror: ${e.message}`));
  mPage.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`mobile console.error: ${m.text()}`);
  });
  mPage.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("favicon")) {
      networkErrors.push(`mobile HTTP ${r.status()} ${r.url()}`);
    }
  });

  await login(mPage, staffEmail);
  await mPage.goto(`${BASE}/apps/purchasing/mobile`, { waitUntil: "networkidle", timeout: 60_000 });

  await step("Test 07 — Mobile (390px) + Staff account: chọn size, thêm vào giỏ, sinh text, không tràn ngang", async () => {
    const overflow = await mPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(!overflow, "mobile viewport must not horizontally overflow");

    await mPage.locator('div.grid > [data-slot="card"]').first().click();
    const dialog = mPage.locator('[data-slot="dialog-content"]');
    await dialog.waitFor({ state: "visible", timeout: 5000 });

    const plus = dialog.locator('button[aria-label^="Tăng"]').first();
    await plus.click();
    await plus.click();
    expect((await dialog.locator('input[inputmode="numeric"]').first().inputValue()) === "2", "mobile + clicked twice -> 2");

    await dialog.locator("button", { hasText: "Thêm vào giỏ" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 5000 });

    // Switch to Giỏ gọi hàng tab & click Gọi hàng -> wait for text + rendered JPEG preview
    await mPage.getByTestId("mobile-nav-cart").click();
    await mPage.locator("button", { hasText: /Gọi hàng \(2\)/ }).click();
    await mPage.locator("text=Kết quả gọi hàng").first().waitFor({ state: "visible", timeout: 10_000 });
    await mPage.locator("text=Đã sinh đủ").waitFor({ state: "visible", timeout: 25_000 });
    expect((await mPage.locator('img[src^="blob:"]').count()) === 1, "mobile rendered 1 JPEG image");
  });

  await mobileCtx.close();

  console.log("\nConsole errors:", consoleErrors);
  console.log("Network errors:", networkErrors);
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0 || consoleErrors.length > 0 || networkErrors.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  for (const id of createdUserIds) {
    await db.auth.admin.deleteUser(id);
  }
}
