// ============================================================
// PHASE 05: Purchasing — SVG Overlay Builder (pure).
//
// Directly inherited from tham-goi-hang (commit be61558):
//   lib/bali-image/renderer.ts -> escapeXml(), buildOverlaySVG()
//
// Preserves exact visual style:
//   - Font: Inter Black (font-family="Inter", font-weight="900")
//   - Fill: white, Stroke: black (paint-order="stroke fill")
//   - Centered horizontally & vertically
//   - Font size: ~8% of image width, clamped to [24, 200]
//   - Stroke width: max(3, round(fontSize * 0.12))
//   - Horizontal padding: 5% each side (usableWidth = 90% width)
//   - Wraps cleanly at " + " boundaries (never leaves "+" alone)
//   - Safe shrink fallback ONLY if a single line still exceeds usableWidth
//     or total text height exceeds 85% of image height
// ============================================================

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface OverlayLayoutResult {
  svg: string;
  lines: string[];
  fontSize: number;
  strokeWidth: number;
}

/**
 * Wraps `sizeSummary` at `" + "` tokens so quantities are never split
 * and `"+"` never sits alone on a line.
 */
function wrapSummaryLines(sizeSummary: string, usableWidth: number, fontSize: number): string[] {
  const parts = sizeSummary
    .split(" + ")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return [];

  // Same character width ratio as tham-goi-hang/lib/bali-image/renderer.ts
  const charsPerLine = Math.max(4, Math.floor(usableWidth / (fontSize * 0.6)));
  const lines: string[] = [];
  let cur = "";

  for (const part of parts) {
    const candidate = cur ? `${cur} + ${part}` : part;
    if (candidate.length > charsPerLine && cur) {
      lines.push(cur);
      cur = part;
    } else {
      cur = candidate;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function buildOverlayLayout(
  sizeSummary: string,
  imgWidth: number,
  imgHeight: number
): OverlayLayoutResult {
  const safeW = Math.max(64, Math.round(imgWidth));
  const safeH = Math.max(64, Math.round(imgHeight));
  const padX = Math.round(safeW * 0.05);
  const usableWidth = Math.max(40, safeW - padX * 2);

  // Inherited base formula: 8% of image width, clamped in [24, 200]
  let fontSize = Math.max(24, Math.min(200, Math.round(safeW * 0.08)));
  let lines = wrapSummaryLines(sizeSummary, usableWidth, fontSize);

  // Guard against extremely long single tokens or tall multi-line blocks overflowing the image
  const minReadableFont = Math.max(18, Math.round(safeW * 0.04));
  while (fontSize > minReadableFont && lines.length > 0) {
    const maxLineChars = Math.max(...lines.map((l) => l.length));
    const estLineW = maxLineChars * fontSize * 0.62;
    const estTotalH = lines.length * fontSize * 1.4;
    if (estLineW <= usableWidth && estTotalH <= safeH * 0.85) break;
    fontSize = Math.max(minReadableFont, Math.round(fontSize * 0.9));
    lines = wrapSummaryLines(sizeSummary, usableWidth, fontSize);
  }

  const strokeWidth = Math.max(3, Math.round(fontSize * 0.12));
  const lineH = fontSize * 1.4;
  const totalTextH = lines.length * lineH;
  const startY = (safeH - totalTextH) / 2 + fontSize;

  const textLines = lines
    .map((line, i) => {
      const y = startY + i * lineH;
      return `<text
        x="${safeW / 2}"
        y="${y}"
        text-anchor="middle"
        dominant-baseline="auto"
        font-family="Inter"
        font-size="${fontSize}"
        font-weight="900"
        fill="white"
        stroke="black"
        stroke-width="${strokeWidth}"
        paint-order="stroke fill"
      >${escapeXml(line)}</text>`;
    })
    .join("\n");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${safeH}">
  ${textLines}
</svg>`;

  return { svg, lines, fontSize, strokeWidth };
}

export function buildOverlaySVG(sizeSummary: string, imgWidth: number, imgHeight: number): string {
  return buildOverlayLayout(sizeSummary, imgWidth, imgHeight).svg;
}

/**
 * Build a safe Unicode-preserving output filename (`GROUP_ProductName.jpg`),
 * stripping path traversal and OS-unsafe characters while keeping Vietnamese text.
 */
export function buildSafeOutputFileName(
  groupCode: string,
  productName: string,
  fallbackProductId?: string
): string {
  const safeGroup = groupCode.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase() || "GROUP";
  const safeName = productName
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\.+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

  const base = safeName || (fallbackProductId ? fallbackProductId.slice(0, 8) : "mau");
  return `${safeGroup}_${base}.jpg`;
}
