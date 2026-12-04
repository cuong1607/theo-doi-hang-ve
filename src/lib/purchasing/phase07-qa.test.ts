// ============================================================
// PHASE 07: Purchasing QA — Business Scenario (P7.08), Security (P7.13),
// Client/Server Boundary Audit (P7.05), and Load Benchmark (P7.14).
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { Resvg } from "@resvg/resvg-js";

import { safeNextPath } from "../auth/redirect.ts";
import { buildNormalizedCallSnapshot } from "./calling-engine/normalize.ts";
import { cartDraftStorageKey } from "./cart/storage.ts";
import { buildOverlayLayout, buildSafeOutputFileName, escapeXml } from "./image-generator/overlay.ts";
import { renderImagesRequestSchema, type CallItem } from "./types.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const FONT_PATH = path.resolve(import.meta.dirname, "image-generator/fonts/inter-black.ttf");

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, out);
    else if (/\.(ts|tsx)$/.test(p)) out.push(p);
  }
  return out;
}

// ------------------------------------------------------------------ P7.08 Business Scenario

test("P7.08: Business Scenario ARAP (02: 80x200x2, 160x230x3; 03: 100x150x1) + BALI (hoa 01: 120x160x2)", () => {
  const items: CallItem[] = [
    {
      groupId: "g-arap",
      groupCode: "ARAP",
      groupSortOrder: 10,
      productId: "p-arap-02",
      productName: "02",
      productNormalizedName: "02",
      productSortOrder: 2,
      imagePath: "originals/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002.jpg",
      variantId: "v-arap-02-80x200",
      size: "80x200",
      displaySize: "80x200",
      sizeSortOrder: 30,
      quantity: 2,
    },
    {
      groupId: "g-arap",
      groupCode: "ARAP",
      groupSortOrder: 10,
      productId: "p-arap-02",
      productName: "02",
      productNormalizedName: "02",
      productSortOrder: 2,
      imagePath: "originals/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002.jpg",
      variantId: "v-arap-02-160x230",
      size: "160x230",
      displaySize: "160x230",
      sizeSortOrder: 60,
      quantity: 3,
    },
    {
      groupId: "g-arap",
      groupCode: "ARAP",
      groupSortOrder: 10,
      productId: "p-arap-03",
      productName: "03",
      productNormalizedName: "03",
      productSortOrder: 3,
      imagePath: "originals/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000003.jpg",
      variantId: "v-arap-03-100x150",
      size: "100x150",
      displaySize: "100x150",
      sizeSortOrder: 10,
      quantity: 1,
    },
    {
      groupId: "g-bali",
      groupCode: "BALI",
      groupSortOrder: 20,
      productId: "p-bali-hoa01",
      productName: "hoa 01",
      productNormalizedName: "hoa 01",
      productSortOrder: 1,
      imagePath: "originals/00000000-0000-0000-0000-000000000002/00000000-0000-0000-0000-000000000004.jpg",
      variantId: "v-bali-hoa01-120x160",
      size: "120x160",
      displaySize: "120x160",
      sizeSortOrder: 40,
      quantity: 2,
    },
  ];

  const snap = buildNormalizedCallSnapshot(items);
  assert.equal(snap.summary.groupCount, 2);
  assert.equal(snap.summary.productCount, 3);
  assert.equal(snap.summary.variantCount, 4);
  assert.equal(snap.summary.totalQuantity, 8);
  assert.equal(snap.summary.imageCount, 3);
  assert.equal(snap.imageJobs.length, 3);

  assert.equal(
    snap.text,
    [
      "ARAP",
      "100x150: 03",
      "80x200: 02 (2)",
      "160x230: 02 (3)",
      "",
      "BALI",
      "120x160: hoa 01 (2)",
    ].join("\n")
  );

  const job02 = snap.imageJobs.find((j) => j.productId === "p-arap-02")!;
  const job03 = snap.imageJobs.find((j) => j.productId === "p-arap-03")!;
  const jobBali = snap.imageJobs.find((j) => j.productId === "p-bali-hoa01")!;
  assert.equal(job02.sizeSummary, "80x200(2) + 160x230(3)");
  assert.equal(job03.sizeSummary, "100x150");
  assert.equal(jobBali.sizeSummary, "120x160(2)");
});

// ------------------------------------------------------------------ P7.13 Security & P7.05 Client/Server Boundary

test("P7.13: Input validation, path traversal, SVG/XML injection, open redirect & cross-account draft isolation", () => {
  const validUuid = "11111111-1111-4111-8111-111111111111";

  // Reject negative, zero, decimal, over-limit, invalid UUID
  assert.equal(renderImagesRequestSchema.safeParse({ items: [{ productId: validUuid, variantId: validUuid, quantity: -1 }] }).success, false);
  assert.equal(renderImagesRequestSchema.safeParse({ items: [{ productId: validUuid, variantId: validUuid, quantity: 0 }] }).success, false);
  assert.equal(renderImagesRequestSchema.safeParse({ items: [{ productId: validUuid, variantId: validUuid, quantity: 1.5 }] }).success, false);
  assert.equal(renderImagesRequestSchema.safeParse({ items: [{ productId: validUuid, variantId: validUuid, quantity: 1000 }] }).success, false);
  assert.equal(renderImagesRequestSchema.safeParse({ items: [{ productId: "not-a-uuid", variantId: validUuid, quantity: 1 }] }).success, false);

  // Path traversal sanitization
  const safeName = buildSafeOutputFileName("../../etc", "../passwd<script>.jpg");
  assert.ok(!safeName.includes(".."), `traversal not stripped: ${safeName}`);
  assert.ok(!safeName.includes("/") && !safeName.includes("\\"), `slashes not stripped: ${safeName}`);
  assert.ok(safeName.endsWith(".jpg"));

  // SVG/XML injection neutralized
  const xss = `<script>alert("xss")</script>&'`;
  const escaped = escapeXml(xss);
  assert.ok(!escaped.includes("<script>"));
  const layout = buildOverlayLayout(xss, 800, 800);
  assert.ok(!layout.svg.includes("<script>"));

  // Open redirect refused
  assert.equal(safeNextPath("https://evil.com/phish"), "/apps");
  assert.equal(safeNextPath("//evil.com"), "/apps");
  assert.equal(safeNextPath("/apps/purchasing/mobile"), "/apps/purchasing/mobile");

  // Cross-account draft key isolation
  assert.notEqual(cartDraftStorageKey("user-a"), cartDraftStorageKey("user-b"));
});

test("P7.05: Client components NEVER import sharp, @resvg/resvg-js, font-loader, or supabase/admin", () => {
  const files = walkFiles(path.join(ROOT, "src/components/purchasing"));
  assert.ok(files.length >= 6);
  const forbidden = /from\s+["'](sharp|@resvg\/resvg-js|.*font-loader|.*supabase\/admin)["']/;
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    if (src.includes('"use client"') || src.includes("'use client'")) {
      assert.doesNotMatch(src, forbidden, `Client component imports server-only module: ${path.relative(ROOT, f)}`);
    }
  }
});

// ------------------------------------------------------------------ P7.14 Performance & Load Benchmark

test("P7.14: Calling Engine load benchmark (10, 50, 100, 300 variants) & Image render benchmark (1, 5, 10, 30, 50)", async () => {
  const callingBench: Record<number, { ms: number; imageCount: number; textChars: number }> = {};

  for (const count of [10, 50, 100, 300]) {
    const items: CallItem[] = Array.from({ length: count }, (_, i) => {
      const gIdx = i % 5;
      const pIdx = Math.floor(i / 3);
      return {
        groupId: `g-${gIdx}`,
        groupCode: `GRP${gIdx + 1}`,
        groupSortOrder: gIdx * 10,
        productId: `p-${pIdx}`,
        productName: `Mẫu ${String(pIdx + 1).padStart(3, "0")}`,
        productNormalizedName: `mau ${String(pIdx + 1).padStart(3, "0")}`,
        productSortOrder: pIdx,
        imagePath: null,
        variantId: `v-${i}`,
        size: `${60 + (i % 7) * 20}x${90 + (i % 7) * 30}`,
        displaySize: `${60 + (i % 7) * 20}x${90 + (i % 7) * 30}`,
        sizeSortOrder: (i % 7) * 10,
        quantity: (i % 5) + 1,
      };
    });

    const t0 = performance.now();
    const snap = buildNormalizedCallSnapshot(items);
    const ms = Number((performance.now() - t0).toFixed(2));
    callingBench[count] = { ms, imageCount: snap.imageJobs.length, textChars: snap.text.length };
    assert.ok(ms < 500, `Calling snapshot for ${count} variants took ${ms}ms (>500ms)`);
  }

  console.log("PHASE 07 CALLING BENCHMARK (ms):", JSON.stringify(callingBench));

  // Image render benchmark (concurrency = 3, 800x800 source JPEG)
  const sourceJpeg = await sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 235, g: 225, b: 220 } },
  })
    .jpeg({ quality: 88 })
    .toBuffer();

  async function renderOne(label: string) {
    const t0 = performance.now();
    const layout = buildOverlayLayout(label, 800, 800);
    const png = new Resvg(layout.svg, {
      font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: "Inter" },
    })
      .render()
      .asPng();
    const out = await sharp(sourceJpeg)
      .composite([{ input: png, top: 0, left: 0 }])
      .jpeg({ quality: 90 })
      .toBuffer();
    return { ms: performance.now() - t0, bytes: out.byteLength };
  }

  const imageBench: Record<number, { totalMs: number; avgMs: number; p95Ms: number; avgKb: number }> = {};
  for (const batchCount of [1, 5, 10, 30, 50]) {
    const latencies: number[] = [];
    let totalBytes = 0;
    const tStart = performance.now();
    let cursor = 0;
    async function worker() {
      while (cursor < batchCount) {
        const idx = cursor++;
        const r = await renderOne(`80x200(2) + 160x230(${(idx % 5) + 1})`);
        latencies.push(r.ms);
        totalBytes += r.bytes;
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, batchCount) }, () => worker()));
    const totalMs = Math.round(performance.now() - tStart);
    latencies.sort((a, b) => a - b);
    const p95Idx = Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95));
    imageBench[batchCount] = {
      totalMs,
      avgMs: Math.round(latencies.reduce((s, x) => s + x, 0) / latencies.length),
      p95Ms: Math.round(latencies[p95Idx]),
      avgKb: Math.round(totalBytes / batchCount / 1024),
    };
  }

  console.log("PHASE 07 IMAGE BENCHMARK (800x800, concurrency=3):", JSON.stringify(imageBench));
  assert.ok(imageBench[50].totalMs < 15_000, "50 images rendered under 15s locally");
});
