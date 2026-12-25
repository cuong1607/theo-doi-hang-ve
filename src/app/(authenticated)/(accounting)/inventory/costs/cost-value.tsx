import { formatCurrency } from "@/lib/ui/format";
import type { LatestPurchaseCost } from "@/lib/inventory-cost/purchase-cost";

/** "đã gồm VAT 10%" … — how the latest purchase price became a cost. */
export function costBasisText(c: LatestPurchaseCost): string {
  if (c.basis === "raw") return "Giá nhập, NCC không tính VAT";
  if (c.basis === "vat_pending") return "Chờ hóa đơn VAT";
  const vat = `${String(c.vatRate).replace(".", ",")}%`;
  return c.basis === "invoice_vat" ? `Đã gồm VAT ${vat} theo hóa đơn` : `Tạm tính VAT ${vat}, chưa có hóa đơn`;
}

export function CostValue({ cost }: { cost: LatestPurchaseCost | undefined }) {
  if (!cost) return <span className="text-muted-foreground">Chưa có phiếu nhập</span>;
  return (
    <>
      {cost.unitCost === null ? <span className="text-muted-foreground">Chờ VAT</span> : <span className="font-medium">{formatCurrency(Math.round(cost.unitCost))}</span>}
      <p className={cost.basis === "provisional_vat" || cost.basis === "vat_pending" ? "text-xs text-warning-text" : "text-xs text-muted-foreground"}>{costBasisText(cost)}</p>
    </>
  );
}
