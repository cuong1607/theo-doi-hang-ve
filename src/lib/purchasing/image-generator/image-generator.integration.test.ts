// ============================================================
// PHASE 05: Purchasing Image Engine — real Sharp + Resvg + Storage
// integration tests, old-vs-new renderer comparison & benchmark.
//
// Run: node --env-file=.env.local --test src/lib/purchasing/image-generator/image-generator.integration.test.ts
// ============================================================
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { Resvg } from "@resvg/resvg-js";
import { createClient } from "@supabase/supabase-js";

import { PURCHASING_STORAGE_BUCKET } from "../config.ts";
import { buildOriginalImagePath } from "../catalog/normalizers.ts";
import { buildOverlayLayout } from "./overlay.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error("Thiếu biến môi trường Supabase.");

const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const FONT_PATH = path.resolve(import.meta.dirname, "fonts", "inter-black.ttf");

const createdStoragePaths: string[] = [];

async function renderDirectly(sourceBuffer: Buffer, sizeSummary: string) {
  const meta = await sharp(sourceBuffer).metadata();
  const w = meta.width ?? 800;
  const h = meta.height ?? 800;
  const layout = buildOverlayLayout(sizeSummary, w, h);
  const resvg = new Resvg(layout.svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: "Inter" },
  });
  const overlayPng = Buffer.from(resvg.render().asPng());
  const out = await sharp(sourceBuffer)
    .rotate()
    .flatten({ background: "#ffffff" })
    .composite([{ input: overlayPng, top: 0, left: 0 }])
    .jpeg({ quality: 90 })
    .toBuffer();
  return { buffer: out, width: w, height: h, layout };
}

before(() => {
  assert.ok(fs.existsSync(FONT_PATH), `inter-black.ttf must exist at ${FONT_PATH}`);
});

after(async () => {
  if (createdStoragePaths.length > 0) {
    await admin.storage.from(PURCHASING_STORAGE_BUCKET).remove(createdStoragePaths);
  }
});

test("Test 01, 02, 03, 09: renders real JPEG with text baked into pixels across JPG/PNG/WEBP & aspect ratios", async () => {
  const cases = [
    {
      name: "square JPG 800x800",
      buf: await sharp({ create: { width: 800, height: 800, channels: 3, background: { r: 210, g: 190, b: 170 } } })
        .jpeg({ quality: 92 })
        .toBuffer(),
      summary: "60x90(2)",
      expW: 800,
      expH: 800,
    },
    {
      name: "transparent PNG 900x600 (landscape)",
      buf: await sharp({ create: { width: 900, height: 600, channels: 4, background: { r: 60, g: 140, b: 200, alpha: 0.5 } } })
        .png()
        .toBuffer(),
      summary: "40x60(3) + 50x70 + 60x90(2)",
      expW: 900,
      expH: 600,
    },
    {
      name: "portrait WEBP 600x1000",
      buf: await sharp({ create: { width: 600, height: 1000, channels: 3, background: { r: 40, g: 40, b: 40 } } })
        .webp({ quality: 85 })
        .toBuffer(),
      summary: "40x60",
      expW: 600,
      expH: 1000,
    },
  ];

  for (const c of cases) {
    const res = await renderDirectly(c.buf, c.summary);
    // Valid JPEG magic bytes FF D8 FF
    assert.equal(res.buffer[0], 0xff, `${c.name}: JPEG magic byte 0`);
    assert.equal(res.buffer[1], 0xd8, `${c.name}: JPEG magic byte 1`);
    assert.equal(res.buffer[2], 0xff, `${c.name}: JPEG magic byte 2`);

    const outMeta = await sharp(res.buffer).metadata();
    assert.equal(outMeta.format, "jpeg");
    assert.equal(outMeta.width, c.expW);
    assert.equal(outMeta.height, c.expH);

    // Verify pixels in center changed (proving text is baked into JPEG, not untouched original)
    const [rawOrig, rawOut] = await Promise.all([
      sharp(c.buf).flatten({ background: "#ffffff" }).raw().toBuffer(),
      sharp(res.buffer).raw().toBuffer(),
    ]);
    let changedPixels = 0;
    for (let i = 0; i < Math.min(rawOrig.length, rawOut.length); i += 3) {
      const diff =
        Math.abs(rawOrig[i] - rawOut[i]) +
        Math.abs(rawOrig[i + 1] - rawOut[i + 1]) +
        Math.abs(rawOrig[i + 2] - rawOut[i + 2]);
      if (diff > 60) changedPixels++;
    }
    assert.ok(changedPixels > 500, `${c.name}: expected >500 changed text pixels, got ${changedPixels}`);
  }
});

test("Test 05 & Storage round-trip: upload original -> download from private bucket -> render without mutating original", async () => {
  const gid = "11111111-1111-4111-8111-111111111111";
  const pid = "22222222-2222-4222-8222-222222222229";
  const origPath = buildOriginalImagePath(gid, pid, "jpg");
  const origBuf = await sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 100, g: 160, b: 120 } },
  })
    .jpeg({ quality: 92 })
    .toBuffer();

  const up = await admin.storage.from(PURCHASING_STORAGE_BUCKET).upload(origPath, origBuf, {
    contentType: "image/jpeg",
    upsert: true,
  });
  assert.equal(up.error, null);
  createdStoragePaths.push(origPath);

  const dl = await admin.storage.from(PURCHASING_STORAGE_BUCKET).download(origPath);
  assert.equal(dl.error, null);
  const fetchedBuf = Buffer.from(await dl.data!.arrayBuffer());
  assert.equal(fetchedBuf.byteLength, origBuf.byteLength);

  const rendered = await renderDirectly(fetchedBuf, "60x90(2)");
  assert.ok(rendered.buffer.byteLength > 5000);

  // Confirm original in Storage was untouched
  const dl2 = await admin.storage.from(PURCHASING_STORAGE_BUCKET).download(origPath);
  const refetchBuf = Buffer.from(await dl2.data!.arrayBuffer());
  assert.equal(Buffer.compare(refetchBuf, origBuf), 0, "original image in Storage must never be modified");
});

test("Test 10 & Benchmark (1, 5, 10, 30 images): matches tham-goi-hang overlay style & reports timing", async () => {
  const baseImg = await sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 180, g: 140, b: 100 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();

  // Compare exact SVG geometry against tham-goi-hang formula (800x800, "40x60(3) + 60x90(2)")
  // usableWidth=720, fontSize=64 -> charsPerLine=18; 19 chars wraps cleanly into 2 centered lines!
  const summary = "40x60(3) + 60x90(2)";
  const { buffer: newOut, layout } = await renderDirectly(baseImg, summary);
  assert.equal(layout.fontSize, 64);
  assert.equal(layout.strokeWidth, 8);
  assert.deepEqual(layout.lines, ["40x60(3)", "60x90(2)"]);

  // Benchmark 1, 5, 10, 30 images with concurrency = 3
  const counts = [1, 5, 10, 30];
  const bench: Record<number, { ms: number; avgKb: number }> = {};
  for (const n of counts) {
    const t0 = performance.now();
    let idx = 0;
    let totalBytes = 0;
    const worker = async () => {
      while (idx < n) {
        idx++;
        const r = await renderDirectly(baseImg, "40x60(3) + 60x90(2)");
        totalBytes += r.buffer.byteLength;
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, n) }, () => worker()));
    const ms = Math.round(performance.now() - t0);
    bench[n] = { ms, avgKb: Math.round(totalBytes / n / 1024) };
  }
  console.log("PHASE 05 RENDER BENCHMARK (800x800, concurrency=3):", JSON.stringify(bench));
  assert.ok(newOut.byteLength > 5000);
});
