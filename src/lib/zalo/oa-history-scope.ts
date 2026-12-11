/** A relinked Zalo account must not expose the previous internal owner's messages. */
export function oaHistoryFilter(scopes: ReadonlyArray<{ id: string; linkedAt: string }>): string {
  if (!scopes.length || scopes.length > 50) throw new Error("Invalid OA history scope");
  return scopes.map((s) => {
    if (!/^[a-f0-9-]{36}$/i.test(s.id) || !Number.isFinite(Date.parse(s.linkedAt))) throw new Error("Invalid OA history scope");
    return `and(conversation_id.eq.${s.id},created_at.gte.${new Date(s.linkedAt).toISOString()})`;
  }).join(",");
}
