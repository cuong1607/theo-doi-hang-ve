// ============================================================
// PHASE 05: Purchasing — Server-only Inter Black Font Loader.
//
// Reads `inter-black.ttf` directly from the bundled directory
// (included via `outputFileTracingIncludes` in next.config.ts).
// Never writes temporary files into `process.cwd()`.
// ============================================================
import "server-only";

import fs from "node:fs";
import path from "node:path";

let cachedFontPath: string | null = null;

export class ImageFontError extends Error {
  readonly code = "font_error" as const;
  constructor(message: string) {
    super(message);
    this.name = "ImageFontError";
  }
}

export function resolveInterBlackFontPath(): string {
  // Font file is explicitly included via `outputFileTracingIncludes` in next.config.ts;
  // `turbopackIgnore: true` prevents Turbopack NFT from tracing the entire repository.
  if (cachedFontPath && fs.existsSync(/*turbopackIgnore: true*/ cachedFontPath)) {
    return cachedFontPath;
  }

  const candidates: string[] = [
    path.join(process.cwd(), "src", "lib", "purchasing", "image-generator", "fonts", "inter-black.ttf"),
  ];
  if (typeof import.meta !== "undefined" && typeof import.meta.dirname === "string") {
    candidates.push(path.resolve(import.meta.dirname, "fonts", "inter-black.ttf"));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(/*turbopackIgnore: true*/ candidate)) {
      cachedFontPath = candidate;
      return candidate;
    }
  }

  throw new ImageFontError("Không tìm thấy font Inter Black để render ảnh.");
}
