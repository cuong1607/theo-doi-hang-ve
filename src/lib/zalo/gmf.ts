import { zaloFetch, type FetchImpl } from "./client.ts";

export const GMF_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** Verify the signed event targets the sole enabled OA group. No member data is read. */
export async function verifySoleGmfGroup(accessToken: string, groupId: string, fetchImpl: FetchImpl = fetch): Promise<void> {
  if (!GMF_ID.test(groupId)) throw new Error("gmf_invalid_group");
  if (await getSoleGmfGroup(accessToken, fetchImpl) !== groupId) throw new Error("gmf_group_not_approved");
}

export async function getSoleGmfGroup(accessToken: string, fetchImpl: FetchImpl = fetch): Promise<string> {
  const r = await zaloFetch("https://openapi.zalo.me/v3.0/oa/group/getgroupsofoa?offset=0&count=2", { headers: { access_token: accessToken } }, fetchImpl);
  const body = await r.json();
  if (!r.ok || body?.error !== 0 || !body.data) {
    const code = Number.isInteger(body?.error) ? body.error : r.status;
    throw new Error(`gmf_groups_read_failed_${code}`);
  }
  const list = body.data;
  if (Number(list.total) !== 1 || list.groups?.length !== 1 || !GMF_ID.test(String(list.groups[0].group_id ?? "")) || list.groups[0].status !== "enabled") throw new Error("gmf_group_not_approved");
  return String(list.groups[0].group_id);
}

export async function sendGmfText(accessToken: string, groupId: string, text: string, fetchImpl: FetchImpl = fetch): Promise<{ ok: true; providerMessageId: string | null } | { ok: false; errorCode: string }> {
  if (!GMF_ID.test(groupId) || !text.trim() || text.length > 1900) return { ok: false, errorCode: "invalid_input" };
  try {
    const r = await zaloFetch("https://openapi.zalo.me/v3.0/oa/group/message", { method: "POST", headers: { access_token: accessToken, "Content-Type": "application/json" }, body: JSON.stringify({ recipient: { group_id: groupId }, message: { text } }) }, fetchImpl);
    const b = await r.json();
    return r.ok && b?.error === 0 ? { ok: true, providerMessageId: typeof b.data?.message_id === "string" ? b.data.message_id : null } : { ok: false, errorCode: String(b?.error ?? r.status) };
  } catch { return { ok: false, errorCode: "gmf_send_failed" }; }
}
