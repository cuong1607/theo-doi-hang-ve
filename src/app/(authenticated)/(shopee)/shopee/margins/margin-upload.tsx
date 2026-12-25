"use client";

// MARGIN-1: reads the Salework file in the browser, shows what was understood,
// then sends the per-product totals only.
import { useId, useState, useTransition } from "react";
import { FileSpreadsheet } from "lucide-react";

import { marginOf, matchShop, type OtherRate } from "@/lib/channels/shopee/margins/margin";
import { readSaleworkCosts, readSaleworkOrders, SaleworkFileError, type SaleworkCosts, type ShopMarginReport } from "@/lib/channels/shopee/margins/salework-orders";
import { sheetRows } from "@/lib/channels/shopee/margins/sheet-rows";
import { formatDate } from "@/lib/ui/format";
import { Callout } from "@/components/patterns/callout";
import { LoadingButton } from "@/components/patterns/loading-button";

import { saveMargins, type SaveMarginsResult } from "./actions";
import { percent, roas } from "./format";

const MAX_BYTES = 60 * 1024 * 1024;

type Shop = { id: string; name: string };

/** otherRates: other costs per shop, for the break-even ROAS. */
export function MarginUpload({ shops, otherRates }: { shops: Shop[]; otherRates: Record<string, OtherRate> }) {
  const inputId = useId();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<{ key: number; list: ShopMarginReport[]; costs: SaleworkCosts } | null>(null);

  async function read(file: File) {
    setError(null);
    setReports(null);
    if (file.size > MAX_BYTES) return setError("File quá lớn (trên 60 MB). Hãy xuất khoảng thời gian ngắn hơn.");
    setReading(true);
    try {
      const { default: ExcelJS } = await import("exceljs");
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await file.arrayBuffer());
      const sheet = book.worksheets[0];
      if (!sheet) throw new SaleworkFileError("File không có trang tính nào.");
      const rows = sheetRows(sheet);
      setReports({ key: Date.now(), list: readSaleworkOrders(rows), costs: readSaleworkCosts(rows) });
    } catch (e) {
      setError(e instanceof SaleworkFileError ? e.message : "Không mở được file. Cần file Excel (.xlsx) xuất từ Salework.");
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={inputId} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-sm bg-ads-primary px-4 text-sm font-medium text-white hover:opacity-90 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-wait has-[:disabled]:opacity-60">
          <FileSpreadsheet aria-hidden="true" className="size-4" />
          {reading ? "Đang đọc file…" : "Chọn file Excel"}
          <input
            id={inputId}
            type="file"
            accept=".xlsx"
            disabled={reading}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // the same file can be picked again
              if (file) void read(file);
            }}
          />
        </label>
        <p className="text-sm text-muted-foreground">File được đọc ngay trên máy này. Tên khách và mã đơn không được gửi đi, hệ thống chỉ lưu số tổng theo sản phẩm và giá vốn theo mã hàng.</p>
      </div>
      {error ? <Callout tone="danger">{error}</Callout> : null}
      {reports?.list.map((r) => <ReportCard key={`${reports.key}-${r.shopName}`} report={r} costs={reports.costs} shops={shops} otherRates={otherRates} />)}
    </div>
  );
}

function ReportCard({ report, costs, shops, otherRates }: { report: ShopMarginReport; costs: SaleworkCosts; shops: Shop[]; otherRates: Record<string, OtherRate> }) {
  const selectId = useId();
  const items = new Set(report.products.map((p) => p.itemId));
  const [shopId, setShopId] = useState(() => matchShop(report.shopName, shops)?.id ?? "");
  const [result, setResult] = useState<SaveMarginsResult | null>(null);
  const [pending, start] = useTransition();
  const total = marginOf(report.products, otherRates[shopId]);
  const noCost = report.products.filter((p) => marginOf([p])?.missingCost).length;
  const facts: Array<[string, string]> = [
    ["Thời gian", `${formatDate(report.from)} – ${formatDate(report.to)}`],
    ["Đơn hoàn tất", `${report.ordersDone.toLocaleString("vi-VN")} thành công, ${report.ordersLost.toLocaleString("vi-VN")} thất thu (${percent(report.ordersLost / (report.ordersDone + report.ordersLost))})`],
    ["Sản phẩm", report.products.length.toLocaleString("vi-VN")],
    ["Mã hàng có giá vốn", costs.costs.length.toLocaleString("vi-VN")],
    ["Lãi trước quảng cáo", percent(total?.marginPct)],
    ["ROAS hòa vốn cả shop", roas(total?.breakEvenRoas)],
  ];
  return (
    <div data-slot="margin-report" className="space-y-3 rounded-lg border border-ads-border p-4">
      <p className="font-medium">Shop trong file: {report.shopName || "không ghi tên"}</p>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {report.ordersSkipped > 0 ? <p className="text-sm text-muted-foreground">Bỏ qua {report.ordersSkipped.toLocaleString("vi-VN")} đơn chưa hoàn tất.</p> : null}
      {noCost > 0 ? <p className="text-sm text-warning-text">{noCost} sản phẩm thiếu giá vốn trong Salework nên sẽ không được dùng để cảnh báo hay gợi ý.</p> : null}
      {result?.ok ? (
        <Callout tone="success">{result.message}</Callout>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor={selectId} className="block text-xs text-muted-foreground">
              Lưu vào shop
            </label>
            <select id={selectId} value={shopId} onChange={(e) => setShopId(e.target.value)} className="h-9 min-w-56 rounded-sm border border-ads-border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
              <option value="">Chọn shop</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <LoadingButton
            type="button"
            disabled={!shopId}
            loading={pending}
            loadingText="Đang lưu…"
            onClick={() =>
              start(async () => {
                try {
                  setResult(await saveMargins({ shopId, report, costs: { ...costs, models: costs.models.filter((m) => items.has(m.itemId)) } }));
                } catch {
                  setResult({ ok: false, message: "Mất kết nối khi lưu. Hãy thử lại." });
                }
              })
            }
          >
            Lưu số liệu
          </LoadingButton>
        </div>
      )}
      {result && !result.ok ? <Callout tone="danger">{result.message}</Callout> : null}
    </div>
  );
}
