import { createAdminClient } from "@/lib/supabase/admin";
import { escapeIlikeTerm } from "@/lib/supabase/search";

export type PaymentSummaryRow = {
  id: string;
  payment_date: string;
  supplier_id: string;
  supplier_code: string;
  supplier_name: string;
  total_amount: number;
  note: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  invoice_count: number;
  invoice_numbers: string | null;
};

export type PaymentListFilters = {
  fromDate?: string;
  toDate?: string;
  supplierId?: string;
  search?: string;
};

// Shared by the paginated list and the Excel export so both always apply
// exactly the same filters and ordering.
function buildPaymentQuery(filters: PaymentListFilters, count: boolean, columns = "*") {
  const supabase = createAdminClient();
  let query = supabase
    .from("v_payment_summary")
    .select(columns, count ? { count: "exact" } : undefined);

  if (filters.fromDate) query = query.gte("payment_date", filters.fromDate);
  if (filters.toDate) query = query.lte("payment_date", filters.toDate);
  if (filters.supplierId) query = query.eq("supplier_id", filters.supplierId);
  if (filters.search) {
    const term = escapeIlikeTerm(filters.search);
    query = query.or(
      `note.ilike.%${term}%,supplier_name.ilike.%${term}%,invoice_numbers.ilike.%${term}%`
    );
  }

  return query
    .order("payment_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
}

// invoice_count / invoice_numbers / total_amount all come from
// v_payment_summary (migration 00020) — a plain filtered, paginated read.
export async function getPaymentList(
  filters: PaymentListFilters,
  page: number,
  pageSize: number
): Promise<{ rows: PaymentSummaryRow[]; total: number; error: boolean }> {
  const from = (page - 1) * pageSize;
  const { data, error, count } = await buildPaymentQuery(filters, true).range(
    from,
    from + pageSize - 1
  );

  if (error) {
    return { rows: [], total: 0, error: true };
  }

  return { rows: (data ?? []) as unknown as PaymentSummaryRow[], total: count ?? 0, error: false };
}

// Sum of total_amount across EVERY payment matching the filters (not just the
// current page). Reads only the amount column, 1000 rows per request.
export async function getPaymentTotalAmount(
  filters: PaymentListFilters
): Promise<{ amount: number; error: boolean }> {
  let amount = 0;
  for (let from = 0; ; from += EXPORT_CHUNK) {
    const { data, error } = await buildPaymentQuery(filters, false, "id, total_amount").range(
      from,
      from + EXPORT_CHUNK - 1
    );
    if (error) return { amount: 0, error: true };
    const chunk = (data ?? []) as unknown as { total_amount: number | string }[];
    for (const r of chunk) amount += Number(r.total_amount) || 0;
    if (chunk.length < EXPORT_CHUNK) break;
  }
  return { amount, error: false };
}

const EXPORT_CHUNK = 1000; // PostgREST silently caps every response at 1000 rows
const EXPORT_MAX_ROWS = 50_000;

// Every payment matching the filters (all payments when no filter is set),
// fetched in 1000-row pages with a stable order.
export async function getAllPaymentsForExport(
  filters: PaymentListFilters
): Promise<{ rows: PaymentSummaryRow[]; error: boolean }> {
  const rows: PaymentSummaryRow[] = [];
  for (let from = 0; from < EXPORT_MAX_ROWS; from += EXPORT_CHUNK) {
    const { data, error } = await buildPaymentQuery(filters, false).range(
      from,
      from + EXPORT_CHUNK - 1
    );
    if (error) return { rows: [], error: true };
    const chunk = (data ?? []) as unknown as PaymentSummaryRow[];
    rows.push(...chunk);
    if (chunk.length < EXPORT_CHUNK) break;
  }
  return { rows, error: false };
}
