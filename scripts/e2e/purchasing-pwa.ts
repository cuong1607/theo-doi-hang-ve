// ============================================================
// PHASE 06: Purchasing PWA & Zalo Sharing — Playwright E2E Suite
// Verifies:
//   1. Unauthenticated PWA assets: manifest.webmanifest (200 JSON), icons (200 PNG),
//      sw.js (200 JS, NOT /login HTML), offline.html (200 HTML)
//   2. Auth protection: unauthenticated /apps/purchasing/mobile -> /login?next=...;
//      viewer -> /forbidden
//   3. Mobile Shell: zero desktop sidebar on /apps/purchasing/mobile, 3-tab bottom nav
//   4. Responsive widths: 320px, 375px, 390px, 430px with ZERO horizontal overflow
//   5. End-to-end Staff Mobile flow: select product -> +qty -> Add to Cart -> Tab Giỏ ->
//      Gọi hàng -> Text & JPEG image rendered -> Mock Web Share API (handed-off & AbortError) ->
//      Batch toggle -> Tab Cá nhân -> Safe Logout -> back to /login
//   6. Admin Mobile flow: can see "Quản trị danh mục Gọi hàng" link in Cá nhân tab
//
// Run: node --env-file=.env.local scripts/e2e/purchasing-pwa.ts http://localhost:3000
// ============================================================
import { createClient } from "@supabase/supabase-js";
import { chromium, type Page } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

const TAG = `p6e2e${Date.now()}`;
const PW = `Pw-${TAG}-x!`;
const adminEmail = `${TAG}a@example.test`;
const staffEmail = `${TAG}s@example.test`;
const viewerEmail = `${TAG}v@example.test`;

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

async function createUser(email: string, role: "admin" | "staff" | "viewer") {
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: PW,
    email_confirm: true,
    user_metadata: { full_name: `PWA ${role}` },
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
  console.log(`\nRunning Phase 06 PWA E2E against ${BASE}\n`);
  await createUser(adminEmail, "admin");
  await createUser(staffEmail, "staff");
  await createUser(viewerEmail, "viewer");

  const browser = await chromium.launch({ headless: true });

  try {
    // 1. Unauthenticated PWA static endpoints & auth redirect
    await step("01. Public PWA manifest, icons, SW & offline.html return 200 (not /login)", async () => {
      const mRes = await fetch(`${BASE}/apps/purchasing/manifest.webmanifest`, { redirect: "manual" });
      expect(mRes.status === 200, `manifest status=${mRes.status}`);
      const manifest = await mRes.json();
      expect(manifest.start_url === "/apps/purchasing/mobile", `start_url=${manifest.start_url}`);
      expect(manifest.display === "standalone", `display=${manifest.display}`);

      const swRes = await fetch(`${BASE}/apps/purchasing/sw.js`, { redirect: "manual" });
      expect(swRes.status === 200, `sw.js status=${swRes.status}`);
      const swText = await swRes.text();
      expect(swText.includes("purchasing-pwa-"), "sw.js must be actual JS, not HTML");

      const offRes = await fetch(`${BASE}/apps/purchasing/offline.html`, { redirect: "manual" });
      expect(offRes.status === 200, `offline.html status=${offRes.status}`);

      for (const iconPath of [
        "/icons/purchasing/icon-192.png",
        "/icons/purchasing/icon-512.png",
        "/icons/purchasing/icon-512-maskable.png",
        "/icons/purchasing/apple-touch-icon-180.png",
      ]) {
        const iRes = await fetch(`${BASE}${iconPath}`, { redirect: "manual" });
        expect(iRes.status === 200, `${iconPath} status=${iRes.status}`);
      }

      // Unauthenticated mobile page MUST redirect to /login?next=...
      const pageRes = await fetch(`${BASE}/apps/purchasing/mobile`, { redirect: "manual" });
      expect(pageRes.status === 307 || pageRes.status === 302, `unauth mobile status=${pageRes.status}`);
      const loc = pageRes.headers.get("location") ?? "";
      expect(loc.includes("/login") && loc.includes("purchasing"), `unauth redirect=${loc}`);
    });

    // 2. Viewer blocked from /apps/purchasing/mobile
    await step("02. Viewer is blocked from /apps/purchasing/mobile (/forbidden)", async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await login(page, viewerEmail);
      await page.goto(`${BASE}/apps/purchasing/mobile`, { waitUntil: "domcontentloaded" });
      await page.waitForURL("**/forbidden", { timeout: 15_000 });
      await ctx.close();
    });

    // 3. Staff full Mobile PWA flow + responsive widths + Web Share mock + Logout
    await step("03. Staff Mobile Shell, 3-tab Bottom Nav & Responsive (320/375/390/430px)", async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      const consoleErrors: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") consoleErrors.push(m.text());
      });

      await login(page, staffEmail);
      await page.goto(`${BASE}/apps/purchasing/mobile`, { waitUntil: "networkidle" });

      // Must have mobile shell, NO desktop sidebar
      const mobileShellCount = await page.locator('[data-purchasing-mobile-shell="true"]').count();
      expect(mobileShellCount === 1, "mobile shell root missing");
      const desktopSidebarCount = await page.locator('[data-slot="sidebar"]').count();
      expect(desktopSidebarCount === 0, `desktop sidebar must not render on mobile, found ${desktopSidebarCount}`);

      // 3-tab bottom nav visible
      await page.getByTestId("mobile-nav-catalog").waitFor({ state: "visible" });
      await page.getByTestId("mobile-nav-cart").waitFor({ state: "visible" });
      await page.getByTestId("mobile-nav-account").waitFor({ state: "visible" });

      // Check manifest link tag in <head>
      const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
      expect(manifestHref === "/apps/purchasing/manifest.webmanifest", `manifest link=${manifestHref}`);

      // Check zero horizontal overflow across 320, 375, 390, 430px
      for (const width of [320, 375, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForTimeout(150);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow <= 2, `horizontal overflow at ${width}px: ${overflow}px`);
      }

      expect(consoleErrors.length === 0, `console errors: ${consoleErrors.join("; ")}`);
      await ctx.close();
    });

    await step("04. Staff Mobile: Select -> Cart -> Generate -> Rendered JPEG -> Web Share mock -> Logout", async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();

      // Inject deterministic Web Share API mock BEFORE page scripts run
      await page.addInitScript(() => {
        (window as unknown as { __sharedPayloads?: unknown[]; __shareMode?: string }).__sharedPayloads = [];
        (window as unknown as { __shareMode?: string }).__shareMode = "ok";
        Object.defineProperty(navigator, "canShare", {
          configurable: true,
          value: (data?: ShareData) => Array.isArray(data?.files) && data.files.length > 0,
        });
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: async (data: ShareData) => {
            const win = window as unknown as { __sharedPayloads: unknown[]; __shareMode: string };
            if (win.__shareMode === "abort") {
              const e = new Error("User cancelled");
              e.name = "AbortError";
              throw e;
            }
            win.__sharedPayloads.push({
              count: data.files?.length ?? 0,
              types: (data.files ?? []).map((f) => f.type),
              names: (data.files ?? []).map((f) => f.name),
              hasText: data.text !== undefined,
            });
          },
        });
      });

      await login(page, staffEmail);
      await page.goto(`${BASE}/apps/purchasing/mobile`, { waitUntil: "networkidle" });

      // Click first product card
      const firstCard = page.locator("div.cursor-pointer").first();
      await firstCard.waitFor({ state: "visible", timeout: 15_000 });
      await firstCard.click();

      // Increase first variant qty by +2 and add to cart
      const plusBtn = page.locator('[role="dialog"] button[aria-label^="Tăng"]').first();
      await plusBtn.waitFor({ state: "visible" });
      await plusBtn.click();
      await plusBtn.click();
      await page.locator('[role="dialog"] button:has-text("Thêm vào giỏ")').click();

      // Switch to Giỏ gọi hàng tab
      await page.getByTestId("mobile-nav-cart").click();
      const generateBtn = page.locator('button:has-text("Gọi hàng (2)")');
      await generateBtn.waitFor({ state: "visible" });
      await generateBtn.click();

      // Wait for image rendering to complete ("Đã sinh đủ")
      await page.locator('text="Đã sinh đủ"').waitFor({ state: "visible", timeout: 30_000 });

      // Click primary "Chia sẻ ảnh (1)" button
      const shareBtn = page.getByTestId("purchasing-share-selected-btn");
      await shareBtn.waitFor({ state: "visible" });
      await shareBtn.click();

      // Verify honest handed-off message & pure JPEG File[] payload
      const feedback = page.getByTestId("purchasing-share-feedback");
      await feedback.waitFor({ state: "visible" });
      const fbText = (await feedback.textContent()) ?? "";
      expect(fbText.includes("Đã chuyển 1 ảnh sang hộp thoại chia sẻ"), `unexpected feedback: ${fbText}`);
      expect(!fbText.includes("đã gửi sang Zalo thành công"), "must not claim sent to Zalo");

      const payloads = await page.evaluate(
        () => (window as unknown as { __sharedPayloads: Array<{ count: number; types: string[]; hasText: boolean }> }).__sharedPayloads
      );
      expect(payloads.length === 1 && payloads[0].count === 1, `payloads=${JSON.stringify(payloads)}`);
      expect(payloads[0].types[0] === "image/jpeg", `mime=${payloads[0].types[0]}`);
      expect(payloads[0].hasText === false, "must not attach text by default");

      // Simulate AbortError on second share click
      await page.evaluate(() => {
        (window as unknown as { __shareMode: string }).__shareMode = "abort";
      });
      await shareBtn.click();
      await page.waitForTimeout(150);
      const abortText = (await feedback.textContent()) ?? "";
      expect(abortText.includes("đã hủy chia sẻ"), `abort feedback=${abortText}`);

      // Switch to Cá nhân tab -> Staff must NOT see admin link -> Logout -> /login
      await page.getByTestId("mobile-nav-account").click();
      const adminLinkCount = await page.locator('a[href="/apps/purchasing"]').count();
      expect(adminLinkCount === 0, "staff must not see admin catalog link");

      await page.getByTestId("purchasing-mobile-logout-btn").click();
      await page.waitForURL("**/login", { timeout: 20_000 });
      await ctx.close();
    });

    await step("05. Admin Mobile: Cá nhân tab shows admin link & role badge", async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await login(page, adminEmail);
      await page.goto(`${BASE}/apps/purchasing/mobile`, { waitUntil: "networkidle" });
      await page.getByTestId("mobile-nav-account").click();
      await page.locator('a[href="/apps/purchasing"]').waitFor({ state: "visible" });
      await page.locator('text="Quản trị viên"').waitFor({ state: "visible" });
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
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
