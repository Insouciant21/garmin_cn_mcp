import { z } from "zod";
import { encryptSecret, randomId, verifyIngestSignature } from "../crypto";
import { emitMcpEvent, redeliverEventById } from "../events/mcp-events";
import { evaluateSyncFailureAttention } from "../events/sync-attention";
import {
  claimNextSyncRequest,
  completeSyncRequest,
  heartbeatSyncRequest,
  formatActivitySummary,
  getKnownActivityIds,
  getKnownDailyDates,
  IngestBatchSchema,
  upsertIngestBatch,
} from "../repository";
import {
  getUserById,
  getUserDecryptedGarminTokens,
  listActiveSyncUsers,
  getTokenEncryptionKey,
  updateUserSyncHealth,
} from "../users";
import type { ActivityRow, DailyMetricRow, Env } from "../types";

const StatusReportSchema = z.object({
  token_version: z.string().max(128).nullish(),
  user_id: z.string().min(1).default("owner"),
  token_status: z.string().min(1),
  last_error: z.string().nullable().optional(),
});

const CompleteJobSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["completed", "failed"]),
  result: z.unknown().optional(),
});

async function dispatchPostIngestEvents(
  env: Env,
  userId: string,
  newActivityIds: string[],
  newlyReadyDailyDates: string[],
  alerts: Array<{
    alert_type: string;
    dedup_key: string;
    severity: string;
    summary: string;
    metrics: Record<string, unknown>;
  }>,
) {
  for (const activityId of newActivityIds) {
    const row = await env.DB.prepare(
      "SELECT * FROM activities WHERE user_id = ? AND activity_id = ?",
    )
      .bind(userId, activityId)
      .first<ActivityRow>();
    if (!row || row.workout_event_emitted === 1) continue;

    const payload = formatActivitySummary(row);
    await emitMcpEvent(env, userId, "garmin.workout.completed", `workout:${activityId}`, payload);
    await env.DB.prepare(
      "UPDATE activities SET workout_event_emitted = 1 WHERE user_id = ? AND activity_id = ?",
    )
      .bind(userId, activityId)
      .run();
  }

  for (const dateStr of newlyReadyDailyDates) {
    const row = await env.DB.prepare(
      "SELECT * FROM daily_metrics WHERE user_id = ? AND date = ?",
    )
      .bind(userId, dateStr)
      .first<DailyMetricRow>();
    if (!row || row.readiness_event_emitted === 1) continue;

    const payload = {
      date: row.date,
      sleep_score: row.sleep_score,
      sleep_hours: row.sleep_seconds ? Number((row.sleep_seconds / 3600).toFixed(2)) : null,
      hrv_last_night_ms: row.hrv_last_night_ms,
      hrv_status: row.hrv_status,
      resting_hr: row.resting_hr,
      body_battery_high: row.body_battery_high,
      training_readiness_score: row.training_readiness_score,
      training_readiness_level: row.training_readiness_level,
      acwr_ratio: row.acwr_ratio,
    };
    await emitMcpEvent(env, userId, "garmin.daily_readiness.ready", `readiness:${dateStr}`, payload);
    await env.DB.prepare(
      "UPDATE daily_metrics SET readiness_event_emitted = 1 WHERE user_id = ? AND date = ?",
    )
      .bind(userId, dateStr)
      .run();
  }

  for (const alert of alerts) {
    await emitMcpEvent(env, userId, "garmin.training_alert.triggered", alert.dedup_key, {
      alert_type: alert.alert_type,
      severity: alert.severity,
      summary: alert.summary,
      metrics: alert.metrics,
    });
  }
}

export async function handleInternalRoute(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const rawBody = request.method === "GET" ? "" : await request.text();
  const valid = await verifyIngestSignature(env.INGEST_SECRET, request, rawBody);
  if (!valid) {
    return Response.json({ error: "Invalid or expired ingest signature" }, { status: 401 });
  }

  const url = new URL(request.url);

  if (url.pathname === "/internal/ingest" && request.method === "POST") {
    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = IngestBatchSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return Response.json(
        { error: "Schema validation failed", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const userRow = await getUserById(env.DB, parsed.data.user_id);
    const tz = userRow?.timezone || env.TIMEZONE || "Asia/Shanghai";
    const refresh = parsed.data.refreshed_tokens_json && parsed.data.token_version !== undefined && userRow
      ? {
          encrypted: await encryptSecret(getTokenEncryptionKey(env), parsed.data.refreshed_tokens_json),
          version: randomId("tok"),
        }
      : undefined;
    const result = await upsertIngestBatch(env.DB, parsed.data, tz, refresh);
    if (!result) {
      return Response.json({ error: "Garmin binding or sync request is no longer active" }, { status: 409 });
    }

    if (
      result.newActivityIds.length > 0 ||
      result.newlyReadyDailyDates.length > 0 ||
      result.alerts.length > 0
    ) {
      ctx.waitUntil(
        dispatchPostIngestEvents(
          env,
          result.userId,
          result.newActivityIds,
          result.newlyReadyDailyDates,
          result.alerts,
        ),
      );
    }

    return Response.json({
      ok: true,
      user_id: result.userId,
      upserted: result.upserted,
      token_version: result.tokenVersion,
      events_queued: {
        workouts: result.newActivityIds.length,
        readiness: result.newlyReadyDailyDates.length,
        alerts: result.alerts.length,
      },
    });
  }

  if (url.pathname === "/internal/users" && request.method === "GET") {
    const users = await listActiveSyncUsers(env.DB);
    return Response.json({ users });
  }

  const tokenMatch = /^\/internal\/users\/([^/]+)\/garmin-tokens$/.exec(url.pathname);
  if (tokenMatch && request.method === "GET") {
    const userId = decodeURIComponent(tokenMatch[1]!);
    const info = await getUserDecryptedGarminTokens(env, userId);
    if (!info) {
      return Response.json({ error: "User not found or disabled" }, { status: 404 });
    }
    return Response.json({ user_id: userId, ...info });
  }

  if (url.pathname === "/internal/known-activities" && request.method === "GET") {
    const userId = url.searchParams.get("user_id") || "owner";
    const limitParam = Number(url.searchParams.get("limit") ?? "100");
    const ids = await getKnownActivityIds(
      env.DB,
      userId,
      Number.isFinite(limitParam) ? limitParam : 100,
    );
    return Response.json({ user_id: userId, activity_ids: ids });
  }

  if (url.pathname === "/internal/known-daily-dates" && request.method === "GET") {
    const userId = url.searchParams.get("user_id") || "owner";
    const limitParam = Number(url.searchParams.get("limit") ?? "400");
    const dates = await getKnownDailyDates(
      env.DB,
      userId,
      Number.isFinite(limitParam) ? limitParam : 400,
    );
    return Response.json({ user_id: userId, dates });
  }

  if (url.pathname === "/internal/sync-requests/next" && request.method === "POST") {
    const req = await claimNextSyncRequest(env.DB);
    return Response.json({ request: req });
  }

  if (url.pathname === "/internal/sync-requests/complete" && request.method === "POST") {
    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = CompleteJobSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return Response.json({ error: "Invalid complete payload" }, { status: 400 });
    }
    const completed = await completeSyncRequest(env.DB, parsed.data.id, parsed.data.status, parsed.data.result);
    if (!completed) return Response.json({ error: "Sync request lease is no longer active" }, { status: 409 });
    return Response.json({ ok: true });
  }

  if (url.pathname === "/internal/sync-requests/heartbeat" && request.method === "POST") {
    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = z.object({ id: z.string().min(1) }).safeParse(jsonBody);
    if (!parsed.success) {
      return Response.json({ error: "Invalid heartbeat payload" }, { status: 400 });
    }
    const extended = await heartbeatSyncRequest(env.DB, parsed.data.id);
    return Response.json({ ok: extended, active: extended });
  }

  if (url.pathname === "/internal/syncer-status" && request.method === "POST") {
    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = StatusReportSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return Response.json({ error: "Invalid status payload" }, { status: 400 });
    }
    const updatedUser = await updateUserSyncHealth(
      env.DB,
      parsed.data.user_id,
      parsed.data.token_status,
      parsed.data.last_error ?? null,
      parsed.data.token_version ?? null,
    );
    if (!updatedUser) return Response.json({ error: "Garmin binding changed" }, { status: 409 });
    if (parsed.data.token_status !== "ok") {
      ctx.waitUntil(
        evaluateSyncFailureAttention({
          env,
          userId: updatedUser.user_id,
          tokenStatus: parsed.data.token_status,
          lastError: parsed.data.last_error ?? null,
          lastSyncAt: updatedUser.garmin_last_sync_at,
          consecutiveErrors: updatedUser.garmin_consecutive_errors ?? 0,
        }).catch((err) => {
          console.error("[mcp] sync attention evaluation failed", err);
        }),
      );
    }
    return Response.json({ ok: true });
  }

  if (url.pathname === "/internal/redeliver-event" && request.method === "POST") {
    let jsonBody: { event_id?: string };
    try {
      jsonBody = JSON.parse(rawBody) as { event_id?: string };
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (!jsonBody.event_id) {
      return Response.json({ error: "event_id required" }, { status: 400 });
    }
    const res = await redeliverEventById(env, jsonBody.event_id);
    return Response.json(res);
  }

  return Response.json({ error: "Not found" }, { status: 404 });
}
