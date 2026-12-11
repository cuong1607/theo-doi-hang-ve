// Run: node --test src/lib/auth/permissions.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

import { PERMISSIONS, hasPermission, isRole, type Permission, type Role } from "./permissions.ts";
import { safeNextPath } from "./redirect.ts";

// APP-SHELL-1: entering an app (navigation only); the system app stays admin-only,
// and purchasing (Phase 02) is operators-only (admin + staff, hidden from viewer).
const APP_ENTRY: Permission[] = ["app:accounting", "app:shopee", "app:creative", "app:marketing"];

const EXPECTED: Record<Role, Permission[]> = {
  admin: (Object.keys(PERMISSIONS) as Permission[]).filter((p) => p !== "cost:view" && p !== "cost:manage"),
  staff: [
    "dashboard:view", "receipt:view", "invoice:view", "outstanding:view", "debt:view", "payment:view",
    "product:view", "supplier:view", "channel:view", "receipt:create", "receipt:edit", "invoice:create", "invoice:edit",
    "payment:create", "channel:map", "channel:sync", "return:receive",
    // ZALO PERSONAL Phase 03 — necessary only; data grants decide what is visible
    "zalo_personal:use", "app:zalo",
    // ZALO PERSONAL Phase 04 — Ask AI inside the same data scope
    "zalo_personal:ai",
    // self-service: own connection only
    "zalo_personal:connect",
    // PHASE 05 — Central AI System Assistant (each tool still needs its screen permission)
    "ai_system:use",
    // PURCHASING Phase 02 — staff may view catalog and place calls (cannot manage/import)
    "app:purchasing", "purchasing:view", "purchasing:call",
    ...APP_ENTRY,
  ],
  viewer: [
    "dashboard:view", "receipt:view", "invoice:view", "outstanding:view", "debt:view", "payment:view",
    "product:view", "supplier:view", "channel:view",
    ...APP_ENTRY,
  ],
};

test("role matrix: each role has exactly the expected permissions", () => {
  for (const role of ["admin", "staff", "viewer"] as Role[]) {
    const granted = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => hasPermission(role, p)).sort();
    assert.deepEqual(granted, [...EXPECTED[role]].sort(), role);
  }
});

test("viewer is read-only: no create/edit/manage permission at all", () => {
  for (const p of Object.keys(PERMISSIONS) as Permission[]) {
    // app:* = may open an app shell (navigation), never a write
    if (!p.endsWith(":view") && !p.startsWith("app:")) assert.equal(hasPermission("viewer", p), false, p);
  }
});

test("staff cannot manage users, notifications, integrations, purchasing or master data", () => {
  for (const p of [
    "user:manage",
    "notification:manage",
    "integration:manage",
    "product:manage",
    "supplier:manage",
    "purchasing:manage",
    "purchasing:import",
  ] as Permission[]) {
    assert.equal(hasPermission("staff", p), false, p);
  }
});

test("purchasing RBAC: admin full, staff view+call, viewer none", () => {
  for (const p of ["app:purchasing", "purchasing:view", "purchasing:call", "purchasing:manage", "purchasing:import"] as Permission[]) {
    assert.equal(hasPermission("admin", p), true, `admin ${p}`);
    assert.equal(hasPermission("viewer", p), false, `viewer ${p}`);
  }
  assert.equal(hasPermission("staff", "app:purchasing"), true);
  assert.equal(hasPermission("staff", "purchasing:view"), true);
  assert.equal(hasPermission("staff", "purchasing:call"), true);
  assert.equal(hasPermission("staff", "purchasing:manage"), false);
  assert.equal(hasPermission("staff", "purchasing:import"), false);
});

test("no role / unknown role => nothing", () => {
  assert.equal(hasPermission(null, "dashboard:view"), false);
  assert.equal(hasPermission(undefined, "receipt:view"), false);
  assert.equal(isRole("superadmin"), false);
  assert.equal(isRole("admin"), true);
});

test("safeNextPath: only same-origin paths, never auth pages or open redirects", () => {
  assert.equal(safeNextPath("/receipts?from=2026-09-01"), "/receipts?from=2026-09-01");
  assert.equal(safeNextPath(undefined), "/apps");
  assert.equal(safeNextPath("https://evil.example"), "/apps");
  assert.equal(safeNextPath("//evil.example"), "/apps");
  assert.equal(safeNextPath("/\\evil.example"), "/apps");
  assert.equal(safeNextPath("/login"), "/apps");
  assert.equal(safeNextPath("/account-disabled"), "/apps");
});
