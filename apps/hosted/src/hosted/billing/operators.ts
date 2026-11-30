import { randomUUID } from "node:crypto";
import { ensure } from "../../../../../packages/shared/src/core/errors.js";
import { newToken, passwordDigest, passwordMatches, tokenDigest } from "../accounts/credentials.js";
import type { HostedDatabase } from "../database.js";

type OperatorRow = { id: string; email: string; password_digest: string; disabled_at: Date | null };

export class HostedOperators {
  constructor(readonly db: HostedDatabase) {}

  async provision(email: string, password: string, recover: boolean) {
    const digest = await passwordDigest(password);
    await this.db.transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(174004322)");
      const prior = await db.query<OperatorRow>("SELECT * FROM ruyi_operators WHERE email=$1 FOR UPDATE", [email]);
      const existing = prior.rows[0];
      ensure(recover ? existing : !existing, "operator_conflict", "运维身份状态与请求不一致。", 409);
      if (existing) {
        await db.query("UPDATE ruyi_operators SET password_digest=$2, disabled_at=NULL WHERE id=$1", [existing.id, digest]);
        await db.query("UPDATE ruyi_operator_sessions SET revoked_at=now() WHERE operator_id=$1", [existing.id]);
      } else {
        await db.query("INSERT INTO ruyi_operators(id,email,password_digest) VALUES($1,$2,$3)", [randomUUID(), email, digest]);
      }
    });
  }

  async disable(email: string) {
    await this.db.transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(174004322)");
      const remaining = await db.query("SELECT 1 FROM ruyi_operators WHERE email<>$1 AND disabled_at IS NULL LIMIT 1", [email]);
      ensure(remaining.rowCount, "last_operator", "必须保留至少一个有效运维身份。", 409);
      const result = await db.query<{ id: string }>("UPDATE ruyi_operators SET disabled_at=now() WHERE email=$1 RETURNING id", [email]);
      ensure(result.rowCount, "operator_not_found", "运维账号不存在。", 404);
      await db.query("UPDATE ruyi_operator_sessions SET revoked_at=now() WHERE operator_id=$1", [result.rows[0].id]);
    });
  }

  async login(email: string, password: string, address: string) {
    const buckets = [email, address].map((id, index) => tokenDigest(`operator:${index}:${id}`));
    const rate = await this.db.pool.query<{ bucket: string; attempts: number }>(`
      INSERT INTO ruyi_account_rate_limits(bucket,window_start,attempts)
      SELECT bucket, floor(extract(epoch FROM now()) / 900) * 900, 1 FROM unnest($1::text[]) AS bucket ORDER BY bucket
      ON CONFLICT(bucket,window_start) DO UPDATE SET attempts=LEAST(ruyi_account_rate_limits.attempts+1,1000)
      RETURNING bucket,attempts
    `, [buckets]);
    ensure(rate.rows.every(row => row.attempts <= (row.bucket === buckets[0] ? 8 : 40)),
      "operator_rate_limited", "请求过于频繁，请稍后重试。", 429);
    const { rows: [operator] } = await this.db.pool.query<OperatorRow>("SELECT * FROM ruyi_operators WHERE email=$1", [email]);
    ensure(await passwordMatches(password, operator?.password_digest) && operator && !operator.disabled_at,
      "bad_credentials", "运维邮箱或密码不正确。", 401);
    const token = newToken();
    await this.db.transaction(async db => {
      const current = await db.query("SELECT 1 FROM ruyi_operators WHERE id=$1 AND password_digest=$2 AND disabled_at IS NULL FOR UPDATE",
        [operator.id, operator.password_digest]);
      ensure(current.rowCount, "bad_credentials", "运维凭证已变更。", 401);
      await db.query("INSERT INTO ruyi_operator_sessions(token_digest,operator_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
        [tokenDigest(token), operator.id]);
    });
    return token;
  }

  async session(token: string, recent = false) {
    const result = await this.db.pool.query<{ id: string; email: string; authenticated_at: Date }>(`
      SELECT o.id, o.email, s.authenticated_at FROM ruyi_operator_sessions s JOIN ruyi_operators o ON o.id=s.operator_id
      WHERE s.token_digest=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND o.disabled_at IS NULL
    `, [tokenDigest(token)]);
    const session = result.rows[0];
    ensure(session, "operator_session_invalid", "请使用独立运维身份登录。", 401);
    ensure(!recent || Date.now() - session.authenticated_at.getTime() < 600000,
      "reauthentication_required", "请重新登录运维账号以继续。", 403);
    return { id: session.id, email: session.email };
  }

  async logout(token: string) {
    await this.db.pool.query("UPDATE ruyi_operator_sessions SET revoked_at=now() WHERE token_digest=$1", [tokenDigest(token)]);
  }

  async publishPlan(operatorId: string, input: {
    id: string; expectedVersion: number; name: string; currency: string; monthly: number; annual: number;
    projects: number; bytes: number; reason: string;
  }) {
    return this.db.transaction(async db => {
      await db.query("SELECT pg_advisory_xact_lock(174004323)");
      const { rows: [previous] } = await db.query<{ version: number }>("SELECT version FROM ruyi_plans WHERE id=$1 AND current", [input.id]);
      ensure((previous?.version ?? 0) === input.expectedVersion, "stale_plan", "套餐已更新，请重新确认。", 409);
      const version = input.expectedVersion + 1;
      await db.query("UPDATE ruyi_plans SET current=false WHERE id=$1 AND current", [input.id]);
      await db.query(`
        INSERT INTO ruyi_plans(id,version,name,currency,monthly_minor,annual_minor,project_limit,byte_limit,current)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,true)
      `, [input.id, version, input.name, input.currency, input.monthly, input.annual, input.projects, input.bytes]);
      await db.query("INSERT INTO ruyi_commercial_audit(id,operator_id,action,target,reason,result) VALUES($1,$2,'plan.published',$3,$4,'published')",
        [randomUUID(), operatorId, `${input.id}:${version}`, input.reason]);
      return { id: input.id, version };
    });
  }

  async overview() {
    const { rows: [stats] } = await this.db.pool.query(`
      WITH month AS (
        SELECT date_trunc('month', now(), 'UTC') AS start
      ), active AS (
        SELECT DISTINCT ON (p.account_id) p.account_id, p.ends_at, o.plan_id, plan.name, o.cycle
        FROM ruyi_paid_periods p JOIN ruyi_orders o ON o.id=p.order_id
        JOIN ruyi_plans plan ON plan.id=o.plan_id AND plan.version=o.plan_version
        WHERE p.starts_at<=now() AND p.ends_at>now() AND p.revoked_at IS NULL
        ORDER BY p.account_id, p.starts_at DESC, p.order_id
      ), settlements AS (
        SELECT o.account_id, o.currency, o.amount_minor, o.renewal_of,
          COALESCE(o.paid_at,p.starts_at) AS paid_at, p.revoked_at,
          o.paid_at IS NULL AS estimated_at
        FROM ruyi_orders o JOIN ruyi_paid_periods p ON p.order_id=o.id
        WHERE o.status='paid'
      ), net AS (
        SELECT currency,
          sum(CASE WHEN paid_at>=month.start AND paid_at<=now() THEN amount_minor ELSE 0 END
            - CASE WHEN revoked_at>=month.start THEN amount_minor ELSE 0 END)::text AS amount_minor
        FROM settlements CROSS JOIN month
        WHERE (paid_at>=month.start AND paid_at<=now()) OR revoked_at>=month.start
        GROUP BY currency
      ), distribution AS (
        SELECT plan_id, name, count(*)::integer AS accounts,
          count(*) FILTER (WHERE cycle='month')::integer AS monthly,
          count(*) FILTER (WHERE cycle='year')::integer AS annual
        FROM active GROUP BY plan_id,name
      )
      SELECT (SELECT count(*)::integer FROM ruyi_accounts) AS accounts,
        (SELECT count(*)::integer FROM active) AS paying_accounts,
        (SELECT count(*)::integer FROM active WHERE ends_at<=now()+interval '7 days') AS expiring_soon,
        (SELECT count(*)::integer FROM ruyi_orders WHERE status='paid') AS paid_orders,
        (SELECT count(*)::integer FROM ruyi_refunds WHERE status='requested') AS pending_refunds,
        (SELECT count(DISTINCT p.account_id)::integer FROM ruyi_paid_periods p
          WHERE p.starts_at<month.start AND p.ends_at>=month.start
            AND (p.revoked_at IS NULL OR p.revoked_at>=month.start)) AS previous_paying,
        (SELECT count(*)::integer FROM
          (SELECT account_id FROM settlements GROUP BY account_id
            HAVING min(paid_at)>=month.start AND min(paid_at)<=now()) first_payments) AS new_paying,
        (SELECT count(*)::integer FROM settlements WHERE renewal_of IS NOT NULL
          AND paid_at>=month.start AND paid_at<=now()) AS renewed,
        EXISTS (SELECT 1 FROM settlements WHERE estimated_at AND paid_at>=month.start
          AND paid_at<=now()) AS has_legacy_settlements,
        COALESCE((SELECT jsonb_agg(net ORDER BY currency) FROM net),'[]'::jsonb) AS net_revenue,
        COALESCE((SELECT jsonb_agg(distribution ORDER BY plan_id,name) FROM distribution),'[]'::jsonb) AS distribution
      FROM month
    `);
    return stats;
  }

  async accounts(query = "") {
    const result = await this.db.pool.query(`
      SELECT a.id, left(a.email,1)||'***@'||split_part(a.email,'@',2) AS email,
        p.ends_at, o.plan_id, plan.name AS plan_name, o.cycle, s.auto_renew
      FROM ruyi_accounts a LEFT JOIN ruyi_subscriptions s ON s.account_id=a.id
      LEFT JOIN ruyi_paid_periods p ON p.order_id=s.order_id AND p.revoked_at IS NULL
      LEFT JOIN ruyi_orders o ON o.id=p.order_id
      LEFT JOIN ruyi_plans plan ON plan.id=o.plan_id AND plan.version=o.plan_version
      WHERE strpos(a.id::text,$1)>0
      ORDER BY a.created_at DESC LIMIT 100
    `, [query]);
    return result.rows;
  }

  async orders(query = "") {
    const result = await this.db.pool.query(`
      SELECT o.id,o.account_id,o.plan_id,o.plan_version,plan.name AS plan_name,o.cycle,o.currency,o.amount_minor,o.status,o.created_at,
        r.status AS refund_status,r.reason,r.rejection
      FROM ruyi_orders o JOIN ruyi_plans plan ON plan.id=o.plan_id AND plan.version=o.plan_version
      LEFT JOIN ruyi_refunds r ON r.order_id=o.id
      WHERE strpos(o.id::text,$1)>0 OR strpos(o.account_id::text,$1)>0
      ORDER BY o.created_at DESC LIMIT 100
    `, [query]);
    return result.rows;
  }

  async subscriptions(query = "") {
    const result = await this.db.pool.query(`
      SELECT s.account_id,s.order_id, left(a.email,1)||'***@'||split_part(a.email,'@',2) AS email,
        o.cycle,o.plan_version,plan.name AS plan_name,plan.project_limit,plan.byte_limit,
        p.starts_at,p.ends_at,p.revoked_at,s.auto_renew
      FROM ruyi_subscriptions s JOIN ruyi_accounts a ON a.id=s.account_id
      JOIN ruyi_paid_periods p ON p.order_id=s.order_id JOIN ruyi_orders o ON o.id=s.order_id
      JOIN ruyi_plans plan ON plan.id=o.plan_id AND plan.version=o.plan_version
      WHERE strpos(s.account_id::text,$1)>0 OR strpos(s.order_id::text,$1)>0
      ORDER BY p.ends_at DESC LIMIT 100
    `, [query]);
    return result.rows;
  }

  async inspectOrder(operatorId: string, id: string) {
    return this.db.transaction(async db => {
      const { rows: [order] } = await db.query<{ status: string }>("SELECT status FROM ruyi_orders WHERE id=$1", [id]);
      ensure(order, "order_not_found", "订单不存在。", 404);
      await db.query("INSERT INTO ruyi_commercial_audit(id,operator_id,action,target,result) VALUES($1,$2,'order.inspected',$3,$4)",
        [randomUUID(), operatorId, id, order.status]);
      return { status: order.status };
    });
  }

  async audit(plansOnly: boolean) {
    const result = await this.db.pool.query(`
      SELECT a.operator_id,a.action,a.target,a.reason,a.created_at,COALESCE(a.result,r.status) AS result,r.status AS refund_status
      FROM ruyi_commercial_audit a LEFT JOIN ruyi_refunds r ON r.order_id::text=a.target
      WHERE NOT $1 OR a.action='plan.published' ORDER BY a.created_at DESC LIMIT 100
    `, [plansOnly]);
    return result.rows;
  }
}
