// ADS-WEEKLY-1: Zalo texts of the Monday report and the "campaign switched off"
// alert. Pure. Advisory only: the system never changes a campaign.
import { formatSeller } from "../channels/shopee/ads/performance.ts";
import type { WeeklyReport } from "../channels/shopee/ads/weekly-source.ts";
import type { WeeklyTask } from "../channels/shopee/ads/weekly.ts";

/** Zalo's limit is 2000 characters per text message. */
export const ADS_MESSAGE_MAX_CHARS = 1700;
/** The rest is on the page. */
const MAX_TASKS = 15;

const day = (iso: string) => iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/");
const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57).trimEnd()}…` : s);
const vnd = (v: number | null) => formatSeller("spend", v);
const roas = (v: number | null) => formatSeller("roas", v);

function taskText(t: WeeklyTask, i: number): string {
  const { campaign: c, result: r } = t;
  const change = r.newRoasTarget !== null ? ` ROAS đặt ${roas(c.roasTarget)} → ${roas(r.newRoasTarget)}` : r.newDailyBudget !== null ? ` ${vnd(c.dailyBudget)} → ${vnd(r.newDailyBudget)}/ngày` : "";
  return `${i + 1}. ${r.label.toUpperCase()}: ${short(c.displayName)} (${c.shopName})\n  ${change ? `${change.trim()}. ` : ""}Chi ${vnd(c.spend)}, ROAS thực ${roas(r.actualRoas)}, hòa vốn ${roas(r.breakevenRoas)}.`;
}

/** Blocks are never cut in the middle. */
function pages(title: string, blocks: string[]): string[] {
  const out: string[][] = [[]];
  let size = title.length + 10;
  for (const b of blocks) {
    if (out.at(-1)!.length && size + b.length + 2 > ADS_MESSAGE_MAX_CHARS) {
      out.push([]);
      size = title.length + 10;
    }
    out.at(-1)!.push(b);
    size += b.length + 2;
  }
  return out.map((p, i) => [out.length > 1 ? `${title} (${i + 1}/${out.length})` : title, ...p].join("\n\n"));
}

export function formatAdsWeeklyMessages(report: Pick<WeeklyReport, "range" | "plan" | "history">): string[] {
  const { act, rest, skipped } = report.plan;
  const all = [...act, ...rest];
  const spend = [...all, ...skipped].reduce((s, t) => s + t.campaign.spend, 0);
  const blocks = [
    `Tổng chi các chiến dịch đang chạy: ${vnd(spend)}.\nCần xử lý ${act.length}, chưa cần đổi ${rest.length}, chưa xét được ${skipped.length}.`,
    ...act.slice(0, MAX_TASKS).map(taskText),
    ...(act.length > MAX_TASKS ? [`Còn ${act.length - MAX_TASKS} chiến dịch khác trên trang Việc tuần này.`] : []),
    ...(report.history === "ok" ? [] : ["Lưu ý: hệ thống chưa biết đủ 7 ngày đổi cấu hình. Bỏ qua chiến dịch bạn vừa đổi."]),
    "Đây là gợi ý từ số liệu, hệ thống không đổi gì trên Shopee.",
  ];
  return pages(`VIỆC QUẢNG CÁO TUẦN NÀY (số liệu ${day(report.range.from)}–${day(report.range.to)})`, blocks);
}

export interface CampaignOffEvent {
  name: string;
  shopName: string;
  /** Raw Shopee status. */
  status: string;
  /** When the sync noticed it (ISO). */
  seenAt: string;
  /** Spend of the last 7 days. */
  spend: number;
}

const STATUS: Record<string, string> = { paused: "tạm dừng", closed: "đã đóng", ended: "kết thúc", deleted: "đã xóa" };

export function formatCampaignOffMessages(events: CampaignOffEvent[]): string[] {
  const at = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString();
  return pages(`CHIẾN DỊCH VỪA NGỪNG CHẠY (${events.length})`, [
    ...events.map((e) => `• ${short(e.name)} (${e.shopName})\n  Trạng thái: ${STATUS[e.status] ?? e.status}. Chi 7 ngày qua ${vnd(e.spend)}. Hệ thống thấy lúc ${at(e.seenAt).slice(11, 16)} ${day(at(e.seenAt))}.`),
    "Nếu không phải bạn chủ động tắt, hãy kiểm tra trên Shopee.",
  ]);
}
