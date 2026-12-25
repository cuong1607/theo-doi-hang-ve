"use client";

// Other costs (wages, rent, packing…): one percentage of revenue, or a list of
// costs with one form. The list is kept while the percentage is in use. Every change is checked again on the server.
import { useId, useState, useTransition } from "react";
import { Plus } from "lucide-react";

import type { OperatingCost } from "@/lib/channels/shopee/margins/business";
import { formatCurrency } from "@/lib/ui/format";
import { Callout } from "@/components/patterns/callout";
import { LoadingButton } from "@/components/patterns/loading-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { removeOtherCost, saveOtherCost, saveOtherCostShare, type SaveMarginsResult } from "./actions";

type Shop = { id: string; name: string };
type Draft = Omit<OperatingCost, "id"> & { id: string | null };

const PRESETS: Array<Pick<Draft, "name" | "kind">> = [
  { name: "Lương", kind: "monthly" },
  { name: "Mặt bằng", kind: "monthly" },
  { name: "Đóng gói", kind: "per_order" },
];
const KINDS = [
  { value: "monthly", label: "Mỗi tháng" },
  { value: "per_order", label: "Mỗi đơn" },
];
const LOST: SaveMarginsResult = { ok: false, message: "Mất kết nối. Hãy thử lại." };
const monthLabel = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;

export function OtherCosts({ items, shops, currentMonth, revenuePct }: { items: OperatingCost[]; shops: Shop[]; currentMonth: string; revenuePct: number | null }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (action: () => Promise<SaveMarginsResult>, done: () => void) =>
    start(async () => {
      const r = await action().catch(() => LOST);
      setError(r.ok ? null : r.message);
      if (r.ok) done();
    });
  const open = (d: Pick<Draft, "name" | "kind"> & Partial<Draft>) => {
    setError(null);
    setRemoving(null);
    setDraft({ id: null, amount: 0, shopId: null, fromMonth: currentMonth, toMonth: null, ...d });
  };
  const missing = PRESETS.filter((p) => !items.some((i) => i.name.trim().toLowerCase() === p.name.toLowerCase()));

  return (
    <div className="space-y-4" data-slot="other-costs">
      <RevenueShare key={revenuePct ?? "none"} saved={revenuePct} hasItems={items.length > 0} />
      <h3 className="text-sm font-semibold">Các khoản chi{revenuePct !== null && items.length ? " (đang giữ, chưa cộng vào)" : ""}</h3>
      {draft ? (
        <CostForm key={draft.id ?? draft.name} draft={draft} shops={shops} pending={pending} onChange={setDraft} onCancel={() => setDraft(null)} onSave={() => run(() => saveOtherCost(draft), () => setDraft(null))} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {missing.map((p) => (
            <Button key={p.name} type="button" variant="outline" size="sm" onClick={() => open(p)}>
              <Plus aria-hidden="true" /> {p.name}
            </Button>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => open({ name: "", kind: "monthly" })}>
            <Plus aria-hidden="true" /> Khoản khác
          </Button>
        </div>
      )}
      {error ? <Callout tone="danger">{error}</Callout> : null}

      {items.length ? (
        <Table className={revenuePct !== null ? "text-muted-foreground" : undefined}>
          <TableHeader>
            <TableRow>
              <TableHead>Khoản chi</TableHead>
              <TableHead className="text-right">Số tiền</TableHead>
              <TableHead>Cách tính</TableHead>
              <TableHead>Áp dụng cho</TableHead>
              <TableHead>Thời gian</TableHead>
              <TableHead className="text-right">Thao tác</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((c) => (
              <TableRow key={c.id} data-cost={c.name}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCurrency(c.amount)}</TableCell>
                <TableCell>{KINDS.find((k) => k.value === c.kind)?.label}</TableCell>
                <TableCell>{c.shopId ? (shops.find((s) => s.id === c.shopId)?.name ?? "Shop đã ngừng") : "Tất cả shop"}</TableCell>
                <TableCell className="tabular-nums">{c.toMonth === c.fromMonth ? `Tháng ${monthLabel(c.fromMonth)}` : `Từ ${monthLabel(c.fromMonth)}${c.toMonth ? ` đến ${monthLabel(c.toMonth)}` : ""}`}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    {removing === c.id ? (
                      <>
                        <LoadingButton type="button" size="sm" variant="destructive" loading={pending} onClick={() => run(() => removeOtherCost({ id: c.id }), () => setRemoving(null))}>
                          Xóa hẳn
                        </LoadingButton>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setRemoving(null)}>
                          Giữ lại
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" size="sm" variant="ghost" aria-label={`Sửa ${c.name}`} disabled={pending} onClick={() => open(c)}>
                          Sửa
                        </Button>
                        <Button type="button" size="sm" variant="ghost" aria-label={`Xóa ${c.name}`} disabled={pending} onClick={() => setRemoving(c.id)}>
                          Xóa
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="text-sm text-muted-foreground">Chưa có khoản nào.</p>
      )}
      <p className="text-xs text-muted-foreground">
        Khoản mỗi tháng được chia đều cho từng ngày. Khoản chung cho tất cả shop được chia theo giá trị bán của từng shop, kể cả shop chưa có phí. Khi số tiền thay đổi, hãy đặt tháng kết thúc cho khoản cũ rồi thêm khoản mới, để các tháng trước giữ nguyên.
      </p>
    </div>
  );
}

const shown = (pct: number | null) => (pct === null ? "" : String(pct).replace(".", ","));

/** "6", "6,6" or "6.6" → a number; "" → null (use the list); anything else → undefined. */
function readPct(text: string): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const n = /^\d{1,3}(\.\d{1,2})?$/.test(t) ? Number(t) : 0;
  return n > 0 && n <= 100 ? n : undefined;
}

function RevenueShare({ saved, hasItems }: { saved: number | null; hasItems: boolean }) {
  const id = useId();
  const [text, setText] = useState(shown(saved));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const value = readPct(text);
  const save = (pct: number | null) =>
    start(async () => {
      const r = await saveOtherCostShare({ pct }).catch(() => LOST);
      setError(r.ok ? null : r.message);
    });
  return (
    <form
      aria-label="Chi phí khác theo % doanh thu"
      data-slot="other-cost-pct"
      className="space-y-2 rounded-md border border-ads-border bg-ads-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (value === undefined) setError("Hãy điền số lớn hơn 0 và không quá 100, ví dụ 6 hoặc 6,6. Để trống nếu muốn dùng tổng các khoản chi.");
        else if (!pending) save(value);
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium">
        Chi phí khác theo % doanh thu
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-32">
          <Input id={id} inputMode="decimal" autoComplete="off" placeholder="Để trống" value={text} aria-describedby={`${id}-state`} onChange={(e) => setText(e.target.value)} className="bg-card pr-8 text-right tabular-nums" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            %
          </span>
        </div>
        <LoadingButton type="submit" size="sm" disabled={value === saved} loading={pending}>
          Lưu
        </LoadingButton>
        {saved !== null ? (
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => save(null)}>
            Bỏ %, dùng các khoản chi
          </Button>
        ) : null}
      </div>
      <p id={`${id}-state`} data-slot="other-cost-mode" className="text-sm">
        {saved !== null ? (
          <>
            Đang tính: <strong>Chi phí khác = {shown(saved)}% doanh thu</strong>, áp dụng cho mọi shop và mọi khoảng ngày.
          </>
        ) : hasItems ? (
          <>
            Đang tính: <strong>Chi phí khác = tổng các khoản chi bên dưới</strong>. Điền % nếu muốn tính theo doanh thu.
          </>
        ) : (
          "Chưa điền % và chưa có khoản chi nào, nên lợi nhuận chưa trừ chi phí khác."
        )}
      </p>
      {error ? <p role="alert" className="text-sm text-danger-text">{error}</p> : null}
    </form>
  );
}

function CostForm({ draft, shops, pending, onChange, onSave, onCancel }: { draft: Draft; shops: Shop[]; pending: boolean; onChange: (d: Draft) => void; onSave: () => void; onCancel: () => void }) {
  const set = (over: Partial<Draft>) => onChange({ ...draft, ...over });
  const shopItems = [{ value: "all", label: "Tất cả shop" }, ...shops.map((s) => ({ value: s.id, label: s.name }))];
  const ready = draft.name.trim() !== "" && draft.amount > 0 && draft.fromMonth !== "";
  const field = "min-w-0 space-y-1 text-sm";
  return (
    <form
      aria-label="Khoản chi"
      className="space-y-3 rounded-md border border-ads-border bg-ads-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !pending) onSave();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={field}>
          <span className="block font-medium">Tên khoản chi</span>
          <Input value={draft.name} maxLength={80} autoComplete="off" autoFocus={!draft.name} onChange={(e) => set({ name: e.target.value })} className="bg-card" />
        </label>
        <label className={field}>
          <span className="block font-medium">Số tiền (₫)</span>
          <Input inputMode="numeric" autoComplete="off" autoFocus={!!draft.name} value={draft.amount > 0 ? draft.amount.toLocaleString("vi-VN") : ""} onChange={(e) => set({ amount: Number(e.target.value.replace(/\D/g, "").slice(0, 11)) })} className="bg-card text-right tabular-nums" />
        </label>
        <div className={field}>
          <span className="block font-medium">Cách tính</span>
          <Choice label="Cách tính" items={KINDS} value={draft.kind} onChange={(v) => set({ kind: v as Draft["kind"] })} />
        </div>
        <div className={field}>
          <span className="block font-medium">Áp dụng cho</span>
          <Choice label="Áp dụng cho" items={shopItems} value={draft.shopId ?? "all"} onChange={(v) => set({ shopId: v === "all" ? null : v })} />
        </div>
        <label className={field}>
          <span className="block font-medium">Từ tháng</span>
          <Input type="month" required value={draft.fromMonth} onChange={(e) => set({ fromMonth: e.target.value })} className="bg-card" />
        </label>
        <label className={field}>
          <span className="block font-medium">Đến tháng (để trống nếu chưa kết thúc)</span>
          <Input type="month" min={draft.fromMonth} value={draft.toMonth ?? ""} onChange={(e) => set({ toMonth: e.target.value || null })} className="bg-card" />
        </label>
      </div>
      <div className="flex gap-2">
        <LoadingButton type="submit" size="sm" disabled={!ready} loading={pending}>
          Lưu
        </LoadingButton>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </form>
  );
}

function Choice({ label, items, value, onChange }: { label: string; items: Array<{ value: string; label: string }>; value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(String(v))} items={items}>
      <SelectTrigger className="w-full bg-card" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
