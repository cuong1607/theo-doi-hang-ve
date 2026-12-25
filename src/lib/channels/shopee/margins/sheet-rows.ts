// MARGIN-1: Excel worksheet → plain cell values (row 1 first). Type-only import:
// the exceljs bundle itself is loaded on demand by the upload form.
import type { CellValue, Worksheet } from "exceljs";

function plain(v: CellValue): unknown {
  if (v === null || typeof v !== "object" || v instanceof Date) return v;
  if ("result" in v) return v.result ?? null;
  if ("richText" in v) return v.richText.map((t) => t.text).join("");
  if ("text" in v) return v.text;
  return null;
}

export function sheetRows(sheet: Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, r) => {
    const cells: unknown[] = [];
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      cells[c - 1] = plain(cell.value);
    });
    rows[r - 1] = cells;
  });
  return rows;
}
