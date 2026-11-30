import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AlipayPaymentProvider } from "../../apps/hosted/src/hosted/billing/alipay.js";

const keys = () => generateKeyPairSync("rsa", {
  modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
});

const app = keys();
const alipay = keys();
const order = { orderId: "86c60ebb-0ac5-4e18-bc5a-d01b74a6379b", currency: "CNY", amount: 1000 };
const appId = "2026000000000001";
const sellerId = "2088000000000001";
const trade = "202611291100000001";

const provider = (salesEnabled = true) => new AlipayPaymentProvider({ appId, sellerId, appPrivateKey: app.privateKey,
  appPublicKey: app.publicKey, alipayPublicKey: alipay.publicKey, salesEnabled, origin: new URL("https://ruyi-design.com/membership") });

function notification(overrides: Record<string, string> = {}, key = alipay.privateKey) {
  const params: Record<string, string> = { app_id: appId, seller_id: sellerId, out_trade_no: order.orderId,
    trade_no: trade, trade_status: "TRADE_SUCCESS", total_amount: "10.00", ...overrides };
  const payload = Object.keys(params).sort().map(name => `${name}=${params[name]}`).join("&");
  const signature = sign("RSA-SHA256", Buffer.from(payload), key).toString("base64");
  return new URLSearchParams({ ...params, sign_type: "RSA2", sign: signature }).toString();
}

describe("Alipay website payments", () => {
  it("uses the configured order amount and the matching checkout product", async () => {
    const gateway = provider();
    for (const mobile of [false, true]) {
      const { checkoutUrl } = await gateway.checkout({ ...order, cycle: "month", mobile });
      const url = new URL(checkoutUrl);
      expect(url.origin).toBe("https://openapi.alipay.com");
      expect(url.searchParams.get("method")).toBe(mobile ? "alipay.trade.wap.pay" : "alipay.trade.page.pay");
      expect(url.searchParams.get("notify_url")).toBe("https://ruyi-design.com/membership/api/billing/alipay/notify");
      expect(JSON.parse(url.searchParams.get("biz_content")!)).toMatchObject({ out_trade_no: order.orderId, total_amount: "10.00" });
    }
    await expect(provider(false).checkout({ ...order, cycle: "month" })).rejects.toMatchObject({ code: "sales_unavailable" });
  });

  it("rejects forged, duplicated or mismatched notification fields before settling", async () => {
    const gateway = provider();
    const event = { ...order, type: "paid" as const, reference: trade, eventId: `alipay-paid-${trade}` };
    const query = vi.spyOn(gateway, "queryCharge").mockResolvedValue(event);
    const lookup = vi.fn(async () => order);
    const good = notification();
    for (const bad of [notification({}, app.privateKey), notification({ seller_id: "2088000000000002" }), `${good}&total_amount=10.00`]) {
      await expect(gateway.notification(Buffer.from(bad), lookup)).rejects.toMatchObject({ code: "invalid_payment_signature" });
    }
    await expect(gateway.notification(Buffer.from(notification({ total_amount: "20.00" })), lookup)).rejects.toMatchObject({ code: "payment_mismatch" });
    expect(query).not.toHaveBeenCalled();
    await expect(gateway.notification(Buffer.from(good), lookup)).resolves.toEqual(event);
    await expect(gateway.notification(Buffer.from(good), lookup)).resolves.toEqual(event);
    query.mockResolvedValue(undefined);
    await expect(gateway.notification(Buffer.from(good), lookup)).rejects.toMatchObject({ code: "payment_unconfirmed" });
  });

  it("requires a matching successful refund result before returning a settlement event", async () => {
    const gateway = provider();
    const request = { ...order, reference: trade, refundId: "1bc9dfeb-ee4e-47ad-bd61-bd0d93aa6c24" };
    const fields = { code: "10000", out_trade_no: request.orderId, out_request_no: request.refundId,
      refund_amount: "10.00", trade_no: trade };
    const execute = vi.spyOn(gateway as unknown as { execute(method: string, input: Record<string, string>): Promise<object> }, "execute");
    execute.mockResolvedValue(fields);
    await expect(gateway.queryRefund(request)).resolves.toBeUndefined();
    execute.mockResolvedValue({ ...fields, refund_status: "REFUND_SUCCESS", refund_amount: "20.00" });
    await expect(gateway.queryRefund(request)).rejects.toMatchObject({ code: "refund_mismatch" });
    execute.mockResolvedValue({ ...fields, refund_status: "REFUND_SUCCESS" });
    await expect(gateway.queryRefund(request)).resolves.toMatchObject({ type: "refunded", eventId: `alipay-refunded-${request.refundId}` });
    expect(execute).toHaveBeenCalledWith("alipay.trade.fastpay.refund.query", expect.objectContaining({ out_request_no: request.refundId }));
  });
});
