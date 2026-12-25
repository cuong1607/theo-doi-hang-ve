// ADS-WEEKLY-1: who may receive Ads messages. They contain spend and margins, so
// they never go to "every active recipient" like the other reports: only to the
// names listed in ADS_ZALO_RECIPIENTS. Pure.
export type AdsRecipients = { ok: true; ids: string[] } | { ok: false; reason: "DISABLED" | "NO_RECIPIENTS" | "UNKNOWN_RECIPIENT" };

const key = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

export function resolveAdsRecipients(env: Record<string, string | undefined>, active: Array<{ id: string; name: string }>): AdsRecipients {
  if (env.ADS_ZALO_ENABLED !== "true") return { ok: false, reason: "DISABLED" };
  const names = (env.ADS_ZALO_RECIPIENTS ?? "").split(",").map(key).filter(Boolean);
  if (!names.length) return { ok: false, reason: "NO_RECIPIENTS" };
  const ids: string[] = [];
  for (const n of names) {
    const hit = active.filter((r) => key(r.name) === n);
    if (hit.length !== 1) return { ok: false, reason: "UNKNOWN_RECIPIENT" }; // missing or ambiguous: send nothing
    ids.push(hit[0].id);
  }
  return { ok: true, ids: [...new Set(ids)] };
}
