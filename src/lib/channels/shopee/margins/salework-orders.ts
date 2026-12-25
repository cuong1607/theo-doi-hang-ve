// ============================================================
// MARGIN-1: Salework "Đơn hàng Shopee" export → margin per Shopee product.
//
// Pure, runs in the BROWSER: the file holds buyer names and order numbers, so
// it never leaves the user's computer — only the per-product totals returned
// here are sent to the server. (It is also far above Vercel's 4.5 MB body limit.)
//
// File shape: one row per order line; the order's money columns are filled on
// its first line only. For every finished order Salework's own numbers add up:
//   Tổng giá trị sản phẩm + phí sàn + phí TTLK + PiShip + nạp ví QC
//     + trợ giá người bán + thuế = Doanh thu từ Shopee      (fees are negative)
//
// Orders with several products carry ONE amount: it is split by each line's
// usual selling price / unit cost, learned from the single-product orders of
// the same file. Things never sold alone (gifts, add-ons) are priced from their
// cost: giving them the rest of the order made a free coaster look like a rug.
// Checked against Salework's own "Top 20 sản phẩm" report.
// ============================================================

/** Orders whose money is final. Anything else (being shipped …) is counted, never used. */
const DONE = "THÀNH CÔNG";
const LOST = "THẤT THU";

const COLUMNS = {
  order: "Mã đơn",
  status: "Trạng thái",
  shop: "Shop",
  date: "Ngày tạo",
  item: "Mã sản phẩm",
  sku: "Mã Salework",
  name: "Tên sản phẩm",
  model: "Mã phân loại",
  quantity: "Số lượng",
  value: "Tổng giá trị sản phẩm",
  adTopUp: "Nạp ví QC / phí hỗ trợ kỹ thuật",
  revenue: "Doanh thu từ Shopee",
  cost: "Chi phí giá vốn",
} as const;
type Column = keyof typeof COLUMNS;

export interface ProductMargin {
  itemId: string;
  name: string;
  orders: number;
  /** Of those, the ones that brought (almost) no money: failed delivery, return, refund. */
  lostOrders: number;
  units: number;
  /** Σ selling value of the product's lines, VND. */
  grossValue: number;
  /**
   * The same value with lost orders at their usual price. Salework sets most
   * lost orders to 0, but Shopee's ads revenue still counts them.
   */
  placedValue: number;
  /** What Shopee pays out for them, before any ads money, VND. */
  netRevenue: number;
  cost: number;
  /** Part of grossValue whose cost is missing (0) in Salework — its margin would look too good. */
  missingCostValue: number;
}

export interface ShopMarginReport {
  shopName: string;
  /** Order-creation days covered by the used orders (YYYY-MM-DD). */
  from: string;
  to: string;
  ordersDone: number;
  ordersLost: number;
  /** Not finished yet: left out. */
  ordersSkipped: number;
  /** Ads top-ups Salework had taken out of the payout; put back so ads are not counted twice. */
  adTopUp: number;
  products: ProductMargin[];
}

/** The file is not the export this reader knows. `message` is shown to the user. */
export class SaleworkFileError extends Error {}

interface Line {
  item: string;
  model: string;
  sku: string;
  name: string;
  quantity: number;
}
interface Order {
  shop: string;
  status: string;
  date: string;
  value: number;
  revenue: number;
  adTopUp: number;
  cost: number;
  lines: Line[];
}

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const label = (v: unknown) => text(v).normalize("NFC").replace(/\s+/g, " ").toLowerCase();

function money(v: unknown, row: number, column: string): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(text(v));
  if (!Number.isFinite(n)) throw new SaleworkFileError(`Dòng ${row}: cột “${column}” không phải là số.`);
  return n;
}

function isoDate(v: unknown, row: number): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text(v));
  if (!m) throw new SaleworkFileError(`Dòng ${row}: ngày tạo đơn không đúng dạng ngày/tháng/năm.`);
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

function findColumns(rows: unknown[][]): { header: number; at: Record<Column, number> } {
  // two header rows, "Mã đơn" merged over both: the detailed labels are on the last one
  let header = -1;
  for (let r = 0; r < Math.min(rows.length, 10); r++) if (rows[r]?.some((c) => label(c) === label(COLUMNS.order))) header = r;
  if (header < 0) throw new SaleworkFileError("Không thấy cột “Mã đơn”. Cần file “Đơn hàng” xuất từ Salework Tài chính, không phải file Top 20 sản phẩm.");
  const labels = Array.from(rows[header], label);
  const at = {} as Record<Column, number>;
  const missing: string[] = [];
  for (const [key, name] of Object.entries(COLUMNS) as Array<[Column, string]>) {
    at[key] = labels.indexOf(label(name));
    if (at[key] < 0) missing.push(name);
  }
  if (missing.length) throw new SaleworkFileError(`File thiếu cột: ${missing.join(", ")}.`);
  return { header, at };
}

function readOrders(rows: unknown[][]): Order[] {
  const { header, at } = findColumns(rows);
  const seen = new Set<string>();
  const orders: Order[] = [];
  let id = "";
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const get = (c: Column) => row[at[c]];
    const rowNo = r + 1;
    const orderId = text(get("order"));
    if (orderId && orderId !== id) {
      if (seen.has(orderId)) throw new SaleworkFileError(`Dòng ${rowNo}: mã đơn bị lặp lại ở hai chỗ trong file.`);
      seen.add(orderId);
      id = orderId;
      orders.push({
        shop: text(get("shop")),
        status: text(get("status")).normalize("NFC").toUpperCase(),
        date: isoDate(get("date"), rowNo),
        value: money(get("value"), rowNo, COLUMNS.value),
        revenue: money(get("revenue"), rowNo, COLUMNS.revenue),
        adTopUp: money(get("adTopUp"), rowNo, COLUMNS.adTopUp),
        cost: money(get("cost"), rowNo, COLUMNS.cost),
        lines: [],
      });
    }
    const item = text(get("item"));
    if (!item) continue;
    if (!orders.length) throw new SaleworkFileError(`Dòng ${rowNo}: có sản phẩm nhưng không có mã đơn.`);
    orders[orders.length - 1].lines.push({ item, model: text(get("model")), sku: text(get("sku")), name: text(get("name")), quantity: money(get("quantity"), rowNo, COLUMNS.quantity) });
  }
  return orders.filter((o) => o.lines.length > 0);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** key → median amount per unit, from the (first) orders where every line has the same key. */
function unitAmounts(orders: Order[], key: (l: Line) => string, amount: (o: Order) => number, first = Infinity): Map<string, number> {
  const samples = new Map<string, number[]>();
  for (const o of orders) {
    const k = key(o.lines[0]);
    const units = o.lines.reduce((s, l) => s + l.quantity, 0);
    if (units <= 0 || amount(o) <= 0 || o.lines.some((l) => key(l) !== k)) continue;
    const list = samples.get(k);
    if (!list) samples.set(k, [amount(o) / units]);
    else if (list.length < first) list.push(amount(o) / units);
  }
  return new Map([...samples].map(([k, v]) => [k, median(v)]));
}

/**
 * Adds the unit cost of SKUs never sold alone: what is left of an order's cost
 * when it is the only unknown SKU (a SKU's cost is fixed, so this is exact).
 */
function withLeftoverCosts(orders: Order[], known: Map<string, number>): Map<string, number> {
  const samples = new Map<string, number[]>();
  for (const o of orders) {
    const unknown = new Set(o.lines.filter((l) => !known.has(l.sku)).map((l) => l.sku));
    if (unknown.size !== 1 || o.cost <= 0) continue;
    const [sku] = unknown;
    const units = o.lines.reduce((s, l) => s + (l.sku === sku ? l.quantity : 0), 0);
    const left = o.cost - o.lines.reduce((s, l) => s + (known.get(l.sku) ?? 0) * l.quantity, 0);
    if (units <= 0) continue;
    const list = samples.get(sku);
    if (list) list.push(Math.max(0, left) / units);
    else samples.set(sku, [Math.max(0, left) / units]);
  }
  return new Map([...known, ...[...samples].map(([k, v]) => [k, median(v)] as const)]);
}

/**
 * Splits one order amount over its lines (shares add up to 1). Lines with a
 * known unit amount weigh that much; unknown ones share what is left of the
 * total, or weigh an average line when nothing is left.
 */
function shares(lines: Line[], total: number, unit: (l: Line) => number | undefined): number[] {
  if (lines.length === 1) return [1];
  const known = lines.map((l) => {
    const u = unit(l);
    return u === undefined ? null : u * l.quantity;
  });
  const knownSum = known.reduce<number>((s, w) => s + (w ?? 0), 0);
  const knownUnits = lines.reduce((s, l, i) => s + (known[i] === null ? 0 : l.quantity), 0);
  const unknownUnits = lines.reduce((s, l, i) => s + (known[i] === null ? l.quantity : 0), 0);
  const left = total - knownSum;
  const perUnknownUnit = unknownUnits === 0 ? 0 : left > 0 ? left / unknownUnits : knownUnits > 0 ? knownSum / knownUnits : 1;
  const weights = lines.map((l, i) => known[i] ?? perUnknownUnit * l.quantity);
  const sum = weights.reduce((a, b) => a + b, 0);
  return sum > 0 ? weights.map((w) => w / sum) : lines.map(() => 1 / lines.length);
}

function shopReport(shopName: string, all: Order[]): ShopMarginReport {
  const orders = all.filter((o) => o.status === DONE || o.status === LOST);
  if (!orders.length) throw new SaleworkFileError(`Shop ${shopName} chưa có đơn nào hoàn tất trong file. Chọn khoảng thời gian cũ hơn.`);
  const done = orders.filter((o) => o.status === DONE);
  const priceByModel = unitAmounts(done, (l) => `${l.item}/${l.model}`, (o) => o.value);
  const priceByItem = unitAmounts(done, (l) => l.item, (o) => o.value);
  const priceBySku = unitAmounts(done, (l) => l.sku, (o) => o.value);
  const costBySku = withLeftoverCosts(done, unitAmounts(done, (l) => l.sku, (o) => o.cost));
  const totalCost = done.reduce((s, o) => s + o.cost, 0);
  const markup = totalCost > 0 ? done.reduce((s, o) => s + o.value, 0) / totalCost : 0;
  const usualPrice = (l: Line) => {
    const cost = costBySku.get(l.sku);
    return priceByModel.get(`${l.item}/${l.model}`) ?? priceByItem.get(l.item) ?? priceBySku.get(l.sku) ?? (cost !== undefined && markup > 0 ? cost * markup : undefined);
  };

  const products = new Map<string, ProductMargin>();
  for (const o of orders) {
    const valueShare = shares(o.lines, o.value, usualPrice);
    const costShare = shares(o.lines, o.cost, (l) => costBySku.get(l.sku));
    const net = o.revenue - o.adTopUp;
    const counted = new Set<string>();
    o.lines.forEach((l, i) => {
      let p = products.get(l.item);
      if (!p) products.set(l.item, (p = { itemId: l.item, name: l.name, orders: 0, lostOrders: 0, units: 0, grossValue: 0, placedValue: 0, netRevenue: 0, cost: 0, missingCostValue: 0 }));
      const value = o.value * valueShare[i];
      const cost = o.cost * costShare[i];
      p.units += l.quantity;
      p.grossValue += value;
      p.placedValue += o.status === LOST ? Math.max(value, (usualPrice(l) ?? 0) * l.quantity) : value;
      p.netRevenue += net * valueShare[i];
      p.cost += cost;
      // a refunded order has no cost because the goods came back: not a gap
      if (o.status === DONE && value > 0 && cost < 1) p.missingCostValue += value;
      if (!counted.has(l.item)) {
        p.orders++;
        if (o.status === LOST) p.lostOrders++;
      }
      counted.add(l.item);
    });
  }
  const dates = orders.map((o) => o.date).sort();
  return {
    shopName,
    from: dates[0],
    to: dates[dates.length - 1],
    ordersDone: done.length,
    ordersLost: orders.length - done.length,
    ordersSkipped: all.length - orders.length,
    adTopUp: Math.round(orders.reduce((s, o) => s + o.adTopUp, 0)),
    products: [...products.values()]
      .map((p) => ({ ...p, grossValue: Math.round(p.grossValue), placedValue: Math.round(p.placedValue), netRevenue: Math.round(p.netRevenue), cost: Math.round(p.cost), missingCostValue: Math.round(p.missingCostValue) }))
      .sort((a, b) => b.grossValue - a.grossValue || a.itemId.localeCompare(b.itemId)),
  };
}

export interface SaleworkCosts {
  /** Current cost price per SKU (lower case): the usual price of its newest orders. */
  costs: Array<{ sku: string; unitCost: number }>;
  /** Shopee variation → SKU, as mapped in Salework. */
  models: Array<{ itemId: string; modelId: string; sku: string }>;
}

const NEWEST_ORDERS = 5;

/** FEES-1: the cost list of the file (all shops: a SKU costs the same everywhere). */
export function readSaleworkCosts(rows: unknown[][]): SaleworkCosts {
  const orders = readOrders(rows).map((o) => ({ ...o, lines: o.lines.map((l) => ({ ...l, sku: l.sku.toLowerCase().slice(0, 200) })) }));
  const done = orders.filter((o) => o.status === DONE && o.lines.every((l) => l.sku)).sort((a, b) => b.date.localeCompare(a.date));
  const costs = withLeftoverCosts(done, unitAmounts(done, (l) => l.sku, (o) => o.cost, NEWEST_ORDERS));
  const models = new Map<string, SaleworkCosts["models"][number]>();
  for (const o of orders) {
    for (const l of o.lines) {
      const modelId = l.model || "0";
      if (l.sku && /^\d{1,20}$/.test(l.item) && /^\d{1,20}$/.test(modelId)) models.set(`${l.item}/${modelId}`, { itemId: l.item, modelId, sku: l.sku });
    }
  }
  return { costs: [...costs].flatMap(([sku, c]) => (c >= 1 ? [{ sku, unitCost: Math.round(c) }] : [])), models: [...models.values()] };
}

/** Rows of the first sheet (row 1 first) → one report per shop in the file. */
export function readSaleworkOrders(rows: unknown[][]): ShopMarginReport[] {
  const orders = readOrders(rows);
  if (!orders.length) throw new SaleworkFileError("File không có đơn hàng nào.");
  const byShop = new Map<string, Order[]>();
  for (const o of orders) {
    const list = byShop.get(o.shop);
    if (list) list.push(o);
    else byShop.set(o.shop, [o]);
  }
  return [...byShop].map(([shop, list]) => shopReport(shop, list));
}
