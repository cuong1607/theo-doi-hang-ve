import { normalizeSize } from "../catalog/normalizers.ts";
import { minimalOrderResponse } from "../../channels/shopee/order-privacy.ts";

export const CALL_SKUS = ["tham_bali_to", "tham_cuu_to"] as const;
export const CALL_STATUSES = ["READY_TO_SHIP", "PROCESSED"] as const;
export interface CallLine {
  key: string;
  shopId: string;
  orderSn: string;
  parentSku: typeof CALL_SKUS[number];
  modelSku: string;
  modelName: string;
  quantity: number;
}
export interface PatternLine extends CallLine { group: string; pattern: string; size: string }
const GROUPS = ["BACAU", "NT", "NTNEW", "ARAP", "VINTAGE", "CARO", "BALI", "TRON", "OVAL", "HD", "PC", "GOC", "THD"];
const record = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};

export function hasCallVariationSku(sku: string): boolean {
  const value = sku.trim();
  // Bare product/size prefixes have no group or pattern code (random clearance).
  return !!value && !/^tham_bali_trai_san_[\d.,mxcm×\s]+$/i.test(value);
}

/** Copies only permitted fields. Customer data never enters a run or ledger. */
export function readCallLines(raw: unknown, shopId: string, expectedOrders: readonly string[], targetSkus: readonly CallLine["parentSku"][] = CALL_SKUS): { lines: CallLine[]; eligibleOrders: Set<string> } {
  const clean = minimalOrderResponse(raw);
  if (clean.error) throw new Error("shopee_order_read_failed");
  const orders = record(clean.response).order_list;
  if (!Array.isArray(orders)) throw new Error("shopee_invalid_order_list");
  const seen = new Set<string>(), eligibleOrders = new Set<string>();
  const lines = new Map<string, CallLine>();
  for (const value of orders) {
    const order = record(value), sn = String(order.order_sn ?? "");
    if (!expectedOrders.includes(sn)) throw new Error("shopee_unexpected_order");
    seen.add(sn);
    if (typeof order.order_status !== "string" || !order.order_status) throw new Error("shopee_missing_order_status");
    if (!CALL_STATUSES.includes(String(order.order_status) as typeof CALL_STATUSES[number])) continue;
    eligibleOrders.add(sn);
    if (!Array.isArray(order.item_list)) throw new Error("shopee_missing_items");
    for (const value of order.item_list) {
      const item = record(value), parentSku = String(item.item_sku ?? "").trim();
      if (!CALL_SKUS.includes(parentSku as typeof CALL_SKUS[number])) continue;
      if (!targetSkus.includes(parentSku as CallLine["parentSku"])) continue;
      // An unconfigured variation is intentionally outside the calling scope.
      if (!hasCallVariationSku(String(item.model_sku ?? ""))) continue;
      const original = Number(item.model_quantity_purchased);
      const cancelled = Number(item.cancelled_qty ?? 0);
      if (!Number.isSafeInteger(cancelled) || cancelled < 0 || cancelled > original) throw new Error("shopee_invalid_quantity");
      const quantity = original - cancelled;
      if (quantity === 0) continue;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) throw new Error("shopee_invalid_quantity");
      if (item.item_id == null || item.model_id == null) throw new Error("shopee_missing_item_identity");
      // A line can occur twice (promotions/bundles). Aggregate by stable provider identity.
      const id = [String(item.item_id), String(item.model_id), String(item.order_item_id ?? item.line_item_id ?? ""), String(item.promotion_type ?? ""), item.is_free_gift === true ? "gift" : "sale"].join(":");
      const key = `${shopId}:${sn}:${id}`;
      const old = lines.get(key);
      lines.set(key, { key, shopId, orderSn: sn, parentSku: parentSku as CallLine["parentSku"], modelSku: String(item.model_sku ?? "").slice(0, 500), modelName: String(item.model_name ?? "").slice(0, 500), quantity: quantity + (old?.quantity ?? 0) });
    }
  }
  if (expectedOrders.some((sn) => !seen.has(sn))) throw new Error("shopee_missing_order_details");
  return { lines: [...lines.values()], eligibleOrders };
}

function sizeLabel(raw: string): string {
  const size = normalizeSize(raw.replace(/\[Size Lớn\]/gi, "").trim());
  const match = size.match(/^(\d+)x(\d+)$/);
  if (!match) throw new Error("Không nhận diện được kích thước");
  return `${match[1]}cmx${match[2]}cm`;
}
export function parseCallPattern(line: CallLine): PatternLine | null {
  // Also cover drafts scanned before the missing-variation-SKU rule was added.
  if (!hasCallVariationSku(line.modelSku)) return null;
  if (line.parentSku === "tham_cuu_to") {
    const at = line.modelName.indexOf(",");
    const pattern = (at < 0 ? line.modelName : line.modelName.slice(0, at)).trim();
    if (!pattern) throw new Error("Thiếu mẫu thảm Cừu");
    const size = at < 0 ? "Bếp Cừu" : sizeLabel(line.modelName.slice(at + 1));
    if (["40cmx40cm", "40cmx60cm"].includes(size)) return null;
    return { ...line, group: "CUU", pattern, size };
  }
  const tail = line.modelSku.trim().replace(/^\S+\s+/, "").replace(/_\s+/g, "_").replace(/\s+_/g, "_");
  const match = tail.match(/^(nt\s*new|[a-z]+)_(.+)_([^_]+)$/i);
  if (!match || match[1]!.toUpperCase() === "THAM") {
    // Some Shopee SKUs omit the separator before "tron". The explicit variation
    // name is safe to use for this known group. Other well-formed group codes
    // (such as TPN) are valid, just like the legacy formatter's extra groups.
    const at = line.modelName.lastIndexOf(",");
    const variation = line.modelName.slice(0, at).trim().match(/^(?:TRÒN|TRON)[ _]+(.+)$/iu);
    if (at > 0 && variation) return { ...line, group: "TRON", pattern: variation[1]!.trim(), size: sizeLabel(line.modelName.slice(at + 1)) };
    throw new Error("Không nhận diện được mã mẫu Bali");
  }
  const group = match[1]!.replace(/\s/g, "").toUpperCase();
  let pattern = match[2]!.trim();
  if (group === "GOC") pattern = pattern.replace(/_/g, " - ");
  if (pattern.toUpperCase() === "ĐEN") pattern = "Đen";
  if (!pattern) throw new Error("Thiếu mẫu thảm Bali");
  return { ...line, group, pattern, size: sizeLabel(match[3]!) };
}

export interface ManualCallLine { line: CallLine; reason: string }
/**
 * Unrecognised patterns never block the whole call: they are split out so the
 * rest is sent, and listed separately for a manual call.
 */
export function splitCallPatterns(lines: readonly CallLine[]): { included: PatternLine[]; manual: ManualCallLine[]; excluded: number } {
  const included: PatternLine[] = [], manual: ManualCallLine[] = [];
  let excluded = 0;
  for (const line of lines) {
    try {
      const parsed = parseCallPattern(line);
      if (parsed) included.push(parsed); else excluded += line.quantity;
    } catch (error) {
      manual.push({ line, reason: error instanceof Error ? error.message : "Không nhận diện được mẫu" });
    }
  }
  return { included, manual, excluded };
}
export function formatManualCallSection(manual: readonly ManualCallLine[]): string {
  if (!manual.length) return "";
  const rows = manual.map(({ line, reason }) => `• Đơn ${line.orderSn} · ${line.modelSku || "thiếu SKU"} · ${line.modelName || "thiếu phân loại"} · SL ${line.quantity} · ${reason}`);
  return [`⚠️ CẦN GỌI TAY: ${manual.reduce((n, m) => n + m.line.quantity, 0)} sản phẩm`, "Chưa nhận diện được mẫu/kích thước nên không nằm trong danh sách trên:", ...rows].join("\n");
}

export function newCallLines(lines: readonly CallLine[], sent: ReadonlyMap<string, number>): CallLine[] {
  return lines.map((line) => ({ ...line, quantity: Math.max(0, line.quantity - (sent.get(line.key) ?? 0)) })).filter((l) => l.quantity > 0);
}

export function formatCallReport(lines: readonly PatternLine[]): string {
  const sections: string[] = [];
  for (const sku of CALL_SKUS) {
    const rows = lines.filter((l) => l.parentSku === sku);
    if (!rows.length) continue;
    const buckets = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const key = `${row.group}\n${row.size}`;
      const patterns = buckets.get(key) ?? new Map<string, number>();
      patterns.set(row.pattern, (patterns.get(row.pattern) ?? 0) + row.quantity);
      buckets.set(key, patterns);
    }
    const keys = [...buckets.keys()].sort((a, b) => {
      const [ga, sa] = a.split("\n"), [gb, sb] = b.split("\n");
      const groupRank = (g: string) => { const n = GROUPS.indexOf(g); return n < 0 ? 100 : n; };
      return groupRank(ga!) - groupRank(gb!) || ga!.localeCompare(gb!) || sa!.localeCompare(sb!, "vi", { numeric: true });
    });
    const output = [sku === "tham_bali_to" ? "📦 THẢM BALI TO" : "🐑 THẢM CỪU TO"];
    let lastGroup = "";
    for (const key of keys) {
      const [group, size] = key.split("\n");
      if (sku === "tham_bali_to" && group !== lastGroup) { output.push("", group!); lastGroup = group!; }
      const values = [...buckets.get(key)!.entries()].sort(([a], [b]) => a.localeCompare(b, "vi", { numeric: true }));
      output.push(`${size}: ${values.map(([name, qty]) => qty > 1 ? `${name} (${qty})` : name).join(", ")}`);
    }
    sections.push(output.join("\n"));
  }
  return sections.join("\n\n━━━━━━━━━━━━━━\n\n");
}

/** No truncation: an overlong entry is an error instead of a missing quantity. */
export function callMessageParts(text: string): string[] {
  const parts: string[] = [];
  let part = "";
  for (const line of text.split("\n")) {
    if (line.length > 1700) throw new Error("Một dòng gọi hàng quá dài; cần chia nhỏ mẫu trước khi gửi");
    if (part && part.length + line.length + 1 > 1700) { parts.push(part); part = ""; }
    part = part ? `${part}\n${line}` : line;
  }
  if (part) parts.push(part);
  if (parts.length > 30) throw new Error("Bản gọi hàng vượt 30 tin nhắn; chưa gửi để tránh thiếu dữ liệu");
  return parts.map((p, i) => `📋 GỌI HÀNG MỚI · ${i + 1}/${parts.length}\n${p}`);
}
