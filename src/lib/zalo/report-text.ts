// Plain Unicode text for OA. No Markdown/HTML or styled Unicode alphabets.
export const REPORT_DIVIDER = "━━━━━━━━━━━━━━";
export function reportGroup(index: number, title: string): string {
  return `${["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"][index] ?? `${index + 1}.`} ${title}`;
}

export function reportDateTime(value: string | null | undefined): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric", hourCycle: "h23" }).format(new Date(value));
}
