// ============================================================
// PHASE 06: Purchasing — Web Share API, Batch Sharing & PWA Asset Tests
// Covers P6.16, P6.17, and P6.18 (static manifest / icons / SW safety).
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  _resetShareInFlightForTests,
  canShareFiles,
  detectShareSupport,
  formatBytes,
  isSecureShareContext,
  SHARE_BATCH_SIZE_OPTIONS,
  shareFiles,
  splitIntoShareBatches,
  sumFileBytes,
} from "./index.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");

function makeJpegFile(name: string, sizeBytes = 1024): File {
  const bytes = new Uint8Array(sizeBytes);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return new File([bytes], name, { type: "image/jpeg" });
}

// ------------------------------------------------------------------ P6.16 Web Share mocks

test("P6.16: isSecureShareContext & detectShareSupport handle insecure/unsupported/single/multi", () => {
  assert.equal(isSecureShareContext({ isSecureContext: false, navigator: {} }), false);
  assert.equal(isSecureShareContext({ isSecureContext: true, navigator: {} }), true);

  const insecure = detectShareSupport(undefined, {
    isSecureContext: false,
    navigator: { share: async () => {}, canShare: () => true },
  });
  assert.equal(insecure.level, "download-only");
  assert.match(insecure.message, /HTTPS/);

  const noApi = detectShareSupport(undefined, {
    isSecureContext: true,
    navigator: {},
  });
  assert.equal(noApi.level, "download-only");

  const multi = detectShareSupport(undefined, {
    isSecureContext: true,
    navigator: { share: async () => {}, canShare: () => true },
  });
  assert.equal(multi.level, "multi-file");

  const singleOnly = detectShareSupport(undefined, {
    isSecureContext: true,
    navigator: {
      share: async () => {},
      canShare: (d) => Array.isArray(d?.files) && d.files.length === 1,
    },
  });
  assert.equal(singleOnly.level, "single-file");

  const throwsCanShare = detectShareSupport(undefined, {
    isSecureContext: true,
    navigator: {
      share: async () => {},
      canShare: () => {
        throw new Error("boom");
      },
    },
  });
  assert.equal(throwsCanShare.level, "download-only");
});

test("P6.16: canShareFiles returns false on empty, insecure, missing API, or throwing canShare", () => {
  const f = makeJpegFile("a.jpg");
  assert.equal(canShareFiles([], { isSecureContext: true, navigator: { share: async () => {}, canShare: () => true } }), false);
  assert.equal(canShareFiles([f], { isSecureContext: false, navigator: { share: async () => {}, canShare: () => true } }), false);
  assert.equal(canShareFiles([f], { isSecureContext: true, navigator: { share: async () => {} } }), false);
  assert.equal(
    canShareFiles([f], {
      isSecureContext: true,
      navigator: {
        share: async () => {},
        canShare: () => {
          throw new TypeError("bad");
        },
      },
    }),
    false
  );
  assert.equal(canShareFiles([f], { isSecureContext: true, navigator: { share: async () => {}, canShare: () => true } }), true);
});

test("P6.16: shareFiles sends pure File[] (no text/url) and returns handed-off without claiming sent to Zalo", async () => {
  _resetShareInFlightForTests();
  const captured: ShareData[] = [];
  const files = [makeJpegFile("1.jpg", 2048), makeJpegFile("2.jpg", 3072)];

  const res = await shareFiles(files, undefined, {
    isSecureContext: true,
    navigator: {
      canShare: () => true,
      share: async (data) => {
        captured.push(data);
      },
    },
  });

  assert.equal(res.status, "handed-off");
  assert.equal(res.fileCount, 2);
  assert.equal(res.totalBytes, 5120);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].files?.length, 2);
  assert.equal(captured[0].text, undefined, "must not attach text by default");
  assert.equal(captured[0].url, undefined, "must never pass URL instead of files");
  assert.doesNotMatch(res.message, /đã gửi sang Zalo thành công/i, "must not falsely claim Zalo sent");
});

test("P6.16: shareFiles handles empty, unsupported, AbortError, NotAllowedError, InvalidStateError, DataError, unknown", async () => {
  _resetShareInFlightForTests();
  const f = makeJpegFile("a.jpg");

  const empty = await shareFiles([], undefined, { isSecureContext: true, navigator: { share: async () => {}, canShare: () => true } });
  assert.equal(empty.status, "invalid-data");

  const unsupported = await shareFiles([f], undefined, { isSecureContext: true, navigator: {} });
  assert.equal(unsupported.status, "unsupported");

  const canShareFalse = await shareFiles([f], undefined, {
    isSecureContext: true,
    navigator: { share: async () => {}, canShare: () => false },
  });
  assert.equal(canShareFalse.status, "unsupported");

  const cases: Array<[string, string]> = [
    ["AbortError", "cancelled-or-unavailable"],
    ["NotAllowedError", "user-activation-required"],
    ["InvalidStateError", "in-progress"],
    ["DataError", "invalid-data"],
    ["CustomError", "failed"],
  ];

  for (const [errName, expectedStatus] of cases) {
    const err = new Error("simulated");
    err.name = errName;
    const res = await shareFiles([f], undefined, {
      isSecureContext: true,
      navigator: {
        canShare: () => true,
        share: async () => {
          throw err;
        },
      },
    });
    assert.equal(res.status, expectedStatus, `error ${errName} -> ${expectedStatus}`);
    assert.equal(res.errorName, errName);
  }
});

test("P6.16: shareFiles single-flight guard blocks double-tap while share sheet is open", async () => {
  _resetShareInFlightForTests();
  const f = makeJpegFile("a.jpg");
  let resolveShare!: () => void;
  const firstPromise = shareFiles([f], undefined, {
    isSecureContext: true,
    navigator: {
      canShare: () => true,
      share: () =>
        new Promise<void>((resolve) => {
          resolveShare = resolve;
        }),
    },
  });

  const second = await shareFiles([f], undefined, {
    isSecureContext: true,
    navigator: { canShare: () => true, share: async () => {} },
  });
  assert.equal(second.status, "in-progress");

  resolveShare();
  const first = await firstPromise;
  assert.equal(first.status, "handed-off");

  // Lock released after completion
  const third = await shareFiles([f], undefined, {
    isSecureContext: true,
    navigator: { canShare: () => true, share: async () => {} },
  });
  assert.equal(third.status, "handed-off");
});

// ------------------------------------------------------------------ P6.17 Batch sharing

test("P6.17: splitIntoShareBatches preserves exact order, no duplicates/drops across 1..100 files", () => {
  assert.deepEqual(SHARE_BATCH_SIZE_OPTIONS, [5, 10, 15, 20]);
  assert.deepEqual(splitIntoShareBatches([], 10), []);

  const counts = [1, 5, 10, 15, 20, 35, 50, 100];
  for (const n of counts) {
    const items = Array.from({ length: n }, (_, i) => `img-${i + 1}`);
    for (const batchSize of SHARE_BATCH_SIZE_OPTIONS) {
      const batches = splitIntoShareBatches(items, batchSize);
      assert.equal(batches.length, Math.ceil(n / batchSize));

      const flattened: string[] = [];
      let expectedStart = 1;
      for (let i = 0; i < batches.length; i++) {
        const b = batches[i];
        assert.equal(b.batchIndex, i);
        assert.equal(b.totalBatches, batches.length);
        assert.equal(b.startNumber, expectedStart);
        assert.equal(b.endNumber, expectedStart + b.items.length - 1);
        assert.ok(b.items.length >= 1 && b.items.length <= batchSize);
        flattened.push(...b.items);
        expectedStart = b.endNumber + 1;
      }

      assert.deepEqual(flattened, items, `exact order & completeness for n=${n}, batchSize=${batchSize}`);
    }
  }
});

test("P6.17: formatBytes and sumFileBytes compute accurate sizes", () => {
  assert.equal(formatBytes(0), "0 KB");
  assert.equal(formatBytes(512), "1 KB");
  assert.equal(formatBytes(250 * 1024), "250 KB");
  assert.equal(formatBytes(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(sumFileBytes([makeJpegFile("a.jpg", 1000), makeJpegFile("b.jpg", 2500)]), 3500);
});

// ------------------------------------------------------------------ P6.18 PWA Manifest, Icons & Scoped SW

test("P6.18: PWA manifest, icons, offline page & scoped SW exist and enforce no-private-cache rules", () => {
  const manifestPath = path.join(ROOT, "public/apps/purchasing/manifest.webmanifest");
  const swPath = path.join(ROOT, "public/apps/purchasing/sw.js");
  const offlinePath = path.join(ROOT, "public/apps/purchasing/offline.html");

  assert.ok(existsSync(manifestPath), "manifest.webmanifest exists");
  assert.ok(existsSync(swPath), "sw.js exists");
  assert.ok(existsSync(offlinePath), "offline.html exists");

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.start_url, "/apps/purchasing/mobile");
  assert.equal(manifest.scope, "/apps/purchasing/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.lang, "vi");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  for (const icon of manifest.icons) {
    const iconFile = path.join(ROOT, "public", icon.src.replace(/^\//, ""));
    assert.ok(existsSync(iconFile), `icon exists: ${icon.src}`);
  }
  assert.ok(existsSync(path.join(ROOT, "public/icons/purchasing/apple-touch-icon-180.png")));

  const swSource = readFileSync(swPath, "utf8");
  assert.match(swSource, /purchasing-pwa-/, "versioned purchasing-only cache prefix");
  assert.match(swSource, /\/api\//, "explicitly excludes /api/");
  assert.match(swSource, /set-cookie/i, "explicitly refuses Set-Cookie responses");
  assert.match(swSource, /no-store/i, "explicitly refuses no-store responses");
  assert.match(swSource, /private/i, "explicitly refuses private responses");
});
