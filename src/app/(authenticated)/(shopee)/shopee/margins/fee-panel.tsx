"use client";

// FEES-1: per-shop switch for reading fees from Shopee, and the cost prices
// that are still missing. Every change is checked again on the server.
import { useState, useTransition } from "react";

import type { CostCoverage, MissingCost } from "@/lib/channels/shopee/margins/store";
import { formatCurrency } from "@/lib/ui/format";
import { Callout } from "@/components/patterns/callout";
import { LoadingButton } from "@/components/patterns/loading-button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { saveCost, startFeeSync, switchFeeSync, type SaveMarginsResult } from "./actions";

const LOST: SaveMarginsResult = { ok: false, message: "Mất kết nối. Hãy thử lại." };

export function FeeButtons({ shopId, shopName, enabled, busy }: { shopId: string; shopName: string; enabled: boolean; busy: boolean }) {
  const [result, setResult] = useState<SaveMarginsResult | null>(null);
  const [pending, start] = useTransition();
  const run = (action: () => Promise<SaveMarginsResult>) =>
    start(async () => {
      try {
        setResult(await action());
      } catch {
        setResult(LOST);
      }
    });
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {result && !result.ok ? <span className="text-xs text-danger-text">{result.message}</span> : null}
      {enabled ? (
        <LoadingButton type="button" size="sm" variant="outline" disabled={busy} loading={pending} aria-label={`Đọc phí của ${shopName} ngay`} onClick={() => run(() => startFeeSync({ shopId }))}>
          Đọc ngay
        </LoadingButton>
      ) : null}
      <LoadingButton type="button" size="sm" variant={enabled ? "ghost" : "default"} loading={pending} aria-label={`${enabled ? "Tắt" : "Bật"} tự lấy phí của ${shopName}`} onClick={() => run(() => switchFeeSync({ shopId, enabled: !enabled }))}>
        {enabled ? "Tắt" : "Bật tự lấy phí"}
      </LoadingButton>
    </div>
  );
}

type Item = MissingCost & Partial<CostCoverage["unmatched"][number]>;

const REASON = { not_found: "Kế toán không có mã này, hoặc đã ngừng dùng", duplicate: "Kế toán có 2 sản phẩm trùng mã", no_price: "Kế toán chưa có giá nhập" };

export function MissingCosts({ items }: { items: Item[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Mã hàng</TableHead>
          <TableHead className="text-right">Đơn</TableHead>
          <TableHead className="text-right">Giá trị bán</TableHead>
          <TableHead>Giá vốn 1 sản phẩm</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((m) => (
          <MissingRow key={m.sku} item={m} />
        ))}
      </TableBody>
    </Table>
  );
}

function MissingRow({ item }: { item: Item }) {
  const [value, setValue] = useState("");
  const [result, setResult] = useState<SaveMarginsResult | null>(null);
  const [pending, start] = useTransition();
  const amount = Number(value.replace(/\D/g, ""));
  return (
    <TableRow data-sku={item.sku}>
      <TableCell className="max-w-[26rem] whitespace-normal">
        <p className="font-mono text-xs break-all">{item.sku}</p>
        {item.name ? <p className="line-clamp-1 text-xs text-muted-foreground">{item.name}</p> : null}
        {item.reason && item.source !== "accounting_base" ? <p className="text-xs text-muted-foreground">{REASON[item.reason]}</p> : null}
        {item.source === "accounting_base" ? <p className="text-xs text-muted-foreground">Theo mã gốc trong Kế toán{item.baseSku ? <>: <span className="font-mono">{item.baseSku}</span></> : null}</p> : null}
      </TableCell>
      <TableCell className="text-right tabular-nums">{item.orders.toLocaleString("vi-VN")}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCurrency(item.value)}</TableCell>
      <TableCell>
        {result?.ok ? (
          <span className="text-sm text-success-text">{result.message}</span>
        ) : (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!(amount > 0) || pending) return;
              start(async () => {
                try {
                  setResult(await saveCost({ sku: item.sku, unitCost: amount }));
                } catch {
                  setResult(LOST);
                }
              });
            }}
          >
            <Input inputMode="numeric" autoComplete="off" value={amount > 0 ? amount.toLocaleString("vi-VN") : ""} onChange={(e) => setValue(e.target.value)} placeholder="45.000" aria-label={`Giá vốn của ${item.sku}`} className="h-8 w-28 text-right tabular-nums" />
            <LoadingButton type="submit" size="sm" variant="outline" disabled={!(amount > 0)} loading={pending}>
              Lưu
            </LoadingButton>
          </form>
        )}
        {item.unitCost && !result?.ok ? <p className="mt-1 text-xs text-muted-foreground">Đang dùng {formatCurrency(item.unitCost)}, {item.source === "manual" ? "nhập tay" : item.source === "accounting_base" ? "từ Kế toán" : "từ file Salework"}</p> : null}
        {result && !result.ok ? <Callout tone="danger">{result.message}</Callout> : null}
      </TableCell>
    </TableRow>
  );
}
