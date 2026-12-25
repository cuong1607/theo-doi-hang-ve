// ============================================================
// COST-VIEW-1: current unit cost of a product = its LATEST purchase, read
// straight from the receipts (READ-ONLY: no ledger, no trigger, no rebuild).
//
// Why not product_cost_state: migration 00086 switched the cost triggers off,
// so the moving average stopped following new receipts, and sales are no longer
// posted to it. It stays visible as history, never as the current cost.
//
// The VAT rule is the one of cost_sync_purchases (migration 00054):
//   household supplier              price as received                 raw
//   company + invoice for that day  price × (1 + invoice VAT)         invoice_vat
//   company, no invoice yet         price × (1 + default VAT)         provisional_vat
//   company, no invoice, no default unknown (null, never 0)           vat_pending
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";

import type { PurchaseCostBasis } from "./types.ts";

export interface PurchaseLine {
  itemId: string;
  productId: string;
  receiptId: string;
  receiptNo: string;
  /** Calendar day (yyyy-mm-dd). */
  receiptDate: string;
  supplierId: string;
  supplierName: string | null;
  supplierType: string | null;
  unitPrice: number;
}

export interface LatestPurchaseCost {
  receiptId: string;
  receiptNo: string;
  receiptDate: string;
  supplierName: string | null;
  unitPrice: number;
  vatRate: number | null;
  basis: PurchaseCostBasis;
  /** VAT included when it applies; null = VAT unknown. */
  unitCost: number | null;
}

const dayKey = (supplierId: string, date: string) => `${supplierId}|${date}`;
const round4 = (v: number) => Math.round((v + Number.EPSILON) * 10_000) / 10_000;

export function costOfPurchase(line: PurchaseLine, invoiceVat: number | null, defaultVat: number | null): LatestPurchaseCost {
  const company = line.supplierType === "company";
  const vatRate = company ? (invoiceVat ?? defaultVat) : null;
  const basis: PurchaseCostBasis = !company ? "raw" : invoiceVat !== null ? "invoice_vat" : defaultVat !== null ? "provisional_vat" : "vat_pending";
  return {
    receiptId: line.receiptId,
    receiptNo: line.receiptNo,
    receiptDate: line.receiptDate,
    supplierName: line.supplierName,
    unitPrice: line.unitPrice,
    vatRate,
    basis,
    unitCost: basis === "vat_pending" ? null : round4(line.unitPrice * (1 + (vatRate ?? 0) / 100)),
  };
}

type Embedded<T> = T | T[] | null;
const one = <T>(v: Embedded<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

type ItemRow = {
  id: string;
  product_id: string;
  unit_price: number | string;
  receipts: Embedded<{ id: string; receipt_no: string; receipt_date: string; supplier_id: string; suppliers: Embedded<{ name: string; supplier_type: string | null }> }>;
};

const PAGE = 1000; // PostgREST caps every response

/** Latest received purchase of each product. A product without one is absent from the map. */
export async function loadLatestPurchaseCosts(db: SupabaseClient, productIds: string[]): Promise<Map<string, LatestPurchaseCost>> {
  const ids = [...new Set(productIds)];
  const latest = new Map<string, PurchaseLine>();
  for (let from = 0; ids.length && latest.size < ids.length; from += PAGE) {
    const { data, error } = await db
      .from("receipt_items")
      // PostgREST can only order by an embedded column that is also selected
      .select("id, product_id, unit_price, receipts!inner(id, receipt_no, receipt_date, created_at, supplier_id, suppliers(name, supplier_type))")
      .in("product_id", ids)
      .gt("received_qty", 0)
      .order("receipts(receipt_date)", { ascending: false })
      .order("receipts(created_at)", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Không đọc được giá nhập: ${error.message}`);
    const rows = (data ?? []) as unknown as ItemRow[];
    for (const r of rows) {
      const receipt = one(r.receipts);
      if (!receipt || latest.has(r.product_id)) continue;
      const supplier = one(receipt.suppliers);
      latest.set(r.product_id, {
        itemId: r.id,
        productId: r.product_id,
        receiptId: receipt.id,
        receiptNo: receipt.receipt_no,
        receiptDate: receipt.receipt_date,
        supplierId: receipt.supplier_id,
        supplierName: supplier?.name ?? null,
        supplierType: supplier?.supplier_type ?? null,
        unitPrice: Number(r.unit_price),
      });
    }
    if (rows.length < PAGE) break;
  }

  const company = [...latest.values()].filter((l) => l.supplierType === "company");
  const vatByDay = new Map<string, number>();
  let defaultVat: number | null = null;
  if (company.length) {
    const [days, settings] = await Promise.all([
      db
        .from("invoice_receipt_days")
        .select("supplier_id, receipt_date, invoices!invoice_receipt_days_invoice_supplier_fkey!inner(vat_rate)")
        .in("supplier_id", [...new Set(company.map((l) => l.supplierId))])
        .in("receipt_date", [...new Set(company.map((l) => l.receiptDate))]),
      db.from("cost_settings").select("default_vat_rate").maybeSingle<{ default_vat_rate: number | string | null }>(),
    ]);
    if (days.error) throw new Error(`Không đọc được VAT hóa đơn: ${days.error.message}`);
    if (settings.error) throw new Error(`Không đọc được VAT mặc định: ${settings.error.message}`);
    for (const d of (days.data ?? []) as unknown as Array<{ supplier_id: string; receipt_date: string; invoices: Embedded<{ vat_rate: number | string | null }> }>) {
      const vat = one(d.invoices)?.vat_rate;
      if (vat !== null && vat !== undefined) vatByDay.set(dayKey(d.supplier_id, d.receipt_date), Number(vat));
    }
    const raw = settings.data?.default_vat_rate;
    defaultVat = raw === null || raw === undefined ? null : Number(raw);
  }
  return new Map([...latest].map(([id, l]) => [id, costOfPurchase(l, vatByDay.get(dayKey(l.supplierId, l.receiptDate)) ?? null, defaultVat)]));
}
