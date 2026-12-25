"use server";

// MARGIN-1: stores the per-product totals the browser read from a Salework
// file. The file itself (buyers, order numbers) is never sent here.
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { authorizeAction } from "@/lib/auth/session";
import { countAdvertisedMatches, saveShopMargins } from "@/lib/channels/shopee/margins/store";
import { createAdminClient } from "@/lib/supabase/admin";

const money = z.number().int().min(-1e13).max(1e13);
const day = z.iso.date();
const count = z.number().int().min(0).max(5_000_000);
const input = z.object({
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
  const { shopId, report } = parsed.data;
  const db = createAdminClient();
  const { data: shop } = await db.from("shops").select("id, shop_name").eq("id", shopId).eq("channel", "shopee").eq("is_active", true).maybeSingle();
  if (!shop) return { ok: false, message: "Không tìm thấy shop này." };
  try {
    const { advertised, matched } = await countAdvertisedMatches(db, shopId, report.products.map((p) => p.itemId));
    if (matched === 0 && advertised >= WRONG_SHOP_MIN) return { ok: false, message: `File này không có sản phẩm nào đang quảng cáo của shop ${shop.shop_name}. Kiểm tra lại shop đã chọn.` };
    await saveShopMargins(db, shopId, report, authz.auth.user.id);
    console.info(JSON.stringify({ source: "shopee-margins", event: "imported", shopId, products: report.products.length, matched, by: authz.auth.user.id }));
    revalidatePath("/shopee/margins");
    revalidatePath("/shopee/ads");
    return { ok: true, message: `Đã lưu ${report.products.length} sản phẩm của shop ${shop.shop_name}${advertised ? `, khớp ${matched}/${advertised} sản phẩm có quảng cáo` : ""}.` };
  } catch (e) {
    console.error(JSON.stringify({ source: "shopee-margins", event: "import_failed", shopId, message: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    return { ok: false, message: "Chưa lưu được. Nếu lỗi lặp lại, kiểm tra cập nhật cơ sở dữ liệu 00091 đã chạy chưa." };
  }
}
