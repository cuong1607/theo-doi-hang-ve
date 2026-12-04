import { NextResponse } from "next/server";

import { PURCHASING_STORAGE_BUCKET } from "@/lib/purchasing/config";
import { authorizePurchasingApi } from "@/lib/purchasing/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await authorizePurchasingApi("purchasing:view");
  if (!gate.ok) return gate.response;

  return NextResponse.json(
    {
      success: true,
      module: "purchasing",
      phase: "02-foundation",
      role: gate.auth.profile.role,
      storageBucket: PURCHASING_STORAGE_BUCKET,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
