import Link from "next/link";
import { Calculator } from "lucide-react";

import { requirePermission } from "@/lib/auth/session";
import { getLatestPurchaseCosts, getProductCostOverview } from "@/lib/inventory-cost/queries";
import { formatCurrency, formatDate } from "@/lib/ui/format";
import { parsePage, parsePageSize } from "@/lib/ui/list-query";
import { Callout } from "@/components/patterns/callout";
import { DataTablePagination } from "@/components/patterns/data-table-pagination";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { CostFilters } from "./cost-filters";
import { CostValue } from "./cost-value";

export const dynamic = "force-dynamic";

// COST-VIEW-1: read-only. The current cost comes live from the receipts; the
// moving average is the old ledger, which stopped following receipts at 00086.
// Its quantity / stock value are not shown: sales are no longer posted to it.
export default async function InventoryCostsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; size?: string }> }) {
  await requirePermission("cost:view");
  const params = await searchParams;
  const page = parsePage(params.page);
  const pageSize = parsePageSize(params.size);
  const q = params.q?.trim() ?? "";
  const { rows, total } = await getProductCostOverview({ search: q || undefined }, page, pageSize);
  const costs = await getLatestPurchaseCosts(rows.map((r) => r.productId));

  return (
    <PageContainer>
      <PageHeader title="Giá vốn sản phẩm" description="Giá vốn hiện tại lấy từ lần nhập hàng gần nhất, đã gồm VAT nếu có." />

      <Callout tone="info">
        Giá vốn hiện tại đọc thẳng từ phiếu nhập nên luôn theo lần nhập mới nhất. Cột &quot;Bình quân sổ cũ&quot; chỉ để tham khảo: sổ này đã ngừng tự cập nhật, ngày bên dưới là lần ghi cuối.
      </Callout>

      <Card>
        <CardHeader className="gap-3">
          <CardTitle>Sản phẩm ({total.toLocaleString("vi-VN")})</CardTitle>
          <CostFilters q={q} />
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            q ? (
              <EmptyState variant="no-results" title="Không tìm thấy sản phẩm phù hợp." description="Thử từ khóa khác." />
            ) : (
              <EmptyState icon={Calculator} title="Chưa có sản phẩm nào." description="Giá vốn xuất hiện khi sản phẩm có phiếu nhập." />
            )
          ) : (
            <>
              <Table stickyHeader>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>Sản phẩm</TableHead>
                    <TableHead className="text-right">Giá vốn hiện tại</TableHead>
                    <TableHead>Lần nhập gần nhất</TableHead>
                    <TableHead className="text-right">Bình quân sổ cũ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const cost = costs.get(r.productId);
                    return (
                      <TableRow key={r.productId}>
                        <TableCell className="font-mono text-xs">
                          <Link href={`/inventory/costs/${r.productId}`} className="rounded text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                            {r.sku}
                          </Link>
                        </TableCell>
                        <TableCell className="max-w-[320px] truncate" title={r.name}>
                          {r.name}
                          {!r.isActive && (
                            <StatusBadge tone="neutral" icon={false} className="ml-1.5">
                              Ngừng HĐ
                            </StatusBadge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <CostValue cost={cost} />
                        </TableCell>
                        <TableCell className="text-xs">
                          {cost ? (
                            <>
                              {formatDate(cost.receiptDate)}
                              <Link href={`/receipts/${cost.receiptId}`} className="block w-fit font-mono text-primary underline-offset-4 hover:underline">
                                {cost.receiptNo}
                              </Link>
                            </>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {r.movingAverageCost === null ? "—" : formatCurrency(r.movingAverageCost)}
                          {r.movingAverageCost !== null && r.lastEventTime ? <p className="text-xs">{formatDate(r.lastEventTime)}</p> : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <DataTablePagination pathname="/inventory/costs" query={{ q: q || undefined }} page={page} pageSize={pageSize} total={total} />
            </>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
