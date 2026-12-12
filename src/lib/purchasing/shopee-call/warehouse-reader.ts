import type { PatternLine } from "./report.ts";
import { WAREHOUSE_TABS, parseWarehouseCsv, parseWarehouseGrid, matchWarehouseStock, type StockEntry, type WarehouseCheck } from "./warehouse.ts";

/** Fixed Google host/tab IDs; no order data, cookies or app secrets are sent. */
export async function checkWarehouseStock(lines: readonly PatternLine[], spreadsheetId: string | undefined, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()): Promise<WarehouseCheck> {
  const needed = WAREHOUSE_TABS.filter((tab) => lines.some((l) => l.parentSku === tab.sku));
  const snapshots = await Promise.all(needed.map(async (tab) => {
    try {
      if (!spreadsheetId || !/^[a-zA-Z0-9_-]{20,100}$/.test(spreadsheetId)) throw new Error("warehouse_not_configured");
      const url = new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export`);
      url.searchParams.set("format", "csv"); url.searchParams.set("gid", tab.gid);
      const response = await fetchImpl(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok || !/\b(?:text|application)\/csv\b/i.test(response.headers.get("content-type") ?? "")) throw new Error("warehouse_read_failed");
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > 2097152) throw new Error("warehouse_too_large");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("warehouse_read_failed");
      const chunks: Uint8Array[] = []; let bytes = 0;
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          bytes += chunk.value.length;
          if (bytes > 2097152) { await reader.cancel(); throw new Error("warehouse_too_large"); }
          chunks.push(chunk.value);
        }
      } finally { reader.releaseLock(); }
      const all = new Uint8Array(bytes); let offset = 0;
      for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
      const parsed = parseWarehouseGrid(parseWarehouseCsv(new TextDecoder().decode(all)), tab.sku);
      return { source: { sku: tab.sku, title: tab.title, status: "ok" as const, issues: parsed.issues.length, issueCells: parsed.issues.slice(0, 10).map((i) => i.cell) }, entries: parsed.entries };
    } catch {
      // Unavailable is not zero inventory. Calling itself may still proceed.
      return { source: { sku: tab.sku, title: tab.title, status: "unavailable" as const, issues: 0 }, entries: [] as StockEntry[] };
    }
  }));
  return { checkedAt: now().toISOString(), matches: matchWarehouseStock(lines, snapshots.flatMap((s) => s.entries)), sources: snapshots.map((s) => s.source) };
}
