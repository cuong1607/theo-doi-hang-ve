import { zaloFetch, type FetchImpl } from "./client.ts";

export const GMF_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** Resolve only the sole enabled group. No names, avatars or member profiles are retained. */
export async function soleGmfAudience(accessToken: string, groupId: string, oaId: string, fetchImpl: FetchImpl = fetch): Promise<string[]> {
  if (!GMF_ID.test(groupId)) throw new Error("gmf_invalid_group");
  const read = async (path: string) => {
    const r = await zaloFetch(`https://openapi.zalo.me/v3.0/oa/group/${path}`, { headers: { access_token: accessToken } }, fetchImpl);
    const body = await r.json();
    if (!r.ok || body?.error !== 0 || !body.data) {
      const stage = path.startsWith("getgroupsofoa") ? "groups" : "members";
      const code = Number.isInteger(body?.error) ? body.error : r.status;
      throw new Error(`gmf_${stage}_read_failed_${code}`);
    }
    return body.data;
  };
  const list = await read("getgroupsofoa?offset=0&count=2");
  if (Number(list.total) !== 1 || list.groups?.length !== 1 || list.groups[0].group_id !== groupId || list.groups[0].status !== "enabled") throw new Error("gmf_group_not_approved");
  let members;
  try {
    members = await read(`listmember?group_id=${encodeURIComponent(groupId)}&offset=0&count=100`);
  } catch (error) {
    // Zalo may restrict member information for the server's location. The sole
    // group has already been verified; an empty audience grants NO business tools.
    if (error instanceof Error && error.message === "gmf_members_read_failed_-501") {
      console.warn(JSON.stringify({ source: "gmf", event: "members_unavailable", mode: "knowledge_only", code: -501 }));
      return [];
    }
    throw error;
  }
  // Never authorize a partial membership list. Large groups require pagination support first.
  if (!Array.isArray(members.members) || members.members.length !== Number(members.total) || members.members.length > 100) throw new Error("gmf_incomplete_members");
  const ids: string[] = [];
  for (const member of members.members) {
    if (member.oa_id === oaId) continue;
    if (!/^[0-9]{1,32}$/.test(member.user_id ?? "")) throw new Error("gmf_unknown_member");
    ids.push(String(member.user_id));
  }
  if (!ids.length) throw new Error("gmf_empty_group");
  return [...new Set(ids)];
}

export async function sendGmfText(accessToken: string, groupId: string, text: string, fetchImpl: FetchImpl = fetch): Promise<{ ok: true; providerMessageId: string | null } | { ok: false; errorCode: string }> {
  if (!GMF_ID.test(groupId) || !text.trim() || text.length > 1900) return { ok: false, errorCode: "invalid_input" };
  try {
    const r = await zaloFetch("https://openapi.zalo.me/v3.0/oa/group/message", { method: "POST", headers: { access_token: accessToken, "Content-Type": "application/json" }, body: JSON.stringify({ recipient: { group_id: groupId }, message: { text } }) }, fetchImpl);
    const b = await r.json();
    return r.ok && b?.error === 0 ? { ok: true, providerMessageId: typeof b.data?.message_id === "string" ? b.data.message_id : null } : { ok: false, errorCode: String(b?.error ?? r.status) };
  } catch { return { ok: false, errorCode: "gmf_send_failed" }; }
}
