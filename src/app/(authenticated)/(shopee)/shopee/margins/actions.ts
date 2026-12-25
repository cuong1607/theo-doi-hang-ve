"use server";

// MARGIN-1: stores the per-product totals the browser read from a Salework
// file. The file itself (buyers, order numbers) is never sent here.
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { authorizeAction } from "@/lib/auth/session";
import { enqueueFeeSync } from "@/lib/channels/shopee/margins/fee-sync";
import { countAdvertisedMatches, deleteOperatingCost, saveOperatingCost, saveOtherCostPct, saveShopMargins, saveSkuCosts, setFeeSync } from "@/lib/channels/shopee/margins/store";
import { createAdminClient } from "@/lib/supabase/admin";

const money = z.number().int().min(-1e13).max(1e13);
const day = z.iso.date();
const count = z.number().int().min(0).max(5_000_000);
const sku = z.string().min(1).max(200).refine((s) => s === s.trim().toLowerCase());
const id = z.string().regex(/^[0-9]{1,20}$/);
const unitCost = z.number().int().min(1).max(1e9);
const input = z.object({
  costs: z.object({ costs: z.array(z.object({ sku, unitCost })).max(20_000), models: z.array(z.object({ itemId: id, modelId: id, sku })).max(50_000) }),
  shopId: z.string().uuid(),
  report: z
    .object({
      shopName: z.string().max(200),
      from: day,
      to: day,
      ordersDone: count,
      ordersLost: count,
      ordersSkipped: count,
      adTopUp: money,
      products: z
        .array(
          z.object({
            itemId: z.string().regex(/^[0-9]{1,20}$/),
            name: z.string().max(500),
            orders: count.min(1),
            lostOrders: count,
            units: count,
            grossValue: money,
            placedValue: money,
            netRevenue: money,
            cost: money,
            missingCostValue: money,
          }),
        )
        .min(1)
        .max(3000),
    })
    .refine((r) => r.from <= r.to && new Set(r.products.map((p) => p.itemId)).size === r.products.length),
});

/** From this many advertised products, a file matching none of them belongs to another shop. */
const WRONG_SHOP_MIN = 5;

export type SaveMarginsResult = { ok: true; message: string } | { ok: false; message: string };

export async function saveMargins(raw: unknown): Promise<SaveMarginsResult> {
  const authz = await authorizeAction("channel:manage");
  if (!authz.ok) return { ok: false, message: authz.message };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Số liệu đọc từ file không hợp lệ, chưa lưu gì." };
  const { shopId, report, costs } = parsed.data;
  const db = createAdminClient();
  const { data: shop } = await db.from("shops").select("id, shop_name").eq("id", shopId).eq("channel", "shopee").eq("is_active", true).maybeSingle();
  if (!shop) return { ok: false, message: "Không tìm thấy shop này." };
  try {
    const { advertised, matched } = await countAdvertisedMatches(db, shopId, report.products.map((p) => p.itemId));
    if (matched === 0 && advertised >= WRONG_SHOP_MIN) return { ok: false, message: `File này không có sản phẩm nào đang quảng cáo của shop ${shop.shop_name}. Kiểm tra lại shop đã chọn.` };
    await saveShopMargins(db, shopId, report, authz.auth.user.id);
    const saved = await saveSkuCosts(db, costs, "salework", authz.auth.user.id);
    console.info(JSON.stringify({ source: "shopee-margins", event: "imported", shopId, products: report.products.length, matched, costs: saved, by: authz.auth.user.id }));
    refreshPages();
    return { ok: true, message: `Đã lưu ${report.products.length} sản phẩm của shop ${shop.shop_name}${advertised ? `, khớp ${matched}/${advertised} sản phẩm có quảng cáo` : ""}, và giá vốn của ${saved} mã hàng.` };
  } catch (e) {
    console.error(JSON.stringify({ source: "shopee-margins", event: "import_failed", shopId, message: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    return { ok: false, message: "Chưa lưu được. Nếu lỗi lặp lại, kiểm tra cập nhật cơ sở dữ liệu 00093 đã chạy chưa." };
  }
}

function refreshPages() {
  for (const p of ["/shopee/margins", "/shopee/ads", "/shopee/ads/weekly"]) revalidatePath(p);
}

async function change(what: string, run: (userId: string) => Promise<string>): Promise<SaveMarginsResult> {
  const authz = await authorizeAction("channel:manage");
  if (!authz.ok) return { ok: false, message: authz.message };
  try {
    const message = await run(authz.auth.user.id);
    refreshPages();
    return { ok: true, message };
  } catch (e) {
    console.error(JSON.stringify({ source: "shopee-margins", event: `${what}_failed`, message: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    return { ok: false, message: "Chưa thực hiện được. Hãy thử lại." };
  }
}

const shopInput = z.object({ shopId: z.string().uuid() });

async function liveShop(shopId: string) {
  const db = createAdminClient();
  const { data } = await db.from("shops").select("id").eq("id", shopId).eq("channel", "shopee").eq("data_source", "live").eq("is_active", true).maybeSingle();
  if (!data) throw new Error("shop not found");
  return db;
}

/** FEES-1: only our own read schedule; nothing is sent to Shopee. */
export async function switchFeeSync(raw: unknown): Promise<SaveMarginsResult> {
  const parsed = shopInput.extend({ enabled: z.boolean() }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Yêu cầu không hợp lệ." };
  const { shopId, enabled } = parsed.data;
  return change("switch", async (userId) => {
    const db = await liveShop(shopId);
    await setFeeSync(db, shopId, enabled, userId);
    if (enabled) await enqueueFeeSync(db, shopId, userId);
    return enabled ? "Đã bật." : "Đã tắt.";
  });
}

export async function startFeeSync(raw: unknown): Promise<SaveMarginsResult> {
  const parsed = shopInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Yêu cầu không hợp lệ." };
  return change("start", async (userId) => {
    await enqueueFeeSync(await liveShop(parsed.data.shopId), parsed.data.shopId, userId);
    return "Đã xếp lượt đọc.";
  });
}

export async function saveCost(raw: unknown): Promise<SaveMarginsResult> {
  const parsed = z.object({ sku, unitCost }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Giá vốn phải là số tiền lớn hơn 0." };
  return change("cost", async (userId) => {
    await saveSkuCosts(createAdminClient(), { costs: [parsed.data], models: [] }, "manual", userId);
    return "Đã lưu";
  });
}

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const operatingCost = z
  .object({ id: z.string().uuid().nullable(), name: z.string().trim().min(1).max(80), kind: z.enum(["monthly", "per_order"]), amount: z.number().int().min(1).max(1e11), shopId: z.string().uuid().nullable(), fromMonth: month, toMonth: month.nullable() })
  .refine((c) => c.toMonth === null || c.toMonth >= c.fromMonth);

export async function saveOtherCost(raw: unknown): Promise<SaveMarginsResult> {
  const parsed = operatingCost.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Hãy nhập tên, số tiền lớn hơn 0 và tháng bắt đầu; tháng kết thúc không được trước tháng bắt đầu." };
  return change("other_cost", async (userId) => {
    const db = parsed.data.shopId ? await liveShop(parsed.data.shopId) : createAdminClient();
    await saveOperatingCost(db, parsed.data, userId);
    return "Đã lưu.";
  });
}

export async function removeOtherCost(raw: unknown): Promise<SaveMarginsResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Yêu cầu không hợp lệ." };
  return change("other_cost_delete", async () => {
    await deleteOperatingCost(createAdminClient(), parsed.data.id);
    return "Đã xóa.";
  });
}

/** Other costs as % of revenue; null goes back to the list of costs. */
export async function saveOtherCostShare(raw: unknown): Promise<SaveMarginsResult> {
  const parsed = z.object({ pct: z.number().min(0.01).max(100).nullable() }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Tỉ lệ phải lớn hơn 0 và không quá 100%." };
  return change("other_cost_share", async (userId) => {
    await saveOtherCostPct(createAdminClient(), parsed.data.pct, userId);
    return "Đã lưu.";
  });
}
