import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CatalogError } from "@/lib/purchasing/catalog/mutations";
import { previewGroupSizeSync, syncGroupSizes } from "@/lib/purchasing/catalog/size-sync";
import { createCorrelationId, logPurchasingEvent } from "@/lib/purchasing/logger";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const dynamic = "force-dynamic";

const draftSizeSchema = z.object({
  size: z.string().trim().min(1).max(40),
  displaySize: z.string().trim().min(1).max(40),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});

const syncSizesBodySchema = z.object({
  dryRun: z.boolean().default(true),
  mode: z.enum(["add_missing", "replace_with_group"]).default("add_missing"),
  scope: z.enum(["inherit_only", "selected_products", "all_products"]).default("inherit_only"),
  productIds: z.array(uuidSchema).max(500).optional(),
  switchSelectedToInherit: z.boolean().default(false),
  syncHiddenGroupSizesForInherit: z.boolean().default(false),
  draftGroupSizes: z.array(draftSizeSchema).max(50).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ groupId: string }> }
) {
  const startedAt = Date.now();
  const correlationId = createCorrelationId();
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;

  const { groupId } = await context.params;
  if (!uuidSchema.safeParse(groupId).success) {
    return NextResponse.json({ success: false, errorMessage: "ID nhóm không hợp lệ." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, errorMessage: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = syncSizesBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: parsed.error.issues[0]?.message ?? "Tham số đồng bộ không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.scope === "selected_products" && (!data.productIds || data.productIds.length === 0)) {
    return NextResponse.json(
      { success: false, errorMessage: "Vui lòng chọn ít nhất 1 mẫu sản phẩm để đồng bộ." },
      { status: 400 }
    );
  }

  try {
    if (data.dryRun) {
      const preview = await previewGroupSizeSync({
        groupId,
        mode: data.mode,
        scope: data.scope,
        productIds: data.productIds,
        switchSelectedToInherit: data.switchSelectedToInherit,
        syncHiddenGroupSizesForInherit: data.syncHiddenGroupSizesForInherit,
        draftGroupSizes: data.draftGroupSizes,
      });
      return NextResponse.json({ success: true, preview }, { headers: { "Cache-Control": "no-store" } });
    }

    const result = await syncGroupSizes({
      groupId,
      mode: data.mode,
      scope: data.scope,
      productIds: data.productIds,
      switchSelectedToInherit: data.switchSelectedToInherit,
      syncHiddenGroupSizesForInherit: data.syncHiddenGroupSizesForInherit,
      actorId: gate.auth.user.id,
    });
    logPurchasingEvent("info", {
      correlationId,
      route: "/api/purchasing/groups/[groupId]/sync-sizes",
      category: "size_sync",
      durationMs: Date.now() - startedAt,
      jobCount: result.processedProducts,
      successCount: result.updatedProducts,
      failureCount: result.failed.length,
    });
    return NextResponse.json({ success: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof CatalogError) {
      logPurchasingEvent("warn", {
        correlationId,
        route: "/api/purchasing/groups/[groupId]/sync-sizes",
        category: "size_sync",
        errorCode: err.code,
        durationMs: Date.now() - startedAt,
        message: err.message,
      });
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    logPurchasingEvent("error", {
      correlationId,
      route: "/api/purchasing/groups/[groupId]/sync-sizes",
      category: "size_sync",
      errorCode: "sync_error",
      durationMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : "unknown_sync_error",
    });
    return NextResponse.json(
      { success: false, errorMessage: "Lỗi đồng bộ kích thước nhóm." },
      { status: 500 }
    );
  }
}
