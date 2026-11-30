import { routedUrl } from "../../../../../packages/shared/src/contracts/urls.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ensure } from "../../../../../packages/shared/src/core/errors.js";

const eventBase = {
  eventId: z.string().min(1).max(150), orderId: z.uuid(),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), currency: z.string().regex(/^[A-Z]{3}$/),
};
const events = z.discriminatedUnion("type", [
  z.strictObject({ ...eventBase, type: z.literal("paid"), reference: z.string().min(1).max(256), mandate: z.string().min(1).max(256).optional() }),
  z.strictObject({ ...eventBase, type: z.literal("payment_failed") }),
  z.strictObject({ ...eventBase, type: z.enum(["refunded", "refund_failed"]), refundId: z.uuid(), reference: z.string().min(1).max(256) }),
]);
export type PaymentEvent = z.infer<typeof events>;
export type Charge = { orderId: string; amount: number; currency: string };
export type Refund = Charge & { refundId: string; reference: string };
export interface PaymentProvider {
  readonly manualRenewal?: boolean;
  readonly salesEnabled?: boolean;
  checkout(request: Charge & { cycle: "month" | "year"; mobile?: boolean }): Promise<{ checkoutUrl: string }>;
  renew(request: Charge & { mandate: string }): Promise<void>;
  refund(request: Refund): Promise<PaymentEvent | void>;
  queryCharge?(request: Charge): Promise<PaymentEvent | undefined>;
  queryRefund?(request: Refund): Promise<PaymentEvent | undefined>;
  verify(body: Uint8Array, signature: string | undefined): PaymentEvent;
}

export class RelayPaymentProvider implements PaymentProvider {
  private endpoint: URL;
  constructor(endpoint: string, private readonly credential: string, private readonly callbackSecret: string, private readonly checkoutOrigin: string) {
    this.endpoint = new URL(endpoint);
    ensure(this.endpoint.protocol === "https:" && !this.endpoint.username && !this.endpoint.password && !this.endpoint.hash &&
      new URL(checkoutOrigin).origin === checkoutOrigin && checkoutOrigin.startsWith("https://"),
      "invalid_config", "Payment relay and checkout require trusted HTTPS endpoints");
    ensure(callbackSecret.length >= 32, "invalid_config", "Payment callback signing secret is too short");
  }

  private async send(operation: "checkout" | "renew" | "refund", value: Charge, id: string) {
    const response = await fetch(this.endpoint, {
      redirect: "error", method: "POST", signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${this.credential}`, "Content-Type": "application/json", "Idempotency-Key": id },
      body: JSON.stringify({ operation, ...value }),
    });
    ensure(response.ok, "payment_unavailable", "支付服务暂不可用，可重试同一订单。", 503);
    return response;
  }

  async checkout(request: Charge & { cycle: "month" | "year" }) {
    const response = await this.send("checkout", request, request.orderId);
    const data = z.object({ checkoutUrl: z.url() }).parse(await response.json());
    ensure(new URL(data.checkoutUrl).origin === this.checkoutOrigin, "untrusted_checkout", "无法验证付款页面。", 503);
    return data;
  }

  async renew(request: Charge & { mandate: string }) { await (await this.send("renew", request, request.orderId)).body?.cancel(); }
  async refund(request: Refund) { await (await this.send("refund", request, request.refundId)).body?.cancel(); }

  verify(body: Uint8Array, signature: string | undefined) {
    return verifyPaymentEvent(body, signature, this.callbackSecret);
  }
}

export function verifyPaymentEvent(body: Uint8Array, signature: string | undefined, secret: string) {
  ensure(signature && /^[a-f0-9]{64}$/.test(signature), "invalid_payment_signature", "支付通知签名无效。", 401);
  const expected = createHmac("sha256", secret).update(body).digest();
  ensure(timingSafeEqual(expected, Buffer.from(signature, "hex")), "invalid_payment_signature", "支付通知签名无效。", 401);
  let json: unknown;
  try { json = JSON.parse(Buffer.from(body).toString("utf8")); }
  catch { ensure(false, "invalid_payment_event", "支付通知内容无效。"); }
  const result = events.safeParse(json);
  ensure(result.success, "invalid_payment_event", "支付通知内容无效。");
  return result.data;
}

export class SandboxPaymentProvider implements PaymentProvider {
  complete?: (event: PaymentEvent) => Promise<{ received: boolean }>;
  constructor(private readonly origin: URL) {
    ensure(origin.protocol === "https:" && origin.hostname.endsWith(".dev.test"),
      "invalid_config", "Sandbox payments are available only on the local dev.test workspace");
  }
  async checkout(request: Charge) {
    return { checkoutUrl: routedUrl(this.origin.href, `sandbox-payment/${request.orderId}`).href };
  }
  async renew(request: Charge & { mandate: string }) {
    // Settlement is asynchronous and the stable event survives retry of the same operation.
    const { mandate, ...charge } = request;
    setImmediate(() => void this.complete?.({
      ...charge, type: "paid", eventId: `sandbox-renew-${charge.orderId}`,
      reference: `sandbox-${charge.orderId}`, mandate,
    }).catch(() => {}));
  }
  async refund(request: Refund) {
    setImmediate(() => void this.complete?.({
      ...request, type: "refunded", eventId: `sandbox-refund-${request.refundId}`,
    }).catch(() => {}));
  }
  verify(): never {
    ensure(false, "sandbox_payment_only", "本地支付仅在测试收银台确认。", 403);
  }
}
