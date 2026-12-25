import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSpreadsheet } from "lucide-react";
import { cn } from "cn";

import { requirePermission } from "@/lib/auth/session";
import { marginOf } from "@/lib/channels/shopee/margins/margin";
import { loadLatestMargins, type StoredShopMargins } from "@/lib/channels/shopee/margins/store";
import { getShopeeFlags } from "@/lib/feature-flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/ui/format";
import { AdsSection } from "@/components/ads/ads-section";
import { AdsEmptyState } from "@/components/ads/ads-states";
import { Callout } from "@/components/patterns/callout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { percent, roas } from "./format";
import { MarginUpload } from "./margin-upload";

export const dynamic = "force-dynamic";

const PATH = "/shopee/margins";

// MARGIN-1 (docs/shopee-product-margins.md): platform fees and cost per Shopee
// product from Salework's order export → margin before ads → break-even ROAS.
// Costs are on this page, so it follows cost:view (admins).
export default async function ShopeeMarginsPage({ searchParams }: { searchParams: Promise<{ shop?: string | string[] }> }) {
  if (!getShopeeFlags().adsEnabled) notFound();
  await requirePermission("cost:view");
  const { shop: wanted } = await searchParams;
  const db = createAdminClient();
  const { data, error } = await db.from("shops").select("id, shop_name").eq("channel", "shopee").eq("data_source", "live").eq("is_active", true).order("shop_name");
  if (error) throw new Error(`shops: ${error.message}`);
  const shops = ((data ?? []) as Array<{ id: string; shop_name: string }>).map((s) => ({ id: s.id, name: s.shop_name }));

  let stored: StoredShopMargins[] | null = null;
  try {
    stored = await loadLatestMargins(db, shops.map((s) => s.id));
  } catch (e) {
    console.warn(JSON.stringify({ source: "shopee-margins", event: "load_failed", message: e instanceof Error ? e.message.slice(0, 200) : null }));
  }
  const byShop = new Map((stored ?? []).map((m) => [m.shopId, m]));
  const open = byShop.get(String(wanted)) ?? stored?.toSorted((a, b) => b.importedAt.localeCompare(a.importedAt))[0];

  return (
    <div data-ads-root className="ads-canvas space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Phí sàn & lãi</h1>
        <p className="text-sm text-muted-foreground">Lãi trước quảng cáo của từng sản phẩm, để biết ROAS bao nhiêu thì hòa vốn.</p>
      </header>

      <AdsSection title="Tải file Salework" description="Salework Tài chính → Báo cáo kết quả kinh doanh → tab Đơn hàng → Xuất excel. Nên lấy 30 ngày, kết thúc cách đây khoảng 2 tuần để đơn đã giao xong.">
        <MarginUpload shops={shops} />
      </AdsSection>

      {!stored ? (
        <Callout tone="warning">Chưa đọc được số liệu đã lưu. Cơ sở dữ liệu có thể chưa chạy bản cập nhật 00091.</Callout>
      ) : (
        <AdsSection title="Số liệu đang dùng" description="Mỗi shop dùng file tải lên gần nhất.">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Shop</TableHead>
                <TableHead>Thời gian trong file</TableHead>
                <TableHead className="text-right">Phí sàn & thuế</TableHead>
                <TableHead className="text-right">Giá vốn</TableHead>
                <TableHead className="text-right">Lãi trước quảng cáo</TableHead>
                <TableHead className="text-right">Đơn thất thu</TableHead>
                <TableHead className="text-right">ROAS hòa vốn</TableHead>
                <TableHead>Tải lên</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shops.map((s) => {
                const m = byShop.get(s.id);
                const total = m ? marginOf(m.products) : null;
                return (
                  <TableRow key={s.id} data-shop={s.id}>
                    <TableCell>
                      {m ? (
                        <Link href={`${PATH}?shop=${s.id}`} scroll={false} aria-current={open?.shopId === s.id || undefined} className={cn("rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", open?.shopId === s.id ? "font-semibold" : "text-info-text")}>
                          {s.name}
                        </Link>
                      ) : (
                        s.name
                      )}
                    </TableCell>
                    <TableCell className="tabular-nums">{m ? `${formatDate(m.from)} – ${formatDate(m.to)}` : <span className="text-muted-foreground">Chưa có file</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(total?.feePct)}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(total?.costPct)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{percent(total?.marginPct)}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(m ? m.ordersLost / (m.ordersDone + m.ordersLost) : null)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{roas(total?.breakEvenRoas)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">{m ? formatDateTime(m.importedAt) : "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </AdsSection>
      )}

      {open ? (
        <ProductTable margins={open} shopName={shops.find((s) => s.id === open.shopId)?.name ?? open.shopName} />
      ) : stored ? (
        <AdsSection title="Lãi theo sản phẩm">
          <AdsEmptyState icon={FileSpreadsheet} title="Chưa có số liệu" description="Tải file Đơn hàng của Salework lên để xem lãi và ROAS hòa vốn của từng sản phẩm." />
        </AdsSection>
      ) : null}
    </div>
  );
}

function ProductTable({ margins, shopName }: { margins: StoredShopMargins; shopName: string }) {
  return (
    <AdsSection title={`Lãi theo sản phẩm – ${shopName}`} description="Giá trị bán, phí, thuế và giá vốn lấy từ Salework. Đơn có nhiều sản phẩm được chia theo giá bán thường của từng món. ROAS hòa vốn đã cộng tỉ lệ đơn thất thu (giao không thành, trả hàng, hoàn tiền). Dưới 20 đơn hoặc thiếu giá vốn thì chỉ để tham khảo.">
      <Table stickyHeader>
        <TableHeader>
          <TableRow>
            <TableHead>Sản phẩm</TableHead>
            <TableHead className="text-right">Đơn</TableHead>
            <TableHead className="text-right">Giá trị bán</TableHead>
            <TableHead className="text-right">Phí sàn & thuế</TableHead>
            <TableHead className="text-right">Giá vốn</TableHead>
            <TableHead className="text-right">Lãi trước quảng cáo</TableHead>
            <TableHead className="text-right">Đơn thất thu</TableHead>
                <TableHead className="text-right">ROAS hòa vốn</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {margins.products.map((p) => {
            const m = marginOf([p]);
            return (
              <TableRow key={p.itemId} data-item={p.itemId} className={cn(m && !m.reliable && "text-muted-foreground")}>
                <TableCell className="max-w-[26rem] whitespace-normal">
                  <p className="line-clamp-2" title={p.name}>
                    {p.name}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{p.itemId}</p>
                </TableCell>
                <TableCell className="text-right tabular-nums">{p.orders.toLocaleString("vi-VN")}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCurrency(p.grossValue)}</TableCell>
                <TableCell className="text-right tabular-nums">{percent(m?.feePct)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {percent(m?.costPct)}
                  {m?.missingCost ? <p className="text-xs text-warning-text">Thiếu giá vốn</p> : null}
                </TableCell>
                <TableCell className={cn("text-right font-medium tabular-nums", m && m.marginPct <= 0 && "text-danger-text")}>{percent(m?.marginPct)}</TableCell>
                <TableCell className="text-right tabular-nums">{percent(m?.lostPct)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{m && m.breakEvenRoas === null ? <span className="text-danger-text">Không có lãi</span> : roas(m?.breakEvenRoas)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </AdsSection>
  );
}
