import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ensure } from "../../../../../packages/shared/src/core/errors.js";
import type { HostedDatabase } from "../database.js";
import { hostedDigest } from "../../../../../packages/shared/src/hosted/assets.js";
import { SandboxPaymentProvider, type PaymentEvent, type PaymentProvider } from "./payment.js";

type Cycle = "month" | "year";
type PlanRow = {
  id: string; version: number; name: string; currency: string; monthly_minor: string; annual_minor: string;
  project_limit: number; byte_limit: string;
};
type Order = {
  id: string; account_id: string; plan_id: string; plan_version: number; cycle: Cycle; currency: string; amount_minor: string;
  status: "pending" | "failed" | "paid"; provider_reference: string | null; renewal_of: string | null; created_at: Date;
};
type Refund = {
  id: string; order_id: string; reason: string; status: "requested" | "processing" | "rejected" | "failed" | "refunded";
  rejection: string | null; requested_at: Date;
};
type Subscription = { account_id: string; order_id: string; auto_renew: boolean; mandate: string; ends_at: Date };
type Reader = Pick<PoolClient, "query">;

function charge(order: Order) {
  return { orderId: order.id, amount: Number(order.amount_minor), currency: order.currency };
}

export function paidPeriodEnd(start: Date, cycle: Cycle) {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (cycle === "month" ? 1 : 12));
  end.setUTCDate(Math.min(day, new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
  return end;
}

export class HostedBilling {
  constructor(readonly db: HostedDatabase, readonly provider: PaymentProvider, readonly checkoutAccountId?: string) {
    if (provider instanceof SandboxPaymentProvider) provider.complete = event => this.applyEvent(event);
  }

  get purchaseOptions() {
    return this.purchaseOptionsFor();
  }

  purchaseOptionsFor(accountId?: string) {
    return { manualRenewal: this.provider.manualRenewal === true,
      salesEnabled: this.provider.salesEnabled !== false && (!this.checkoutAccountId || accountId === this.checkoutAccountId) };
  }

  async sandboxPay(accountId: string, id: string) {
    ensure(this.provider instanceof SandboxPaymentProvider, "not_found", "此服务没有本地支付入口。", 404);
    const order = await this.order(id);
    ensure(order.account_id === accountId && (!order.renewal_of || order.status === "failed" ||
      order.status === "paid" && order.provider_reference === `sandbox-${id}`), "order_not_found", "订单不存在。", 404);
    return this.applyEvent({
      ...charge(order), type: "paid", eventId: `sandbox-paid-${id}`,
      reference: `sandbox-${id}`, mandate: `sandbox-mandate-${id}`,
    });
  }

  async plans() {
    const result = await this.db.pool.query<PlanRow>("SELECT * FROM ruyi_plans WHERE current ORDER BY monthly_minor");
    return result.rows.map(plan => ({
      id: plan.id, version: plan.version, name: plan.name, currency: plan.currency,
      monthly: Number(plan.monthly_minor), annual: Number(plan.annual_minor), projects: plan.project_limit, bytes: Number(plan.byte_limit),
    }));
  }

  async limits(accountId: string, db: Reader) {
    const result = await db.query<PlanRow>(`
      SELECT p.* FROM ruyi_paid_periods period JOIN ruyi_orders o ON o.id=period.order_id
      JOIN ruyi_plans p ON p.id=o.plan_id AND p.version=o.plan_version
      WHERE period.account_id=$1 AND period.starts_at<=now() AND period.ends_at>now() AND period.revoked_at IS NULL
      ORDER BY period.starts_at DESC LIMIT 1
    `, [accountId]);
    const plan = result.rows[0];
    return plan && { projects: plan.project_limit, bytes: Number(plan.byte_limit) };
  }

  private async account<T>(id: string, operation: (db: PoolClient) => Promise<T>) {
    return this.db.transaction(async db => {
      const lock = await db.query("SELECT id FROM ruyi_accounts WHERE id=$1 FOR UPDATE", [id]);
      ensure(lock.rowCount, "account_not_found", "账号不存在。", 404);
      return operation(db);
    });
  }

  private async order(id: string, db: Reader = this.db.pool) {
    const { rows: [order] } = await db.query<Order>("SELECT * FROM ruyi_orders WHERE id=$1", [id]);
    ensure(order, "order_not_found", "订单不存在。", 404);
    return order;
  }

  async checkout(accountId: string, input: { planId: string; version: number; cycle: Cycle; operationId: string; consent: true; amount: number; currency: string }, mobile?: boolean) {
    ensure(this.purchaseOptionsFor(accountId).salesEnabled, "sales_unavailable", "购买暂未开放。", 503);
    const order = await this.account(accountId, async db => {
      const same = await db.query<Order>("SELECT * FROM ruyi_orders WHERE account_id=$1 AND operation_id=$2", [accountId, input.operationId]);
      const matches = (order: Order) => order.plan_id === input.planId && order.plan_version === input.version &&
        order.cycle === input.cycle && Number(order.amount_minor) === input.amount && order.currency === input.currency;
      const prior = same.rows[0];
      if (prior) {
        ensure(matches(prior), "key_conflict", "操作标识已用于不同订单。", 409);
        ensure(prior.status !== "paid", "order_paid", "订单已付款。", 409);
        return prior;
      }
      ensure(!await this.limits(accountId, db), "subscription_active", "当前已有付费账期。", 409);
      const existing = await db.query<Order>(`
        SELECT * FROM ruyi_orders WHERE account_id=$1 AND status IN ('pending','failed')
        ORDER BY created_at DESC LIMIT 1
      `, [accountId]);
      if (existing.rows[0]) {
        ensure(!existing.rows[0].renewal_of && matches(existing.rows[0]), "order_pending", "请先处理已有订单。", 409);
        return existing.rows[0];
      }
      const { rows: [plan] } = await db.query<PlanRow>("SELECT * FROM ruyi_plans WHERE id=$1 AND version=$2 AND current", [input.planId, input.version]);
      ensure(plan && plan.currency === input.currency && Number(input.cycle === "month" ? plan.monthly_minor : plan.annual_minor) === input.amount,
        "price_changed", "套餐价格已变更，请重新确认。", 409);
      const result = await db.query<Order>(`
        INSERT INTO ruyi_orders(id,account_id,operation_id,plan_id,plan_version,cycle,currency,amount_minor,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending') RETURNING *
      `, [randomUUID(), accountId, input.operationId, plan.id, plan.version, input.cycle, input.currency, input.amount]);
      return result.rows[0];
    });
    return { orderId: order.id, ...await this.provider.checkout({ ...charge(order), cycle: order.cycle, mobile }) };
  }

  async orders(accountId: string) {
    const result = await this.db.pool.query(`
      SELECT o.id,o.plan_id,o.plan_version,plan.name AS plan_name,plan.project_limit,plan.byte_limit,
        o.currency,o.amount_minor,o.status,o.created_at,o.cycle,o.renewal_of,
        p.starts_at,p.ends_at,p.revoked_at,r.status AS refund_status,r.rejection,
        (o.status='paid' AND p.starts_at<=now() AND p.ends_at>now() AND p.revoked_at IS NULL AND r.id IS NULL) AS can_refund
      FROM ruyi_orders o JOIN ruyi_plans plan ON plan.id=o.plan_id AND plan.version=o.plan_version
      LEFT JOIN ruyi_paid_periods p ON p.order_id=o.id
      LEFT JOIN ruyi_refunds r ON r.order_id=o.id WHERE o.account_id=$1 ORDER BY o.created_at DESC
    `, [accountId]);
    return result.rows;
  }

  async resumeCheckout(accountId: string, id: string, mobile?: boolean) {
    ensure(this.purchaseOptionsFor(accountId).salesEnabled, "sales_unavailable", "购买暂未开放。", 503);
    const order = await this.account(accountId, async db => {
      const current = await this.order(id, db);
      ensure(current.account_id === accountId, "order_not_found", "订单不存在。", 404);
      ensure(current.status !== "paid", "order_paid", "订单已付款。", 409);
      if (current.renewal_of) {
        const { rows: [subscription] } = await db.query<Subscription>("SELECT * FROM ruyi_subscriptions WHERE account_id=$1", [accountId]);
        ensure(current.status === "failed" && subscription?.order_id === current.renewal_of,
          "renewal_pending", "当前续费订单无法继续付款。", 409);
      } else {
        ensure(!await this.limits(accountId, db), "subscription_active", "当前已有付费账期。", 409);
      }
      return current;
    });
    const paid = await this.provider.queryCharge?.(charge(order));
    if (paid) {
      await this.applyEvent(paid);
      ensure(false, "order_paid", "此订单已付款，请刷新订单状态。", 409);
    }
    return { orderId: order.id, ...await this.provider.checkout({ ...charge(order), cycle: order.cycle, mobile }) };
  }

  async membership(accountId: string) {
    const result = await this.db.pool.query(`
      SELECT s.auto_renew,p.ends_at,o.id,o.plan_id,o.plan_version,plan.name AS plan_name,o.amount_minor,o.currency,o.cycle,
        next_order.status AS next_status,next_order.id AS next_order_id
      FROM ruyi_subscriptions s JOIN ruyi_orders o ON o.id=s.order_id
      JOIN ruyi_paid_periods p ON p.order_id=s.order_id
      JOIN ruyi_plans plan ON plan.id=o.plan_id AND plan.version=o.plan_version
      LEFT JOIN ruyi_orders next_order ON next_order.renewal_of=o.id
      WHERE s.account_id=$1 AND p.revoked_at IS NULL
    `, [accountId]);
    return result.rows[0] ?? null;
  }

  async renewal(accountId: string, enable: boolean, consent?: { amount: number; currency: string; cycle: Cycle }) {
    ensure(!this.purchaseOptions.manualRenewal, "manual_renewal", "此会员使用手动续费。", 409);
    return this.account(accountId, async db => {
      const result = await db.query<Subscription & Order>(`
        SELECT s.*, o.cycle,o.currency,o.amount_minor,p.ends_at
        FROM ruyi_subscriptions s JOIN ruyi_orders o ON o.id=s.order_id
        JOIN ruyi_paid_periods p ON p.order_id=s.order_id WHERE s.account_id=$1
          AND p.revoked_at IS NULL AND (NOT $2 OR p.ends_at>now())
      `, [accountId, enable]);
      const active = result.rows[0];
      ensure(active, "subscription_not_found", "当前没有可管理的订阅。", 404);
      if (enable) ensure(consent?.amount === Number(active.amount_minor) && consent.currency === active.currency && consent.cycle === active.cycle,
        "renewal_confirmation_required", "请确认自动续费金额和周期。", 409);
      await db.query("UPDATE ruyi_subscriptions SET auto_renew=$2 WHERE account_id=$1", [accountId, enable]);
      if (!enable) await db.query(`
        DELETE FROM ruyi_orders WHERE renewal_of=$1 AND status='pending' AND submitted_at IS NULL
      `, [active.order_id]);
      return { autoRenew: enable };
    });
  }

  async renewDue() {
    if (this.purchaseOptions.manualRenewal) return;
    const due = await this.db.pool.query<{ account_id: string }>(`
      SELECT s.account_id FROM ruyi_subscriptions s JOIN ruyi_paid_periods p ON p.order_id=s.order_id
      WHERE s.auto_renew AND p.revoked_at IS NULL AND p.ends_at<=now() LIMIT 50
    `);
    for (const { account_id } of due.rows) {
      try {
        await this.account(account_id, async db => {
          const { rows: [subscription] } = await db.query<Subscription>(`
            SELECT s.*,p.ends_at FROM ruyi_subscriptions s JOIN ruyi_paid_periods p ON p.order_id=s.order_id
            JOIN ruyi_accounts a ON a.id=s.account_id
            WHERE s.account_id=$1 AND s.auto_renew AND p.revoked_at IS NULL AND p.ends_at<=now() AND a.disabled_at IS NULL
          `, [account_id]);
          if (!subscription) return;
          const base = await this.order(subscription.order_id, db);
          const id = randomUUID();
          await db.query(`
            INSERT INTO ruyi_orders(id,account_id,operation_id,plan_id,plan_version,cycle,currency,amount_minor,status,renewal_of)
            VALUES($1,$2,$1,$3,$4,$5,$6,$7,'pending',$8) ON CONFLICT (renewal_of) DO NOTHING
          `, [id, account_id, base.plan_id, base.plan_version, base.cycle, base.currency, base.amount_minor, base.id]);
        });
        // Persist the dispatch boundary before contacting the relay, even if its response is lost.
        const next = await this.account(account_id, async db => {
          const { rows: [order] } = await db.query<Order & { mandate: string }>(`
            UPDATE ruyi_orders o SET submitted_at=COALESCE(o.submitted_at,now())
            FROM ruyi_subscriptions s JOIN ruyi_paid_periods p ON p.order_id=s.order_id
              JOIN ruyi_accounts a ON a.id=s.account_id
            WHERE o.renewal_of=s.order_id AND s.account_id=$1 AND s.auto_renew AND o.status='pending'
              AND p.revoked_at IS NULL AND p.ends_at<=now() AND a.disabled_at IS NULL
            RETURNING o.*,s.mandate
          `, [account_id]);
          return order;
        });
        if (next) await this.provider.renew({ ...charge(next), mandate: next.mandate });
      } catch { /* The next pass retries pending charges with the same order id. */ }
    }
  }

  async chargeFor(orderId: string) { return charge(await this.order(orderId)); }

  async reconcilePayments() {
    if (this.provider.queryCharge) {
      const { rows } = await this.db.pool.query<Order>(`
        SELECT * FROM ruyi_orders WHERE status IN ('pending','failed') AND renewal_of IS NULL
        ORDER BY payment_checked_at ASC NULLS FIRST, created_at LIMIT 20
      `);
      for (const order of rows) {
        await this.db.pool.query("UPDATE ruyi_orders SET payment_checked_at=now() WHERE id=$1", [order.id]);
        try {
          const event = await this.provider.queryCharge(charge(order));
          if (event) await this.applyEvent(event);
        } catch { console.error("Payment reconciliation failed"); }
      }
    }
    if (this.provider.queryRefund) {
      const { rows } = await this.db.pool.query<Order & { refund_id: string }>(`
        SELECT o.*, r.id AS refund_id FROM ruyi_refunds r JOIN ruyi_orders o ON o.id=r.order_id
        WHERE r.status='processing' AND o.provider_reference IS NOT NULL
        ORDER BY r.payment_checked_at ASC NULLS FIRST, r.requested_at LIMIT 20
      `);
      for (const order of rows) {
        await this.db.pool.query("UPDATE ruyi_refunds SET payment_checked_at=now() WHERE id=$1", [order.refund_id]);
        try {
          const event = await this.provider.queryRefund({ ...charge(order), reference: order.provider_reference!, refundId: order.refund_id });
          if (event) await this.applyEvent(event);
        } catch { console.error("Refund reconciliation failed"); }
      }
    }
  }

  async applyEvent(event: PaymentEvent) {
    const previous = await this.order(event.orderId);
    return this.account(previous.account_id, async db => {
      const order = await this.order(event.orderId, db);
      ensure(order.currency === event.currency && Number(order.amount_minor) === event.amount,
        "payment_mismatch", "支付的金额或币种与订单不一致。", 409);
      const digest = hostedDigest(event);
      const inserted = await db.query(`
        INSERT INTO ruyi_payment_events(id,order_id,digest) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING
      `, [event.eventId, order.id, digest]);
      if (!inserted.rowCount) {
        const prior = await db.query("SELECT digest FROM ruyi_payment_events WHERE id=$1", [event.eventId]);
        ensure(prior.rows[0].digest === digest, "payment_conflict", "支付事件标识已被其他通知使用。", 409);
        return { received: true };
      }

      if (event.type === "paid") await this.markPaid(db, order, event);
      else if (event.type === "payment_failed") {
        if (order.status !== "paid") await db.query("UPDATE ruyi_orders SET status='failed' WHERE id=$1", [order.id]);
      } else await this.applyRefundEvent(db, order, event);
      return { received: true };
    });
  }

  private async markPaid(db: PoolClient, order: Order, event: Extract<PaymentEvent, { type: "paid" }>) {
    if (order.status === "paid") {
      ensure(order.provider_reference === event.reference, "payment_conflict", "订单付款交易不一致。", 409);
      return;
    }
    const { rows: [subscription] } = await db.query<Subscription>("SELECT * FROM ruyi_subscriptions WHERE account_id=$1", [order.account_id]);
    const manual = this.purchaseOptions.manualRenewal;
    const mandate = manual ? "" : event.mandate ?? (order.renewal_of ? subscription?.mandate : undefined);
    ensure(manual || mandate, "payment_mandate_missing", "缺少已确认的续费授权。", 409);
    const { rows: [{ now }] } = await db.query<{ now: Date }>("SELECT now()");
    const prior = order.renewal_of && (await db.query<{ ends_at: Date }>("SELECT ends_at FROM ruyi_paid_periods WHERE order_id=$1", [order.renewal_of])).rows[0];
    const start = prior && prior.ends_at > now ? prior.ends_at : now;
    await db.query("UPDATE ruyi_orders SET status='paid',provider_reference=$2,paid_at=now() WHERE id=$1", [order.id, event.reference]);
    await db.query("INSERT INTO ruyi_paid_periods(order_id,account_id,starts_at,ends_at) VALUES($1,$2,$3,$4)",
      [order.id, order.account_id, start, paidPeriodEnd(start, order.cycle)]);
    const auto = !manual && (order.renewal_of ? subscription?.auto_renew ?? false : true);
    await db.query(`
      INSERT INTO ruyi_subscriptions(account_id,order_id,mandate,auto_renew) VALUES($1,$2,$3,$4)
      ON CONFLICT(account_id) DO UPDATE SET order_id=EXCLUDED.order_id,mandate=EXCLUDED.mandate,auto_renew=EXCLUDED.auto_renew
    `, [order.account_id, order.id, mandate, auto]);
  }

  async requestRefund(accountId: string, id: string, reason: string) {
    return this.account(accountId, async db => {
      const order = await this.order(id, db);
      ensure(order.account_id === accountId, "order_not_found", "订单不存在。", 404);
      const existing = await db.query<Refund>("SELECT * FROM ruyi_refunds WHERE order_id=$1", [id]);
      if (existing.rows[0]) return existing.rows[0];
      const eligible = await db.query(`
        SELECT order_id FROM ruyi_paid_periods WHERE order_id=$1 AND starts_at<=now() AND ends_at>now() AND revoked_at IS NULL
      `, [id]);
      ensure(order.status === "paid" && eligible.rowCount, "refund_ineligible", "只可申请当前已付账期订单的退款。", 409);
      const result = await db.query<Refund>(`
        INSERT INTO ruyi_refunds(id,order_id,reason,status) VALUES($1,$2,$3,'requested') RETURNING *
      `, [randomUUID(), id, reason]);
      return result.rows[0];
    });
  }

  async reviewRefund(operatorId: string, id: string, action: "approve" | "reject" | "retry", reason?: string) {
    const order = await this.order(id);
    const refund = await this.account(order.account_id, async db => {
      const { rows: [current] } = await db.query<Refund>("SELECT * FROM ruyi_refunds WHERE order_id=$1", [id]);
      ensure(current, "refund_not_found", "退款申请不存在。", 404);
      const reviewable = action === "retry" ? ["processing", "failed"] : action === "approve" ? ["requested", "processing"] : ["requested"];
      ensure(reviewable.includes(current.status), "refund_conflict", "退款状态已变化。", 409);
      if (action === "reject") ensure(reason?.trim(), "reason_required", "请填写拒绝退款的原因。");
      const status = action === "reject" ? "rejected" : "processing";
      const result = await db.query<Refund>("UPDATE ruyi_refunds SET status=$2,rejection=$3 WHERE order_id=$1 RETURNING *",
        [id, status, action === "reject" ? reason : null]);
      await db.query("INSERT INTO ruyi_commercial_audit(id,operator_id,action,target,reason,result) VALUES($1,$2,$3,$4,$5,$6)",
        [randomUUID(), operatorId, "refund." + action, id, reason ?? null, status]);
      return result.rows[0];
    });
    if (refund.status === "processing") {
      ensure(order.provider_reference, "payment_reference_missing", "订单缺少原始支付记录。", 409);
      const result = await this.provider.refund({ ...charge(order), reference: order.provider_reference, refundId: refund.id });
      if (result) await this.applyEvent(result);
    }
    return refund;
  }

  private async applyRefundEvent(db: PoolClient, order: Order, event: Extract<PaymentEvent, { refundId: string }>) {
    const { rows: [refund] } = await db.query<Refund>("SELECT * FROM ruyi_refunds WHERE id=$1 AND order_id=$2", [event.refundId, order.id]);
    ensure(refund && order.status === "paid" && order.provider_reference === event.reference &&
      ["processing", "failed", "refunded"].includes(refund.status), "refund_mismatch", "退款通知与申请不匹配。", 409);
    if (refund.status === "refunded") return;
    if (event.type === "refund_failed") {
      await db.query("UPDATE ruyi_refunds SET status='failed' WHERE id=$1", [refund.id]);
    } else {
      await db.query("UPDATE ruyi_refunds SET status='refunded' WHERE id=$1", [refund.id]);
      await db.query("UPDATE ruyi_paid_periods SET revoked_at=now() WHERE order_id=$1", [order.id]);
      await db.query("UPDATE ruyi_subscriptions SET auto_renew=false WHERE account_id=$1 AND order_id=$2", [order.account_id, order.id]);
    }
  }
}
