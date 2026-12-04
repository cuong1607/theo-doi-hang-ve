import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { previewImportBatch } from "@/lib/purchasing/catalog/mutations";
import { authorizePurchasingApi } from "@/lib/purchasing/server";

export const dynamic = "force-dynamic";

const previewSchema = z.object({
  items: z
    .array(
      z.object({
        clientId: z.string().min(1).max(120),
        groupCode: z.string().max(64),
        productName: z.string().max(200),
        fileSize: z.number().nonnegative(),
        error: z.string().max(300).optional(),
      })
    )
    .min(1, "Danh sách xem trước đang trống.")
    .max(2000, "Tối đa 2.000 file mỗi lần xem trước."),
});

export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:import");
  if (!gate.ok) return gate.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, errorMessage: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: parsed.error.issues[0]?.message ?? "Dữ liệu xem trước không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const preview = await previewImportBatch(parsed.data.items);
    return NextResponse.json({ success: true, ...preview });
  } catch (err) {
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi phân tích dữ liệu import." },
      { status: 500 }
    );
  }
}
