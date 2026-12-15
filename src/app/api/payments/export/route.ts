// XLSX export of "Lịch sử thanh toán" — same filters as /payments
// (from, to, supplier, q). No filter → every payment. Same auth as the page.
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { authorizeRoute } from "@/lib/auth/session";
import { getAllPaymentsForExport } from "@/lib/payments/list";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dateVN(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** "2026-12-15" → Excel date (UTC midnight so it never shifts a day). */
function excelDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export async function GET(request: Request) {
  const authz = await authorizeRoute("payment:view");
  if (!authz.ok) return authz.response;

  const p = new URL(request.url).searchParams;
  const fromDate = (p.get("from") ?? "").trim();
  const toDate = (p.get("to") ?? "").trim();
  const supplierId = (p.get("supplier") ?? "").trim();
  const search = (p.get("q") ?? "").trim();

  const filters = {
    fromDate: DATE.test(fromDate) ? fromDate : "",
    toDate: DATE.test(toDate) ? toDate : "",
    supplierId: UUID.test(supplierId) ? supplierId : "",
    search,
  };

  const { rows, error } = await getAllPaymentsForExport(filters);
  if (error) {
    return NextResponse.json(
      { success: false, errorMessage: "Không thể tải dữ liệu thanh toán." },
      { status: 500 }
    );
  }

  let supplierLabel = "";
  if (filters.supplierId) {
    const { data } = await createAdminClient()
      .from("suppliers")
      .select("code, name")
      .eq("id", filters.supplierId)
      .maybeSingle();
    if (data) supplierLabel = `${data.code} — ${data.name}`;
  }

  const filterParts: string[] = [];
  if (filters.fromDate) filterParts.push(`Từ ngày ${dateVN(filters.fromDate)}`);
  if (filters.toDate) filterParts.push(`Đến ngày ${dateVN(filters.toDate)}`);
  if (supplierLabel) filterParts.push(`NCC: ${supplierLabel}`);
  if (filters.search) filterParts.push(`Tìm kiếm: "${filters.search}"`);

  const wb = new ExcelJS.Workbook();
  wb.creator = "theo-doi-hang-ve";
  const ws = wb.addWorksheet("Lich su thanh toan");

  ws.addRow(["LỊCH SỬ THANH TOÁN"]).font = { bold: true, size: 14 };
  ws.addRow([`Bộ lọc: ${filterParts.length > 0 ? filterParts.join(" · ") : "Tất cả dữ liệu"}`]);
  ws.addRow([`Số phiếu: ${rows.length}`]);
  ws.addRow([]);

  const header = ws.addRow([
    "STT",
    "Ngày thanh toán",
    "Mã NCC",
    "Tên NCC",
    "Số hóa đơn",
    "Số lượng HĐ",
    "Tổng tiền",
    "Ghi chú",
    "Người tạo",
  ]);
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
    cell.border = { bottom: { style: "thin" } };
  });
  const headerRowNumber = header.number;

  let grandTotal = 0;
  rows.forEach((r, i) => {
    const amount = Number(r.total_amount) || 0;
    grandTotal += amount;
    ws.addRow([
      i + 1,
      excelDate(r.payment_date),
      r.supplier_code,
      r.supplier_name,
      r.invoice_numbers ?? "",
      Number(r.invoice_count) || 0,
      amount,
      r.note ?? "",
      r.created_by_name ?? "",
    ]);
  });

  const totalRow = ws.addRow(["", "", "", "", "TỔNG CỘNG", "", grandTotal, "", ""]);
  totalRow.font = { bold: true };
  totalRow.getCell(7).border = { top: { style: "thin" } };

  ws.getColumn(2).numFmt = "dd/mm/yyyy";
  ws.getColumn(7).numFmt = "#,##0";
  [6, 18, 12, 32, 40, 12, 18, 40, 20].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.views = [{ state: "frozen", ySplit: headerRowNumber }];
  if (rows.length > 0) {
    ws.autoFilter = {
      from: { row: headerRowNumber, column: 1 },
      to: { row: headerRowNumber + rows.length, column: 9 },
    };
  }

  const nameParts = ["LichSuThanhToan"];
  if (filters.fromDate || filters.toDate) {
    nameParts.push(`${filters.fromDate || "dau"}_den_${filters.toDate || "nay"}`);
  } else {
    nameParts.push("TatCa");
  }

  const buffer = await wb.xlsx.writeBuffer();
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${nameParts.join("_")}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
