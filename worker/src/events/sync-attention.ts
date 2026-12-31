import { emitMcpEvent } from "./mcp-events";
import type { Env } from "../types";

export const SYNC_ATTENTION_EVENT = "garmin.sync.attention_required";
export const SYNC_ATTENTION_REASONS = ["auth_expired", "repeated_errors", "sync_stalled"] as const;
export type SyncAttentionReason = (typeof SYNC_ATTENTION_REASONS)[number];

export const SYNC_ATTENTION_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const CONSECUTIVE_FAILURE_THRESHOLD = 3;
export const STALLED_THRESHOLD_MS = 6 * 60 * 60 * 1000;
export const SYNC_ATTENTION_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const PORTAL_BASE_URL_RE = /^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i;

export function resolvePortalBaseUrl(env: { MCP_ISSUER?: string }): string {
  const raw = (env.MCP_ISSUER || "").trim().replace(/\/+$/, "");
  if (raw && PORTAL_BASE_URL_RE.test(raw)) return raw;
  return "https://garmin.moeblue.top";
}

type AttentionEmit = (dedupKey: string, data: Record<string, unknown>) => Promise<boolean>;

interface AttentionContext {
  env: Env;
  userId: string;
  lastSyncAt: string | null;
  nowMs: number;
  emit?: AttentionEmit;
}

interface CooldownRow {
  payload_json: string;
}

async function wasRecentlyEmitted(
  db: D1Database,
  userId: string,
  reason: SyncAttentionReason,
  nowMs: number,
): Promise<boolean> {
  const cutoffIso = new Date(nowMs - SYNC_ATTENTION_COOLDOWN_MS).toISOString();
  const rows = await db
    .prepare(
      `SELECT payload_json FROM mcp_events_log
       WHERE user_id = ? AND event_name = ? AND created_at > ?`,
    )
    .bind(userId, SYNC_ATTENTION_EVENT, cutoffIso)
    .all<CooldownRow>();

  for (const row of rows.results ?? []) {
    try {
      if ((JSON.parse(row.payload_json) as { reason?: unknown }).reason === reason) return true;
    } catch {
      // Ignore malformed historical payload rows.
    }
  }
  return false;
}

async function emitAttention(
  ctx: AttentionContext,
  reason: SyncAttentionReason,
  severity: "warning" | "high",
  summary: string,
  lastError: string | null,
): Promise<boolean> {
  if (await wasRecentlyEmitted(ctx.env.DB, ctx.userId, reason, ctx.nowMs)) {
    return false;
  }

  const portalBase = resolvePortalBaseUrl(ctx.env);
  const data = {
    reason,
    severity,
    summary,
    last_error: lastError ? lastError.slice(0, 500) : null,
    last_sync_at: ctx.lastSyncAt,
    hours_since_sync: hoursSince(ctx.lastSyncAt, ctx.nowMs),
    rebind_url: `${portalBase}/portal#garmin-link`,
    portal_url: `${portalBase}/portal`,
  };

  const dedupKey = `sync_attention:${reason}:${Math.floor(ctx.nowMs / SYNC_ATTENTION_COOLDOWN_MS)}`;
  // emitMcpEvent's unique (user_id, dedup_key) index also deduplicates concurrent requests
  // that pass the cooldown check at the same time.
  const emitted = ctx.emit
    ? await ctx.emit(dedupKey, data)
    : (await emitMcpEvent(ctx.env, ctx.userId, SYNC_ATTENTION_EVENT, dedupKey, data)).emitted;
  return emitted;
}

export async function evaluateSyncFailureAttention(input: {
  env: Env;
  userId: string;
  tokenStatus: string;
  lastError: string | null;
  lastSyncAt: string | null;
  consecutiveErrors: number;
  nowMs?: number;
  emit?: AttentionEmit;
}): Promise<boolean> {
  const ctx: AttentionContext = {
    env: input.env,
    userId: input.userId,
    lastSyncAt: input.lastSyncAt,
    nowMs: input.nowMs ?? Date.now(),
    emit: input.emit,
  };

  if (input.tokenStatus === "auth_expired") {
    return emitAttention(
      ctx,
      "auth_expired",
      "high",
      "Garmin 登录已过期，自动同步已暂停，需要重新登录绑定。",
      input.lastError,
    );
  }

  // Transient rate limits back off automatically; prolonged stalls are caught by cron.
  if (input.tokenStatus === "rate_limited") return false;

  if (input.consecutiveErrors >= CONSECUTIVE_FAILURE_THRESHOLD) {
    return emitAttention(
      ctx,
      "repeated_errors",
      "warning",
      `已连续 ${input.consecutiveErrors} 次同步 Garmin 数据失败，数据可能无法及时更新。`,
      input.lastError,
    );
  }
  return false;
}

export async function evaluateStalledSyncs(input: {
  env: Env;
  nowMs?: number;
  emit?: (userId: string, dedupKey: string, data: Record<string, unknown>) => Promise<boolean>;
}): Promise<{ checked: number; alerted: number }> {
  const nowMs = input.nowMs ?? Date.now();
  const res = await input.env.DB
    .prepare(
      `SELECT user_id, garmin_last_error, garmin_last_sync_at
       FROM users
       WHERE status = 'active'
         AND garmin_last_sync_at IS NOT NULL
         AND garmin_token_status != 'auth_expired'
         AND (garmin_tokens_enc IS NOT NULL OR (user_id = 'owner' AND garmin_token_version IS NULL))`,
    )
    .all<{
      user_id: string;
      garmin_last_error: string | null;
      garmin_last_sync_at: string | null;
    }>();

  let alerted = 0;
  let checked = 0;
  for (const u of res.results ?? []) {
    checked += 1;
    const lastSyncMs = u.garmin_last_sync_at ? Date.parse(u.garmin_last_sync_at) : NaN;
    if (!Number.isFinite(lastSyncMs) || nowMs - lastSyncMs <= STALLED_THRESHOLD_MS) continue;

    const hours = hoursSince(u.garmin_last_sync_at, nowMs)!;
    const summary = `已约 ${hours.toFixed(0)} 小时没有成功同步 Garmin 数据，同步服务可能异常或网络中断。`;

    const ok = await emitAttention(
      {
        env: input.env,
        userId: u.user_id,
        lastSyncAt: u.garmin_last_sync_at,
        nowMs,
        emit: input.emit ? (key, data) => input.emit!(u.user_id, key, data) : undefined,
      },
      "sync_stalled",
      "warning",
      summary,
      u.garmin_last_error,
    );
    if (ok) alerted += 1;
  }
  return { checked, alerted };
}

export async function purgeOldSyncAttentionEvents(db: D1Database, nowMs = Date.now()): Promise<void> {
  await db
    .prepare("DELETE FROM mcp_events_log WHERE event_name = ? AND created_at < ?")
    .bind(SYNC_ATTENTION_EVENT, new Date(nowMs - SYNC_ATTENTION_LOG_RETENTION_MS).toISOString())
    .run();
}

function hoursSince(iso: string | null, nowMs: number): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Number(Math.max(0, (nowMs - ms) / 3_600_000).toFixed(1));
}
