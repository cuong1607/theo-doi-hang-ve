import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { advanceCallRun, createCallRun, recentCallRuns, previewCallWarehouse } from "@/lib/purchasing/shopee-call/server";
import { callAutomationStatus } from "@/lib/purchasing/shopee-call/automation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create") }).strict(),
  z.object({ action: z.literal("check_stock"), id: z.string().uuid() }).strict(),
  z.object({ action: z.enum(["step", "send", "cancel"]), id: z.string().uuid() }).strict(),
]);
export async function GET() {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;
  try { const [runs, automation] = await Promise.all([recentCallRuns(), callAutomationStatus()]); return NextResponse.json({ runs, automation }, { headers }); }
  catch { return NextResponse.json({ error: "Không đọc được các bản gọi hàng." }, { status: 500, headers }); }
}
export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 403, headers });
  const raw = await req.text();
  if (raw.length > 2048) return NextResponse.json({ error: "Yêu cầu quá dài." }, { status: 400, headers });
  let body;
  try { body = schema.parse(JSON.parse(raw)); }
  catch { return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400, headers }); }
  try {
    if (body.action === "check_stock") return NextResponse.json({ warehouse: await previewCallWarehouse(body.id) }, { headers });
    const run = body.action === "create" ? await createCallRun(gate.auth.user.id) : await advanceCallRun(body.id, body.action);
    return NextResponse.json({ run }, { headers });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const message = code === "need_five_connected_shops" ? "Cần đủ 5 shop Shopee đang kết nối để không bỏ sót đơn."
      : code.startsWith("gmf_") ? "Chưa xác minh được nhóm GMF duy nhất hoặc kết nối OA. Chưa tạo/gửi bản gọi hàng."
      : "Chưa hoàn tất thao tác. Hãy tải lại trạng thái trước khi chạy tiếp; hệ thống không tự gửi lại tin chưa rõ kết quả.";
    return NextResponse.json({ error: message }, { status: 503, headers });
  }
}
