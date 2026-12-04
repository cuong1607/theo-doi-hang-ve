// ============================================================
// PHASE 03: Purchasing Catalog & Import — pure unit tests.
// Run: node --test src/lib/purchasing/catalog/catalog.test.ts
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";

import { PURCHASING_MAX_IMAGE_BYTES } from "../config.ts";
import {
  canonicalProductNameKey,
  normalizePatternName,
  normalizeSize,
  parseSizesInput,
} from "./normalizers.ts";
import {
  isIgnoredSystemPath,
  parseRelativeImportPath,
  scanImportFiles,
} from "./import-parser.ts";

test("canonicalProductNameKey: preserves Vietnamese diacritics & leading zeros, folds case/spaces", () => {
  assert.equal(canonicalProductNameKey("Chó  Tai Dài"), "chó tai dài");
  assert.notEqual(canonicalProductNameKey("bếp"), canonicalProductNameKey("bep"), "must not auto-merge distinct diacritics");
  assert.notEqual(canonicalProductNameKey("02"), canonicalProductNameKey("2"), "must preserve leading zero 02");
  assert.notEqual(canonicalProductNameKey("08"), canonicalProductNameKey("8"), "must preserve leading zero 08");
  // Folded key still groups them for search / similarity warnings
  assert.equal(normalizePatternName("bếp"), normalizePatternName("bep"));
});

test("normalizeSize & parseSizesInput: handles common formats and deduplicates", () => {
  assert.equal(normalizeSize("40x60"), "40x60");
  assert.equal(normalizeSize("40X60"), "40x60");
  assert.equal(normalizeSize("40 × 60"), "40x60");
  assert.equal(normalizeSize("40cmx60cm"), "40x60");
  assert.equal(normalizeSize("1m2x1m6"), "120x160");

  const parsed = parseSizesInput("40x60, 40X60, 50cmx70cm\n60 × 90");
  assert.deepEqual(
    parsed.map((s) => s.size),
    ["40x60", "50x70", "60x90"]
  );
});

test("isIgnoredSystemPath: ignores Thumbs.db, desktop.ini, .DS_Store, __MACOSX, dotfiles", () => {
  assert.equal(isIgnoredSystemPath("CCSILI/Thumbs.db"), true);
  assert.equal(isIgnoredSystemPath("products/CCSILI/desktop.ini"), true);
  assert.equal(isIgnoredSystemPath("__MACOSX/CCSILI/._ball 02.jpg"), true);
  assert.equal(isIgnoredSystemPath("CCSILI/.DS_Store"), true);
  assert.equal(isIgnoredSystemPath("CCSILI/chó tai dài.jpg"), false);
});

test("parseRelativeImportPath: 1 group folder, multi-group parent folder, flat fallback, preserves diacritics & 02/08", () => {
  const single = parseRelativeImportPath("CCSILI/chó tai dài.jpg");
  assert.equal(single.groupCode, "CCSILI");
  assert.equal(single.productName, "chó tai dài");
  assert.equal(single.error, undefined);

  const multi = parseRelativeImportPath("products/BACAU/08.jpg");
  assert.equal(multi.groupCode, "BACAU");
  assert.equal(multi.productName, "08");

  const flat = parseRelativeImportPath("02.png", "TET");
  assert.equal(flat.groupCode, "TET");
  assert.equal(flat.productName, "02");

  const missingGroup = parseRelativeImportPath("02.png");
  assert.ok(missingGroup.error);
});

test("scanImportFiles: filters system & non-image files, validates size bounds", () => {
  const result = scanImportFiles(
    [
      { clientId: "1", relativePath: "products/CCSILI/chó tai dài.jpg", fileName: "chó tai dài.jpg", fileSize: 120_000, mimeType: "image/jpeg" },
      { clientId: "2", relativePath: "products/CCSILI/Thumbs.db", fileName: "Thumbs.db", fileSize: 5000, mimeType: "" },
      { clientId: "3", relativePath: "products/CCSILI/readme.txt", fileName: "readme.txt", fileSize: 100, mimeType: "text/plain" },
      { clientId: "4", relativePath: "products/BALI/02.png", fileName: "02.png", fileSize: PURCHASING_MAX_IMAGE_BYTES + 10, mimeType: "image/png" },
      { clientId: "5", relativePath: "products/BALI/08.jpg", fileName: "08.jpg", fileSize: 0, mimeType: "image/jpeg" },
    ],
    { maxBytes: PURCHASING_MAX_IMAGE_BYTES }
  );

  assert.equal(result.ignoredSystemCount, 1);
  assert.equal(result.ignoredNonImageCount, 1);
  assert.equal(result.entries.length, 3);
  assert.equal(result.entries[0].error, undefined);
  assert.equal(result.entries[0].productName, "chó tai dài");
  assert.ok(result.entries[1].error?.includes("quá lớn"));
  assert.ok(result.entries[2].error?.includes("rỗng"));
});
