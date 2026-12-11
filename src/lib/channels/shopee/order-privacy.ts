// Order responses must cross this allowlist before reaching any caller,
// snapshot, error message or AI context. Unknown fields fail closed.
const ORDER_FIELDS = ["order_sn", "order_status", "create_time", "update_time", "currency"] as const;
const ITEM_FIELDS = ["line_item_id", "order_item_id", "item_id", "model_id", "item_name", "model_name", "item_sku", "model_sku", "model_quantity_purchased", "cancelled_qty", "returned_qty", "model_original_price", "model_discounted_price", "promotion_type", "is_free_gift"] as const;

function object(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
}
function pick(v: unknown, keys: readonly string[]): Record<string, unknown> {
  const source = object(v);
  return Object.fromEntries(keys.filter((k) => typeof source[k] === "string" || typeof source[k] === "number" || typeof source[k] === "boolean" || source[k] === null).map((k) => [k, source[k]]));
}

export function isOrderReadPath(path: string): boolean {
  return path === "/api/v2/order/get_order_list" || path === "/api/v2/order/get_order_detail";
}

export function minimalOrderResponse(value: unknown): Record<string, unknown> {
  const envelope = object(value);
  const response = object(envelope.response);
  return {
    // Do not propagate provider messages: they may echo customer input.
    error: typeof envelope.error === "string" && envelope.error ? "order_read_failed" : "",
    message: "",
    ...pick(envelope, ["request_id"]),
    response: {
      ...pick(response, ["more", "next_cursor"]),
      order_list: Array.isArray(response.order_list) ? response.order_list.map((order) => {
        const source = object(order);
        return { ...pick(source, ORDER_FIELDS), ...(Array.isArray(source.item_list) ? { item_list: source.item_list.map((item) => pick(item, ITEM_FIELDS)) } : {}) };
      }) : [],
    },
  };
}
