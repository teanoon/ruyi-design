import { createPrivateKey, createPublicKey } from "node:crypto";
import { AlipaySdk } from "alipay-sdk";
import { z } from "zod";
import { ensure } from "../../../../../packages/shared/src/core/errors.js";
import { routedUrl } from "../../../../../packages/shared/src/contracts/urls.js";
import type { Charge, PaymentEvent, PaymentProvider, Refund } from "./payment.js";

const gateway = "https://openapi.alipay.com/gateway.do";
const id = z.uuid();
const referenceId = z.string().regex(/^\d{1,64}$/);
const pem = (value: string, label: string) => value.includes("-----BEGIN") ? value.replaceAll("\\n", "\n")
  : `-----BEGIN ${label}-----\n${value.trim()}\n-----END ${label}-----`;

function minorUnits(value: unknown) {
  ensure(typeof value === "string" && /^\d+(?:\.\d{1,2})?$/.test(value), "payment_mismatch", "支付宝金额无效。", 409);
  const [yuan, jiaoFen = ""] = value.split(".");
  const amount = Number(yuan) * 100 + Number(jiaoFen.padEnd(2, "0"));
  ensure(Number.isSafeInteger(amount) && amount > 0, "payment_mismatch", "支付宝金额超出范围。", 409);
  return amount;
}

const amountText = (amount: number) => `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, "0")}`;
const paidStatus = (status: unknown) => status === "TRADE_SUCCESS" || status === "TRADE_FINISHED";
const gatewayTimestamp = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ");

export class AlipayPaymentProvider implements PaymentProvider {
  readonly manualRenewal = true;
  readonly salesEnabled: boolean;
  private readonly sdk: AlipaySdk;
  private readonly notifyUrl: string;
  private readonly returnUrl: string;

  constructor(private readonly config: { appId: string; sellerId: string; appPrivateKey: string; appPublicKey: string;
    alipayPublicKey: string; origin: URL; salesEnabled: boolean }) {
    const key = createPrivateKey(pem(config.appPrivateKey, "PRIVATE KEY"));
    const appPublicKey = createPublicKey(pem(config.appPublicKey, "PUBLIC KEY"));
    const alipayPublicKey = createPublicKey(pem(config.alipayPublicKey, "PUBLIC KEY"));
    ensure(key.asymmetricKeyType === "rsa" && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048 &&
      createPublicKey(key).equals(appPublicKey) && alipayPublicKey.asymmetricKeyType === "rsa" && !alipayPublicKey.equals(appPublicKey),
      "invalid_config", "Alipay keys must form a valid application RSA key pair distinct from the Alipay public key");
    this.sdk = new AlipaySdk({ appId: config.appId, privateKey: key.export({ format: "pem", type: "pkcs8" }).toString(),
      alipayPublicKey: alipayPublicKey.export({ format: "pem", type: "spki" }).toString(), gateway, keyType: "PKCS8",
      signType: "RSA2", camelcase: false, timeout: 5000 });
    this.salesEnabled = config.salesEnabled;
    this.notifyUrl = routedUrl(config.origin.href, "api/billing/alipay/notify").href;
    this.returnUrl = routedUrl(config.origin.href, "orders").href;
  }

  async checkout(request: Charge & { cycle: "month" | "year"; mobile?: boolean }) {
    ensure(this.salesEnabled, "sales_unavailable", "购买暂未开放。", 503);
    ensure(request.currency === "CNY", "payment_currency", "支付宝仅支持人民币订单。", 409);
    const checkoutUrl = this.sdk.pageExecute(request.mobile ? "alipay.trade.wap.pay" : "alipay.trade.page.pay", "GET", {
      timestamp: gatewayTimestamp(), notifyUrl: this.notifyUrl, returnUrl: this.returnUrl,
      bizContent: { out_trade_no: request.orderId, total_amount: amountText(request.amount),
        subject: `如意设计会员（${request.cycle === "month" ? "月" : "年"}）`,
        product_code: request.mobile ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY" },
    });
    ensure(new URL(checkoutUrl).origin === new URL(gateway).origin, "untrusted_checkout", "无法验证付款页面。", 503);
    return { checkoutUrl };
  }

  async renew(): Promise<void> {
    throw new Error("Alipay automatic renewal is disabled");
  }

  verify(): PaymentEvent {
    throw new Error("Alipay notifications must use the provider callback endpoint");
  }

  async notification(body: Buffer, lookup: (orderId: string) => Promise<Charge>) {
    const fields = new URLSearchParams(body.toString("utf8"));
    const notice = Object.fromEntries(fields);
    ensure(fields.size === Object.keys(notice).length && notice.sign_type === "RSA2" && this.sdk.checkNotifySignV2(notice) &&
      notice.app_id === this.config.appId && notice.seller_id === this.config.sellerId,
      "invalid_payment_signature", "支付宝通知签名或归属无效。", 403);
    if (!paidStatus(notice.trade_status)) return;
    const order = await lookup(id.parse(notice.out_trade_no));
    ensure(order.amount === minorUnits(notice.total_amount) && order.currency === "CNY", "payment_mismatch", "支付宝金额与订单不一致。", 409);
    const event = await this.queryCharge(order);
    ensure(event?.type === "paid" && event.reference === referenceId.parse(notice.trade_no), "payment_unconfirmed", "支付宝订单尚未核验。", 409);
    return event;
  }

  async queryCharge(request: Charge) {
    const result = await this.execute("alipay.trade.query", { out_trade_no: request.orderId });
    if (result.sub_code === "ACQ.TRADE_NOT_EXIST") return;
    ensure(result.code === "10000", "payment_unavailable", "支付宝查单暂不可用。", 503);
    if (!paidStatus(result.trade_status)) return;
    const reference = referenceId.parse(result.trade_no);
    ensure(result.out_trade_no === request.orderId && (!result.seller_id || result.seller_id === this.config.sellerId) &&
      (!result.app_id || result.app_id === this.config.appId) && request.currency === "CNY" && minorUnits(result.total_amount) === request.amount,
      "payment_mismatch", "支付宝交易与订单不一致。", 409);
    return { ...request, type: "paid", reference, eventId: `alipay-paid-${reference}` } satisfies PaymentEvent;
  }

  async refund(request: Refund) {
    ensure(request.currency === "CNY", "payment_currency", "支付宝仅支持人民币订单。", 409);
    const result = await this.execute("alipay.trade.refund", { out_trade_no: request.orderId,
      trade_no: request.reference, refund_amount: amountText(request.amount), out_request_no: request.refundId });
    ensure(result.code === "10000", "refund_unavailable", "支付宝退款暂不可用。", 503);
    return this.queryRefund(request);
  }

  async queryRefund(request: Refund) {
    const result = await this.execute("alipay.trade.fastpay.refund.query", {
      out_trade_no: request.orderId, trade_no: request.reference, out_request_no: request.refundId,
    });
    if (result.sub_code === "ACQ.TRADE_NOT_EXIST" || result.sub_code === "ACQ.REFUND_NOT_EXIST") return;
    ensure(result.code === "10000", "refund_unavailable", "支付宝退款查询暂不可用。", 503);
    if (result.refund_status !== "REFUND_SUCCESS") return;
    ensure(result.out_trade_no === request.orderId && result.trade_no === request.reference && result.out_request_no === request.refundId &&
      request.currency === "CNY" && minorUnits(result.refund_amount) === request.amount,
      "refund_mismatch", "支付宝退款与申请不一致。", 409);
    return { ...request, type: "refunded", eventId: `alipay-refunded-${request.refundId}` } satisfies PaymentEvent;
  }

  private execute(method: string, bizContent: Record<string, string>) {
    return this.sdk.exec(method, { timestamp: gatewayTimestamp(), bizContent }, { validateSign: true });
  }
}
