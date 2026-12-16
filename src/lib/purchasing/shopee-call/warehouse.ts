import { normalizeSize } from "../catalog/normalizers.ts";
import type { CallLine, PatternLine } from "./report.ts";

export const WAREHOUSE_TABS = [
  { sku: "tham_bali_to", gid: "0", title: "Thảm bali" },
  { sku: "tham_cuu_to", gid: "346944925", title: "tham_cuu_chan_giuong" },
] as const;
export interface StockEntry {
  parentSku: CallLine["parentSku"]; group: string; pattern: string; size: string; cell: string;
  /** Pieces the sheet states for this pattern (no suffix = 1). Absent on older runs. */
  quantity?: number;
  /** Pieces the call lines ask for; set on matches only. */
  needed?: number;
}
export interface StockIssue { cell: string; reason: string }
export interface WarehouseCheck {
  checkedAt: string;
  matches: StockEntry[];
  sources: Array<{ sku: CallLine["parentSku"]; title: string; status: "ok" | "unavailable"; issues: number; issueCells?: string[] }>;
}

/** Bounded RFC 4180 reader; quoted commas/newlines and escaped quotes are data. */
export function parseWarehouseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], value = "", quoted = false;
  const field = () => { row.push(value); value = ""; if (row.length > 64) throw new Error("warehouse_csv_too_large"); };
  const record = () => { field(); rows.push(row); row = []; if (rows.length > 5000) throw new Error("warehouse_csv_too_large"); };
  const text = csv.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') quoted = false;
      else value += c;
    } else if (c === '"') {
      if (value) throw new Error("warehouse_csv_invalid");
      quoted = true;
    } else if (c === ",") field();
    else if (c === "\n" || c === "\r") { record(); if (c === "\r" && text[i + 1] === "\n") i++; }
    else value += c;
  }
  if (quoted) throw new Error("warehouse_csv_invalid");
  if (value || row.length) record();
  return rows;
}

export function stockPatternKey(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("vi-VN").trim()
    .replace(/(^|[\s_\-])0+(?=\d)/g, "$1")
    .replace(/[\s_\-–—]+/g, "");
}
function groupKey(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").replace(/[\s_\-]+/g, "").toUpperCase();
}
function sizeKey(value: string): string | null {
  if (/^bếp(?:\s+cừu)?$/iu.test(value.trim())) return "Bếp Cừu";
  const size = normalizeSize(value.trim());
  return /^\d+x\d+$/.test(size) ? size : null;
}
function columnName(index: number): string {
  let name = "", n = index + 1;
  while (n > 0) { n--; name = String.fromCharCode(65 + n % 26) + name; n = Math.floor(n / 26); }
  return name;
}

function cellPatterns(value: string): { patterns: Array<{ pattern: string; quantity: number }>; ambiguous: boolean } {
  const tokens: string[] = [];
  let current = "", depth = 0, ambiguous = false;
  for (const c of value) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (depth < 0) ambiguous = true;
    if ((c === "," || c === ";" || c === "\n" || c === "\r") && depth === 0) { tokens.push(current); current = ""; }
    else current += c;
  }
  tokens.push(current);
  if (depth !== 0 || ambiguous) return { patterns: [], ambiguous: true };
  const patterns: Array<{ pattern: string; quantity: number }> = [];
  for (const token of tokens) {
    let pattern = token.trim(), count = 1;
    if (!pattern) continue;
    if (/404\s+not\s+found|^#(?:REF!|N\/A|VALUE!|ERROR!)|https?:\/\//iu.test(pattern)) { ambiguous = true; continue; }
    // Dots such as "3.8" / "16 (4). 17 (2)" are ambiguous, not proof of stock.
    if (/\d\s*\.\s*\d|\)\s*\.\s*\d/.test(pattern)) { ambiguous = true; continue; }
    const quantity = pattern.match(/\s*\((\d+)\)\s*$/) ?? pattern.match(/\s+[x×]\s*(\d+)\s*$/i);
    if (quantity) {
      count = Number(quantity[1]);
      if (count === 0) continue;
      pattern = pattern.slice(0, quantity.index).trim();
    }
    if (!pattern || pattern.length > 500 || !Number.isSafeInteger(count) || count > 10000) { ambiguous = true; continue; }
    // A pattern without "(n)" / "x n" is one piece, never "enough for any order".
    patterns.push({ pattern, quantity: count });
  }
  return { patterns, ambiguous };
}

/** The two supplied tabs have different matrix layouts. No fuzzy group matching. */
export function parseWarehouseGrid(rows: readonly (readonly unknown[])[], sku: CallLine["parentSku"]) {
  const entries: StockEntry[] = [], issues: StockIssue[] = [];
  const header = rows[0] ?? [];
  const sizes = header.map((v) => sizeKey(String(v ?? "")));
  if (sizes.filter(Boolean).length < 2 || (sku === "tham_bali_to" && sizes[0])) throw new Error("warehouse_layout_changed");
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    const group = sku === "tham_cuu_to" ? "CUU" : String(row[0] ?? "").trim().normalize("NFC").toUpperCase();
    if (!group || !/^[\p{L}\p{N}_ \-]{2,32}$/u.test(group)) continue;
    for (let c = sku === "tham_bali_to" ? 1 : 0; c < sizes.length; c++) {
      const size = sizes[c], raw = String(row[c] ?? "").trim();
      if (!size || !raw) continue;
      const cell = `${columnName(c)}${r + 1}`;
      const parsed = cellPatterns(raw);
      if (parsed.ambiguous) issues.push({ cell, reason: "ambiguous_or_error_cell" });
      for (const { pattern, quantity } of parsed.patterns) entries.push({ parentSku: sku, group, pattern, size, cell, quantity });
    }
  }
  return { entries, issues };
}

function matchKey(row: Pick<StockEntry, "parentSku" | "group" | "pattern" | "size">): string {
  return JSON.stringify([row.parentSku, groupKey(row.group), stockPatternKey(row.pattern), sizeKey(row.size)]);
}
export function matchWarehouseStock(lines: readonly PatternLine[], entries: readonly StockEntry[]): StockEntry[] {
  // The same pattern listed in several cells/tokens adds up; the first cell is shown.
  const stock = new Map<string, StockEntry>();
  for (const entry of entries) {
    const key = matchKey(entry), old = stock.get(key);
    stock.set(key, old ? { ...old, quantity: stockQuantity(old) + stockQuantity(entry) } : { ...entry, quantity: stockQuantity(entry) });
  }
  const matches = new Map<string, StockEntry>();
  for (const line of lines) {
    const key = matchKey(line), found = stock.get(key);
    if (found) matches.set(key, { ...found, needed: (matches.get(key)?.needed ?? 0) + line.quantity });
  }
  return [...matches.values()].sort((a, b) => a.parentSku.localeCompare(b.parentSku) || a.group.localeCompare(b.group) || a.size.localeCompare(b.size, "vi", { numeric: true }) || a.pattern.localeCompare(b.pattern, "vi", { numeric: true }));
}
/** Runs prepared before quantities were recorded treat a match as one piece. */
const stockQuantity = (entry: Pick<StockEntry, "quantity">) => entry.quantity ?? 1;
/**
 * Only the quantity the sheet states (no suffix = 1) is covered by the warehouse.
 * Any shortfall stays on the calling list; older orders are covered first.
 * Returned lines are split copies; source lines/ledger quantities are untouched.
 */
export function partitionCallStock(lines: readonly PatternLine[], check: WarehouseCheck) {
  const verified = new Set(check.sources.filter((s) => s.status === "ok").map((s) => s.sku));
  const remaining = new Map<string, number>();
  for (const m of check.matches) if (verified.has(m.parentSku)) remaining.set(matchKey(m), stockQuantity(m));
  const toCall: PatternLine[] = [], inStock: PatternLine[] = [];
  const ordered = lines.map((line, index) => ({ line, index })).sort((a, b) => a.line.orderSn.localeCompare(b.line.orderSn) || a.index - b.index);
  const split = new Map<number, { call: number; stock: number }>();
  for (const { line, index } of ordered) {
    const key = matchKey(line), available = remaining.get(key) ?? 0;
    const covered = Math.min(available, line.quantity);
    if (covered) remaining.set(key, available - covered);
    split.set(index, { call: line.quantity - covered, stock: covered });
  }
  lines.forEach((line, index) => {
    const { call, stock } = split.get(index)!;
    if (stock) inStock.push(call ? { ...line, quantity: stock } : line);
    if (call) toCall.push(stock ? { ...line, quantity: call } : line);
  });
  return { toCall, inStock };
}
export function warehouseNote(check: WarehouseCheck): string {
  const lines = ["🏠 MẪU CÓ SẴN TẠI KHO", "Nhóm · Mẫu · Kích thước"];
  for (const source of check.sources) {
    lines.push("", source.sku === "tham_bali_to" ? "📦 Bali To" : "🐑 Cừu To");
    if (source.status === "unavailable") { lines.push("⚠️ Chưa đọc được tab kho; chưa đối chiếu được mẫu có sẵn."); continue; }
    const matches = check.matches.filter((m) => m.parentSku === source.sku);
    for (const match of matches) {
      const size = match.size.replace(/^(\d+)x(\d+)$/, "$1cmx$2cm");
      const have = stockQuantity(match), short = match.needed === undefined ? 0 : Math.max(0, match.needed - have);
      const counts = match.needed === undefined ? "" : ` · kho ${have}/cần ${match.needed}${short ? ` → gọi thêm ${short}` : ""}`;
      lines.push(`• ${match.group === "CUU" ? "CỪU" : match.group} · ${match.pattern} · ${size}${counts}`);
    }
    if (!matches.length) lines.push("• Chưa tìm thấy mục trùng đủ nhóm, mẫu và kích thước trong tab kho.");
    if (source.issues) lines.push(`⚠️ Tab kho có ${source.issues} ô chứa mục chưa rõ/đang lỗi${source.issueCells?.length ? ` (${source.issueCells.join(", ")})` : ""}; chưa dùng các mục không rõ để xác nhận có sẵn.`);
    lines.push(`Nguồn: tab ${source.title}.`);
  }
  lines.push("", `🕒 Đối chiếu kho: ${new Date(check.checkedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`, "Số lượng có sẵn được trừ khỏi danh sách cần gọi; phần thiếu vẫn được gọi. Ô kho không ghi số tính là 1. Chưa giữ hàng; không thay đổi file kho.");
  return lines.join("\n");
}
