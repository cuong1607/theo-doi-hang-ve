// ============================================================
// FEES-1: READ-ONLY reader of paid orders and their fees. GET only, three
// paths, checked before every call.
//   get_escrow_list          documented (v2.payment, "Danh sách đơn đã giải ngân")
//   get_escrow_detail_batch  documented as GET, 1–50 orders (20 advised); not yet
//                            seen in production → the job falls back to:
//   get_escrow_detail        ran in production until the 12/2026 clean-up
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
  if (method !== "GET" || !PATHS.has(path)) throw new Error(`Đọc phí Shopee là CHỈ ĐỌC: từ chối ${method} ${path}`);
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

  private async get(ctx: FeeContext, path: string, query: Record<string, string | number>): Promise<unknown> {
    assertFeeReadRequest("GET", path);
    const accessToken = await this.connections.getValidAccessToken(ctx.shopId);
    try {
      const { data } = await this.track(`v2.payment.${path.split("/").pop()}`, () => this.client.request({ path, method: "GET", shop: { externalShopId: ctx.externalShopId, accessToken }, query, logShopId: ctx.shopId }));
      return (data as { response?: unknown }).response;
    } catch (err) {
      // a refused batch read says nothing about the connection
      if (err instanceof ShopeeApiError && !isRefusedRequest(err)) await this.connections.recordApiFailure(ctx.shopId, err);
      throw err;
    }
  }

  async listReleased(ctx: FeeContext, input: { from: number; to: number; page: number }) {
    return parseReleasedOrders(await this.get(ctx, FEE_READ_ENDPOINTS.list, { release_time_from: input.from, release_time_to: input.to, page_size: FEE_LIST_PAGE_SIZE, page_no: input.page }));
  }

  async payouts(ctx: FeeContext, orderSns: readonly string[]) {
    return minimalPayouts(await this.get(ctx, FEE_READ_ENDPOINTS.batch, { order_sn_list: orderSns.join(",") }));
  }

  async payout(ctx: FeeContext, orderSn: string) {
    return minimalPayout(await this.get(ctx, FEE_READ_ENDPOINTS.detail, { order_sn: orderSn }));
  }
}
