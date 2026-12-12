import { CALL_SKUS } from "./report.ts";

export const CALL_SCHEDULE = [
  { key: "0620", time: "06:20", minute: 380, skus: [...CALL_SKUS], label: "Đầu ngày · Bali + Cừu" },
  { key: "1130", time: "11:30", minute: 690, skus: [...CALL_SKUS], label: "Bổ sung · Bali + Cừu" },
  { key: "1400", time: "14:00", minute: 840, skus: ["tham_bali_to"] as Array<typeof CALL_SKUS[number]>, label: "Bổ sung · Bali" },
  { key: "1445", time: "14:45", minute: 885, skus: ["tham_bali_to"] as Array<typeof CALL_SKUS[number]>, label: "Lượt cuối · Bali" },
] as const;
export type CallSlotKey = typeof CALL_SCHEDULE[number]["key"];
export function vietnamClock(now: Date) {
  const local = new Date(now.getTime() + 7 * 3600000);
  return { date: local.toISOString().slice(0, 10), minute: local.getUTCHours() * 60 + local.getUTCMinutes() };
}
/** A calling day starts at 06:20. Midnight manual tests belong to the previous day. */
export function callingDate(now: Date): string {
  const clock = vietnamClock(now);
  return clock.minute < 380 ? new Date(Date.parse(`${clock.date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10) : clock.date;
}
export function dueCallSlots(now: Date, enabledFrom: string) {
  const clock = vietnamClock(now);
  return clock.date < enabledFrom ? [] : CALL_SCHEDULE.filter((slot) => slot.minute <= clock.minute).map((slot) => ({ ...slot, date: clock.date }));
}
