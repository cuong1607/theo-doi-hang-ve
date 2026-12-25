// node --test src/lib/channels/shopee/margins/margins.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

import { marginOf, matchShop } from "./margin.ts";
import { readSaleworkOrders, SaleworkFileError } from "./salework-orders.ts";

const HEAD = ["Mã đơn", "Trạng thái", "Shop", "Ngày tạo", "Khách hàng", "Mã sản phẩm", "Mã Salework", "Tên sản phẩm", "Mã phân loại", "Số lượng", "Tổng giá trị sản phẩm", "Nạp ví QC / phí hỗ trợ kỹ thuật", "Doanh thu từ Shopee", "Chi phí giá vốn"];
const GROUPS = HEAD.map((h) => (h.startsWith("Nạp") ? "Phí sàn & Trợ giá" : h));
type L = [item: number, sku: string, model: number, qty: number];
/** Money sits on the first line of an order only, like the real file. */
const order = (id: string, lines: L[], [value, topUp, revenue, cost]: number[], status = "THÀNH CÔNG", shop = "shop_a", date = "10/11/2026") =>
  lines.map(([item, sku, model, qty], i) => (i ? [null, null, null, null, null, item, sku, `SP ${item}`, model, qty] : [id, status, shop, date, "Nguyễn Văn Khách", item, sku, `SP ${item}`, model, qty, value, topUp, revenue, cost]));
const file = (...orders: unknown[][][]) => [GROUPS, HEAD, ...orders.flat()];
const A: L = [1, "a", 11, 1];
const B: L = [2, "b", 21, 1];

test("one product per order: totals, days and statuses", () => {
  const [r, ...rest] = readSaleworkOrders(
    file(order("1", [A], [100_000, 0, 62_000, 40_000]), order("2", [A], [100_000, 0, 60_000, 40_000], "THÀNH CÔNG", "shop_a", "09/12/2026"), order("3", [A], [0, 0, -1_700, 0], "THẤT THU"), order("4", [A], [100_000, 0, 65_000, 40_000], "ĐANG GIAO")),
  );
  assert.equal(rest.length, 0);
  assert.deepEqual([r.shopName, r.from, r.to, r.ordersDone, r.ordersLost, r.ordersSkipped], ["shop_a", "2026-11-10", "2026-12-09", 2, 1, 1]);
  assert.deepEqual(r.products, [{ itemId: "1", name: "SP 1", orders: 3, lostOrders: 1, units: 3, grossValue: 200_000, placedValue: 300_000, netRevenue: 120_300, cost: 80_000, missingCostValue: 0 }]);
});

test("nothing personal leaves the reader", () => {
  const out = JSON.stringify(readSaleworkOrders(file(order("260101SECRET", [A], [100_000, 0, 62_000, 40_000]))));
  assert.ok(!out.includes("SECRET") && !out.includes("Khách"));
});

test("a mixed order is split by usual price and usual cost, and nothing is lost", () => {
  const [r] = readSaleworkOrders(file(order("1", [A], [100_000, 0, 60_000, 40_000]), order("2", [B], [300_000, 0, 180_000, 60_000]), order("3", [A, B], [400_000, 0, 240_000, 100_000])));
  const by = Object.fromEntries(r.products.map((p) => [p.itemId, p]));
  assert.deepEqual([by[1].grossValue, by[1].netRevenue, by[1].cost, by[1].orders], [200_000, 120_000, 80_000, 2]);
  assert.deepEqual([by[2].grossValue, by[2].netRevenue, by[2].cost, by[2].orders], [600_000, 360_000, 120_000, 2]);
});

test("a gift never sold alone is priced from its cost, not from the rest of the order", () => {
  // the rug is sold dearer in this order: the extra belongs to the rug, not to the 2.000 đ coaster
  const rows = file(order("1", [A], [100_000, 0, 60_000, 40_000]), order("2", [A, B], [150_000, 0, 90_000, 42_000]));
  const by = Object.fromEntries(readSaleworkOrders(rows)[0].products.map((p) => [p.itemId, p]));
  assert.equal(by[2].cost, 2_000);
  assert.ok(by[2].grossValue > 0 && by[2].grossValue < 10_000, String(by[2].grossValue));
  assert.equal(by[1].grossValue + by[2].grossValue, 250_000);
});

test("two variations of one product count as one order", () => {
  const [r] = readSaleworkOrders(file(order("1", [A, [1, "a", 12, 2]], [300_000, 0, 180_000, 120_000])));
  assert.deepEqual([r.products.length, r.products[0].orders, r.products[0].units, r.products[0].grossValue], [1, 1, 3, 300_000]);
});

test("ads top-ups are put back; a missing cost is reported", () => {
  const [r] = readSaleworkOrders(file(order("1", [A], [100_000, -10_000, 50_000, 0])));
  assert.deepEqual([r.adTopUp, r.products[0].netRevenue, r.products[0].missingCostValue], [-10_000, 60_000, 100_000]);
  assert.equal(marginOf(r.products)?.reliable, false);
});

test("several shops → one report each", () => {
  const r = readSaleworkOrders(file(order("1", [A], [1, 0, 1, 1]), order("2", [B], [1, 0, 1, 1], "THÀNH CÔNG", "shop_b")));
  assert.deepEqual(r.map((x) => [x.shopName, x.products.length]), [["shop_a", 1], ["shop_b", 1]]);
});

test("a file that is not this export is refused with a readable reason", () => {
  const bad = (rows: unknown[][], re: RegExp) => assert.throws(() => readSaleworkOrders(rows), (e) => e instanceof SaleworkFileError && re.test(e.message));
  bad([["STT", "Mã sản phẩm", "Phí nền tảng"]], /Top 20/);
  bad([HEAD.filter((h) => h !== "Chi phí giá vốn")], /thiếu cột: Chi phí giá vốn/);
  bad(file(), /không có đơn hàng/);
  bad(file(order("1", [A], [1, 0, 1, 1], "ĐANG GIAO")), /chưa có đơn nào hoàn tất/);
  bad(file(order("1", [A], [1, 0, 1, 1]), order("2", [A], [1, 0, 1, 1]), order("1", [A], [1, 0, 1, 1])), /lặp lại/);
});

test("margin and break-even ROAS", () => {
  const m = marginOf([{ orders: 30, lostOrders: 0, grossValue: 1_000, placedValue: 1_000, netRevenue: 620, cost: 370, missingCostValue: 0 }])!;
  assert.deepEqual([m.feePct.toFixed(2), m.costPct.toFixed(2), m.marginPct.toFixed(2), m.breakEvenRoas, m.reliable], ["0.38", "0.37", "0.25", 4, true]);
  assert.equal(marginOf([{ orders: 30, lostOrders: 0, grossValue: 100, placedValue: 100, netRevenue: 50, cost: 60, missingCostValue: 0 }])!.breakEvenRoas, null, "loses money before ads");
  assert.equal(marginOf([{ orders: 19, lostOrders: 0, grossValue: 100, placedValue: 100, netRevenue: 60, cost: 30, missingCostValue: 0 }])!.reliable, false, "too few orders");
  assert.equal(marginOf([]), null);
});

test("lost orders raise the break-even ROAS, not the margin", () => {
  const lost = marginOf([{ orders: 40, lostOrders: 10, grossValue: 1_000, placedValue: 1_250, netRevenue: 620, cost: 370, missingCostValue: 0 }])!;
  assert.deepEqual([lost.marginPct.toFixed(2), lost.lostPct, lost.adsMarginPct.toFixed(2), lost.breakEvenRoas], ["0.25", 0.25, "0.20", 5]);
});

test("a lost order counts at its usual price; one that kept its value is not raised twice", () => {
  const p = readSaleworkOrders(file(order("1", [A], [100_000, 0, 60_000, 40_000]), order("2", [[1, "a", 11, 2]], [0, 0, -2_700, 0], "THẤT THU"), order("3", [A], [120_000, 0, -2_700, 0], "THẤT THU")))[0].products[0];
  assert.deepEqual([p.orders, p.lostOrders, p.grossValue, p.placedValue], [3, 2, 220_000, 100_000 + 200_000 + 120_000]);
});

test("shop matching: one clear match or nothing", () => {
  const shops = [{ name: "Công Trang Bedding" }, { name: "HOMIES" }, { name: "homies.outlet" }];
  assert.equal(matchShop("congtrangbedding", shops)?.name, "Công Trang Bedding");
  assert.equal(matchShop("homies", shops)?.name, "HOMIES");
  assert.equal(matchShop("lạ", shops), null);
  assert.equal(matchShop("outlet", [{ name: "a outlet" }, { name: "b outlet" }]), null);
});
