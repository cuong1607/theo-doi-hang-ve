import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSyncConfig } from "../core/sync-config.ts";
import { runShopeeSchedulerTick } from "./sync-service.ts";

test("scheduler preserves all old jobs, logs, snapshots and hourly rows by default", async () => {
  const rpcCalls: string[] = [];
  const db = {
    rpc(name: string) {
      rpcCalls.push(name);
      if (name.startsWith("prune_")) throw new Error("history must not be deleted");
      return Promise.resolve({ data: [], error: null });
    },
    from() {
      const result = { data: [], error: null, count: 0 };
      const q = {
        select() { return q; }, eq() { return q; }, in() { return q; }, or() { return q; }, upsert() { return q; },
        delete() { throw new Error("history must not be deleted"); },
        then(resolve: (value: typeof result) => unknown) { return Promise.resolve(result).then(resolve); },
      };
      return q;
    },
  } as unknown as SupabaseClient;
  for (const preserveHistory of [undefined, true]) {
    const result = await runShopeeSchedulerTick(db, { config: getSyncConfig({}), providerMode: "live", syncTypes: [], preserveHistory });
    assert.equal(result.pruned, 0);
    assert.deepEqual(result.retention, { snapshots: 0, logs: 0, adsHourly: 0, adsSnapshots: 0, error: null });
  }
  assert.ok(!rpcCalls.some((name) => name.startsWith("prune_")));
});
