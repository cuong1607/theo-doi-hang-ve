// ============================================================
// FEES-1: READ-ONLY reader of paid orders and their fees. Three paths, each
// with its one method, checked before every call.
//   get_escrow_list          documented (v2.payment, "Danh sách đơn đã giải ngân")
//   get_escrow_detail_batch  1–50 orders (20 advised). A read, but Shopee wants the
//                            order list in a POST body; as GET it did not work
//                            (12/2026). When it is refused the job falls back to:
//   get_escrow_detail        one order per call
// Buyer data is dropped here, before anything reaches the job.
// ============================================================
import type { ShopeeClient } from "../client.ts";
import { ShopeeApiError } from "../errors.ts";
import type { ShopeeTokenSource } from "../token.ts";
import { minimalPayout, minimalPayouts, parseReleasedOrders, type MinimalPayout, type ReleasedOrder } from "./fee-lines.ts";

export const FEE_READ_ENDPOINTS = {
  list: "/api/v2/payment/get_escrow_list",
  batch: "/api/v2/payment/get_escrow_detail_batch",
  detail: "/api/v2/payment/get_escrow_detail",
} as const;
const PATHS = new Set<string>(Object.values(FEE_READ_ENDPOINTS));

export function assertFeeReadRequest(method: string, path: string): void {
  if (!PATHS.has(path) || method !== (path === FEE_READ_ENDPOINTS.batch ? "POST" : "GET")) throw new Error(`Đọc phí Shopee là CHỈ ĐỌC: từ chối ${method} ${path}`);
}

export const FEE_LIST_PAGE_SIZE = 100;
export const FEE_BATCH_SIZE = 20;

export interface FeeContext {
  shopId: string;
  externalShopId: string;
}

export interface FeeReader {
  listReleased(ctx: FeeContext, input: { from: number; to: number; page: number }): Promise<{ orders: ReleasedOrder[]; more: boolean }>;
  payouts(ctx: FeeContext, orderSns: readonly string[]): Promise<MinimalPayout[]>;
  payout(ctx: FeeContext, orderSn: string): Promise<MinimalPayout | null>;
}

/** Shopee refused the call itself (not the login, the speed or the network): another way may work. */
export function isRefusedRequest(err: unknown): boolean {
  return err instanceof ShopeeApiError && ["invalid_request", "invalid_response", "unknown"].includes(err.category);
}

export class RealFeeReader implements FeeReader {
  private readonly client: ShopeeClient;
  private readonly connections: ShopeeTokenSource;
  private readonly track: <T>(apiName: string, fn: () => Promise<T>) => Promise<T>;

  constructor(deps: { client: ShopeeClient; connections: ShopeeTokenSource; meter?: { track<T>(apiName: string, fn: () => Promise<T>): Promise<T> } }) {
    this.client = deps.client;
    this.connections = deps.connections;
    const { meter } = deps;
    this.track = meter ? (n, fn) => meter.track(n, fn) : (_n, fn) => fn();
  }

  private async read(ctx: FeeContext, path: string, input: { query: Record<string, string | number> } | { body: { order_sn_list: string[] } }): Promise<unknown> {
    const method = "body" in input ? "POST" : "GET";
    assertFeeReadRequest(method, path);
    const accessToken = await this.connections.getValidAccessToken(ctx.shopId);
    try {
      const { data } = await this.track(`v2.payment.${path.split("/").pop()}`, () => this.client.request({ path, method, shop: { externalShopId: ctx.externalShopId, accessToken }, ...input, logShopId: ctx.shopId }));
      return (data as { response?: unknown }).response;
    } catch (err) {
      // a failed batch read says nothing about the connection: the job tries one order next
      if (err instanceof ShopeeApiError && path !== FEE_READ_ENDPOINTS.batch && !isRefusedRequest(err)) await this.connections.recordApiFailure(ctx.shopId, err);
      throw err;
    }
  }

  async listReleased(ctx: FeeContext, input: { from: number; to: number; page: number }) {
    return parseReleasedOrders(await this.read(ctx, FEE_READ_ENDPOINTS.list, { query: { release_time_from: input.from, release_time_to: input.to, page_size: FEE_LIST_PAGE_SIZE, page_no: input.page } }));
  }

  async payouts(ctx: FeeContext, orderSns: readonly string[]) {
    return minimalPayouts(await this.read(ctx, FEE_READ_ENDPOINTS.batch, { body: { order_sn_list: [...orderSns] } }));
  }

  async payout(ctx: FeeContext, orderSn: string) {
    return minimalPayout(await this.read(ctx, FEE_READ_ENDPOINTS.detail, { query: { order_sn: orderSn } }));
  }
}
