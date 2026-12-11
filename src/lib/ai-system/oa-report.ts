import type { AssistantResponse } from "./types.ts";
import { REPORT_DIVIDER, reportDateTime, reportGroup } from "../zalo/report-text.ts";

const icons: Record<string, string> = {
  get_supplier_payables: "💰", get_invoices: "📋", get_payment_summary: "💸",
  get_receiving_status: "📦", get_outstanding_goods: "🚚", get_shopee_overview: "🛍️",
  get_shopee_revenue: "📈", get_top_selling_products: "🏆", get_shopee_ads_performance: "📣",
  explain_business_term: "💡",
};

// Split metrics at named boundaries, never at decimal/thousand separators.
function readable(text: string): string {
  return text.replace(/\s*\[T\d+(?:,\s*T\d+)*\]/g, "")
    .replace(/^•\s*/, "")
    .replace(/;\s+(?=[\p{L}])/gu, "\n")
    .replace(/,\s+(?=(?:giao|nhận|giá trị|tổng|đã trả|còn|doanh số|ROAS|ACOS|chi |\d+ (?:đơn|sp|lượt)))/g, "\n")
    .trim();
}

/** OA wording is compact and deterministic; no citations or ISO timestamps in the body. */
export function oaReportText(r: AssistantResponse): string {
  const tools = r.tools.filter((t) => t.outcome === "ok" || t.outcome === "empty");
  const header = tools.length === 1 ? `${icons[tools[0]!.name] ?? "📊"} ${tools[0]!.title.toLocaleUpperCase("vi-VN")}` : "📊 BÁO CÁO NGHIỆP VỤ";
  const lines = [header, "", readable(r.answer)];
  if (r.points.length) {
    lines.push("", REPORT_DIVIDER);
    r.points.forEach((p, i) => {
      const text = readable(p.text);
      // A final continuation/empty-state notice is not another supplier.
      const notice = /^(Còn \d+ NCC khác|✅|Không có|Không còn)/.test(text);
      lines.push(notice ? text : reportGroup(i, text), "");
    });
  }
  const sources = [...new Set(r.sources.map((s) => s.label))];
  if (sources.length) lines.push(REPORT_DIVIDER, `📌 Nguồn: ${sources.join(" · ")}`);
  for (const s of r.sources) {
    const at = reportDateTime(s.dataUpdatedAt);
    lines.push(at ? `🕒 ${r.sources.length > 1 ? `${s.label}: ` : "Dữ liệu cập nhật: "}${at}` : `🕒 ${s.label}: chưa rõ thời điểm cập nhật`);
    if (s.freshness === "stale") lines.push(`⚠️ ${s.label}: dữ liệu chưa cập nhật gần đây.`);
  }
  if (!r.sources.length) {
    const at = reportDateTime(r.meta.generatedAt);
    if (at) lines.push("", `🕒 Trả lời lúc: ${at}`);
  }
  const caveats = [...new Set(r.caveats)].filter(Boolean);
  if (caveats.length) lines.push("", "⚠️ Lưu ý", ...caveats.map((c) => `• ${c}`));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
