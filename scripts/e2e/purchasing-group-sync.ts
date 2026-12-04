// ============================================================
// PHASE 06.2: Playwright E2E — Group Size Sync, ARAP-02 7-size
// parity on Desktop (/apps/purchasing/call) & PWA (/apps/purchasing/mobile),
// and Calling + JPEG Render on newly synced size `160x230` (qty 3).
//
// Run: node --env-file=.env.local scripts/e2e/purchasing-group-sync.ts http://localhost:3000
// ============================================================
import { createClient } from "@supabase/supabase-js";
import { chromium, type Page } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

const TAG = `p62e2e${Date.now()}`;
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
    user_metadata: { full_name: `P62 ${role}` },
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

async function main() {
  console.log(`\nRunning Phase 06.2 Group Size Sync E2E against ${BASE}\n`);
  await createUser(adminEmail, "admin");
  await createUser(staffEmail, "staff");

  const browser = await chromium.launch({ headless: true });

  try {
    let desktopSizes: string[] = [];
    let mobileSizes: string[] = [];

    await step("01. Admin /apps/purchasing/groups: Sync Preview Dialog opens and shows ARAP summary", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await login(page, adminEmail);
      await page.goto(`${BASE}/apps/purchasing/groups`, { waitUntil: "networkidle" });

      const arapRow = page.locator("tr", { hasText: "ARAP" }).first();
      await arapRow.waitFor({ state: "visible", timeout: 15_000 });
      await arapRow.locator('button:has-text("Đồng bộ")').click();

      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ state: "visible", timeout: 10_000 });
      await dialog.locator('text="Đồng bộ kích thước nhóm — ARAP"').waitFor({ state: "visible" });
      await dialog.locator("text=160x230").first().waitFor({ state: "visible" });
      await ctx.close();
    });

    await step("02. Desktop /apps/purchasing/call: ARAP — 02 shows all 7 sizes; select 160x230 qty 3 -> text & JPEG", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await login(page, adminEmail);
      await page.goto(`${BASE}/apps/purchasing/call`, { waitUntil: "networkidle" });

      // Filter to ARAP group
      await page.locator('button:has-text("ARAP")').first().click();
      await page.waitForTimeout(400);

      // Click product "02"
      const card02 = page.locator('div.grid > [data-slot="card"]', { hasText: /^ARAP.*02/ }).first();
      await card02.waitFor({ state: "visible", timeout: 15_000 });
      await card02.click();

      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ state: "visible" });

      desktopSizes = await dialog.locator('div.font-mono.text-sm.font-semibold').allTextContents();
      expect(desktopSizes.length === 7, `Desktop ARAP-02 expected 7 sizes, got ${desktopSizes.length}: ${desktopSizes.join(", ")}`);
      for (const expected of ["100x150", "80x150", "80x200", "120x160", "140x200", "160x230", "200x300"]) {
        expect(desktopSizes.includes(expected), `Desktop ARAP-02 missing ${expected}`);
      }

      // Click + on 160x230 3 times -> Add to Cart -> Generate -> Verify text & JPEG
      const plus160 = dialog.locator('button[aria-label="Tăng 160x230"]');
      await plus160.click();
      await plus160.click();
      await plus160.click();
      await dialog.locator('button:has-text("Thêm vào giỏ")').click();

      await page.locator('button:has-text("Gọi hàng (3)")').click();
      await page.locator('text="Đã sinh đủ"').waitFor({ state: "visible", timeout: 25_000 });

      const preText = (await page.locator("pre").textContent()) ?? "";
      expect(preText.includes("ARAP") && preText.includes("160x230") && preText.includes("02 (3)"), `unexpected text: ${preText}`);
      const renderedCount = await page.locator('img[src^="blob:"]').count();
      expect(renderedCount === 1, `expected 1 rendered JPEG, got ${renderedCount}`);
      await ctx.close();
    });

    await step("03. PWA Mobile /apps/purchasing/mobile (Staff): ARAP — 02 matches Desktop 7 sizes identically", async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await login(page, staffEmail);
      await page.goto(`${BASE}/apps/purchasing/mobile`, { waitUntil: "networkidle" });

      await page.locator('button:has-text("ARAP")').first().click();
      await page.waitForTimeout(400);

      const card02 = page.locator('div.grid > [data-slot="card"]', { hasText: /^ARAP.*02/ }).first();
      await card02.waitFor({ state: "visible", timeout: 15_000 });
      await card02.click();

      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ state: "visible" });
      mobileSizes = await dialog.locator('div.font-mono.text-sm.font-semibold').allTextContents();

      expect(
        JSON.stringify(mobileSizes) === JSON.stringify(desktopSizes),
        `Desktop vs PWA size mismatch: desktop=${desktopSizes.join(",")} mobile=${mobileSizes.join(",")}`
      );
      await ctx.close();
    });
  } finally {
    await browser.close();
    for (const uid of createdUserIds) {
      await db.auth.admin.deleteUser(uid).catch(() => {});
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} PASS`);
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
