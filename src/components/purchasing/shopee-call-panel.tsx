"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface RunView {
  id: string; status: string; report: string; error: string | null;
  scannedTasks: number; totalTasks: number; verifyAt: number; verifyTotal: number;
  lines: number; quantity: number; excluded: number; apiCalls: number;
  createdAt: string; sentAt: string | null; busy?: boolean; stopped?: boolean;
  callDate?: string; source?: string; scheduleSlot?: string | null;
  messages: Array<{ part: number; status: string; provider_message_id: string | null }>;
  issues?: Array<{ orderSn: string; sku: string; variation: string; reason: string }>;
}
const names: Record<string, string> = { scanning: "Đang đọc Shopee", verifying: "Đang kiểm tra lại trạng thái đơn", ready: "Đã tạo bản gọi hàng, chưa gửi", sending: "Đang gửi vào GMF", sent: "Đã gửi GMF và ghi nhận chống trùng", empty: "Không có hàng mới đủ điều kiện", failed: "Cần kiểm tra", uncertain: "Cần đối chiếu tin đã gửi trong GMF", cancelled: "Đã hủy lượt thử" };
async function post(action: string, id?: string): Promise<RunView> {
  const res = await fetch("/api/purchasing/shopee-call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(id ? { id } : {}) }) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Không thực hiện được thao tác.");
  return body.run;
}
interface AutomationView { enabled: boolean; enabled_from_date: string; last_tick_at: string | null; last_success_at: string | null; last_error: string | null }
export function ShopeeCallPanel({ initialRuns, initialAutomation }: { initialRuns: RunView[]; initialAutomation: AutomationView }) {
  const [runs, setRuns] = useState<RunView[]>(initialRuns), [current, setCurrent] = useState<RunView | null>(initialRuns[0] ?? null);
  const [running, setRunning] = useState(false), [error, setError] = useState("");
  const [automation, setAutomation] = useState(initialAutomation);
  const [stockPreview, setStockPreview] = useState<{ id: string; note: string } | null>(null);
  const reload = async () => {
    const response = await fetch("/api/purchasing/shopee-call", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "Không đọc được lịch sử.");
    setRuns(body.runs); setCurrent(body.runs[0] ?? null); setAutomation(body.automation);
  };
  async function drive(start?: RunView, sendWhenReady = true) {
    setRunning(true); setError("");
    try {
      let run = start ?? await post("create"); setCurrent(run);
      while (["scanning", "verifying"].includes(run.status)) {
        run = await post("step", run.id); setCurrent(run);
        if (run.stopped) throw new Error(`Đã tạm dừng: ${run.error}. Tiến độ đã lưu; bạn có thể thử tiếp.`);
        await new Promise((r) => setTimeout(r, run.busy ? 2500 : 150));
      }
      if (sendWhenReady && ["ready", "sending"].includes(run.status)) await send(run);
      else await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Không chạy được lượt thử."); }
    finally { setRunning(false); }
  }
  async function send(initial = current) {
    if (!initial) return;
    setRunning(true); setError("");
    try {
      let run = initial;
      while (["ready", "sending"].includes(run.status)) {
        run = await post("send", run.id); setCurrent(run);
        if (run.stopped) throw new Error("Gửi chưa hoàn tất. Xem trạng thái từng tin trước khi thử tiếp.");
        await new Promise((r) => setTimeout(r, run.busy ? 2500 : 300));
      }
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Không gửi được."); }
    finally { setRunning(false); }
  }
  async function checkStock() {
    if (!current) return;
    setRunning(true); setError("");
    try {
      const response = await fetch("/api/purchasing/shopee-call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check_stock", id: current.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Không đối chiếu được kho.");
      setStockPreview({ id: current.id, note: result.warehouse.note });
    } catch (e) { setError(e instanceof Error ? e.message : "Không đối chiếu được kho."); }
    finally { setRunning(false); }
  }
  return <div className="space-y-5">
    <Card><CardHeader><CardTitle>Lịch tự động · Giờ Việt Nam</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
      <p>{automation.enabled ? `Đã bật từ ${automation.enabled_from_date.split("-").reverse().join("/")}. Chạy trên server, không cần mở trang.` : "Lịch chưa bật."}</p>
      <p>06:20: toàn bộ Bali + Cừu đầu ngày. 11:30: Bali + Cừu chưa gọi. 14:00 và 14:45: chỉ Bali chưa gọi.</p>
      <p>Sổ chống trùng bắt đầu ngày mới lúc 06:20. Đơn vẫn còn Chưa xử lý / Đã xử lý sẽ được tổng hợp lại vào sáng hôm sau. Bản nháp chưa gửi của ngày trước được giữ lịch sử và hết hiệu lực khi chạy ngày mới.</p>
      <p>Lịch là giờ bắt đầu quét; gửi GMF sau khi đã quét và kiểm tra xong. Nếu không có hàng mới thì không gửi tin trống.</p>
      {automation.last_tick_at && <p>Kiểm tra gần nhất: {new Date(automation.last_tick_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>}
      {automation.last_error && <p className="text-destructive">Lịch cần kiểm tra: {automation.last_error}</p>}
    </CardContent></Card>
    <Card><CardHeader><CardTitle>Chạy thử gọi hàng từ 5 shop Shopee</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
      <p>Chỉ lấy SKU <code>tham_bali_to</code> và <code>tham_cuu_to</code>, trạng thái Chưa xử lý / Đã xử lý. Chỉ gọi số lượng chưa có trong các bản đã gửi GMF cùng ngày gọi hàng; bỏ Cừu 40×40 và 40×60 như mẫu cũ.</p>
      <p>Chống trùng tính từ các bản gửi thành công qua tính năng này. Hệ thống chưa biết những đơn đã gọi thủ công trước đây; có thể chọn xem trước để đối chiếu lần đầu.</p>
      <p>Đọc trực tiếp Shopee, chia lượt quét 90 ngày gần nhất. Không giới hạn riêng hôm nay. Không lưu thông tin khách hàng, không dùng GPT.</p>
      <p>Đối chiếu kho Bali/Cừu theo đúng nhóm, mẫu và kích thước. Mẫu có sẵn chỉ nằm ở phần kho cuối tin, không lặp trong danh sách cần gọi. Chưa xác nhận đủ số lượng hoặc giữ hàng; không sửa file kho.</p>
      <p>Bấm chạy thử để quét, tạo text và gửi vào GMF. Có thể chọn chỉ xem trước. Nếu đóng trang khi đang quét, mở lại và bấm tiếp tục.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={running || !!current && ["scanning", "verifying", "ready", "sending", "uncertain"].includes(current.status)} onClick={() => void drive()}>Chạy thử và gửi GMF</Button>
        <Button variant="outline" disabled={running || !!current && ["scanning", "verifying", "ready", "sending", "uncertain"].includes(current.status)} onClick={() => void drive(undefined, false)}>Chỉ quét và xem trước</Button>
        {current && ["scanning", "verifying"].includes(current.status) && <Button disabled={running} onClick={() => void drive(current)}>Tiếp tục quét</Button>}
        {current && ["ready", "sending"].includes(current.status) && <Button disabled={running} onClick={() => void send()}>{current.status === "ready" ? "Gửi bản này vào GMF" : "Tiếp tục gửi các tin còn lại"}</Button>}
        <Button variant="outline" disabled={running} onClick={() => void reload().catch((e) => setError(e.message))}>Tải lại trạng thái</Button>
        {current && ["ready", "sent"].includes(current.status) && <Button variant="outline" disabled={running} onClick={() => void checkStock()}>Đối chiếu kho bản đang xem</Button>}
        {current && ["scanning", "verifying", "ready"].includes(current.status) && <Button variant="outline" disabled={running} onClick={() => { setRunning(true); void post("cancel", current.id).then(() => reload()).catch((e) => setError(e.message)).finally(() => setRunning(false)); }}>Hủy lượt chưa gửi</Button>}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </CardContent></Card>
    {current && <Card><CardHeader><CardTitle>{names[current.status] ?? current.status}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
      <p>Quét: {current.scannedTasks}/{current.totalTasks} · Kiểm tra lại: {current.verifyAt}/{current.verifyTotal} · API Shopee: {current.apiCalls}</p>
      {current.callDate && <p>Ngày gọi: {current.callDate} · {current.source === "scheduled" ? `Lượt tự động ${current.scheduleSlot}` : "Lượt thủ công"}</p>}
      {current.report && <pre className="whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-4 font-sans">{current.report}</pre>}
      {stockPreview?.id === current.id && <div><p className="mb-2 font-medium">Kết quả kho mới nhất · Chỉ xem, không gửi thêm GMF</p><pre className="whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-4 font-sans">{stockPreview.note}</pre></div>}
      {current.messages.length > 0 && <p>Tin nhắn: {current.messages.map((m) => `${m.part + 1}: ${m.status}`).join(" · ")}</p>}
      {current.status === "uncertain" && <p className="text-destructive">Có tin chưa rõ Zalo đã nhận hay chưa. Hệ thống đã dừng, không tự gửi lại và không cho tạo bản mới để tránh gọi trùng. Cần đối chiếu GMF trước khi xử lý tiếp.</p>}
      {current.error && <p className="text-destructive">Mã kiểm tra: {current.error}</p>}
      {!!current.issues?.length && <div className="space-y-2"><p className="font-medium">Mẫu chưa nhận diện được, đã tách khỏi danh sách tự động và ghi vào mục “CẦN GỌI TAY” trong tin gửi:</p>{current.issues.map((issue, i) => <p key={i} className="rounded border p-2">Đơn {issue.orderSn} · {issue.sku || "thiếu SKU"} · {issue.variation || "thiếu phân loại"}: {issue.reason}</p>)}</div>}
    </CardContent></Card>}
    <Card><CardHeader><CardTitle>Các lượt gần đây</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">{runs.length ? runs.map((r) => <button key={r.id} className="block text-left underline" disabled={running} onClick={() => setCurrent(r)}>{new Date(r.createdAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} · {names[r.status] ?? r.status} · {r.id.slice(0, 8)}</button>) : <p>Chưa có lượt thử.</p>}</CardContent></Card>
  </div>;
}
