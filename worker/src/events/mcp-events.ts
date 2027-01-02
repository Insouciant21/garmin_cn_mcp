import { z } from "zod";
import {
  buildSignedIngestHeaders,
  canonicalJson,
  hashCanonical,
  randomId,
  signStandardWebhook,
} from "../crypto";
import { safeJsonParse } from "../analytics";
import type { AuthProps, Env, EventSubscriptionRow } from "../types";

const MAX_WEBHOOK_BYTES = 262_144; // 256 KiB per MCP Events 2026-07-28
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CONSECUTIVE_FAILURES = 10;

export interface McpEventDefinition {
  name: string;
  description: string;
  delivery: string[];
  supportedModes: string[];
  inputSchema: Record<string, unknown>;
  payloadSchema: Record<string, unknown>;
}

export const MCP_EVENTS_CATALOG: McpEventDefinition[] = [
  {
    name: "garmin.workout.completed",
    description:
      "Fired when a new Garmin workout/activity of any sport type is synced for this user. Use this to wake a subscribed agent to review the workout, inspect splits/HR zones, check coach memory, and proactively give training & recovery advice.",
    delivery: ["webhook"],
    supportedModes: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        sport_type: {
          type: "string",
          description: "Optional exact Garmin sport_type filter (e.g. 'running', 'cycling', 'strength_training')",
        },
        parent_sport_type: {
          type: "string",
          description:
            "Optional broad sport category filter ('running', 'cycling', 'swimming', 'fitness_equipment', 'hiking_walking', 'racket_sports', 'team_sports', 'winter_sports', 'water_sports', 'other')",
        },
        min_duration_min: {
          type: "number",
          description: "Optional minimum activity duration in minutes to trigger this event",
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        activity_id: { type: "string" },
        name: { type: ["string", "null"] },
        sport_type: { type: "string" },
        parent_sport_type: { type: ["string", "null"] },
        start_time_local: { type: ["string", "null"] },
        distance_km: { type: ["number", "null"] },
        duration_min: { type: ["number", "null"] },
        pace_or_speed: { type: ["string", "null"] },
        avg_hr: { type: ["number", "null"] },
        max_hr: { type: ["number", "null"] },
        aerobic_te: { type: ["number", "null"] },
        anaerobic_te: { type: ["number", "null"] },
        training_load: { type: ["number", "null"] },
        calories: { type: ["number", "null"] },
      },
      required: ["activity_id", "sport_type"],
    },
  },
  {
    name: "garmin.daily_readiness.ready",
    description:
      "Fired once per morning when today's Garmin sleep and HRV/recovery metrics finish syncing for this user.",
    delivery: ["webhook"],
    supportedModes: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        date: { type: "string" },
        sleep_score: { type: ["integer", "null"] },
        sleep_hours: { type: ["number", "null"] },
        hrv_last_night_ms: { type: ["number", "null"] },
        hrv_status: { type: ["string", "null"] },
        resting_hr: { type: ["integer", "null"] },
        body_battery_high: { type: ["integer", "null"] },
        training_readiness_score: { type: ["integer", "null"] },
        training_readiness_level: { type: ["string", "null"] },
        acwr_ratio: { type: ["number", "null"] },
      },
      required: ["date"],
    },
  },
  {
    name: "garmin.training_alert.triggered",
    description:
      "Fired when automated analytics detect a training or recovery anomaly (3-day HRV drop, ACWR > 1.5 overload, resting HR spike, or gear mileage >= 90%) for this user.",
    delivery: ["webhook"],
    supportedModes: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        alert_type: {
          type: "string",
          enum: [
            "hrv_sustained_drop",
            "high_acwr_overload",
            "resting_hr_spike",
            "gear_mileage_warning",
          ],
        },
        severity: {
          type: "string",
          enum: ["warning", "high"],
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        alert_type: { type: "string" },
        severity: { type: "string" },
        summary: { type: "string" },
        metrics: { type: "object" },
      },
      required: ["alert_type", "severity", "summary"],
    },
  },
  {
    name: "garmin.sync.attention_required",
    description:
      "Fired when this user's Garmin connection needs attention: login token expired (auth_expired), 3+ consecutive sync failures (repeated_errors), or no successful sync for over 6 hours (sync_stalled). Capped at once per reason per 24 hours. Tell the user to re-bind or check sync status using rebind_url.",
    delivery: ["webhook"],
    supportedModes: ["webhook"],
    inputSchema: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          enum: ["auth_expired", "repeated_errors", "sync_stalled"],
          description: "Optional filter: only receive specific sync attention reasons",
        },
      },
      additionalProperties: false,
    },
    payloadSchema: {
      type: "object",
      properties: {
        reason: { type: "string", enum: ["auth_expired", "repeated_errors", "sync_stalled"] },
        severity: { type: "string", enum: ["warning", "high"] },
        summary: { type: "string" },
        last_error: { type: ["string", "null"] },
        last_sync_at: { type: ["string", "null"] },
        hours_since_sync: { type: ["number", "null"] },
        rebind_url: { type: "string" },
        portal_url: { type: "string" },
      },
      required: ["reason", "severity", "summary", "rebind_url"],
    },
  },
];

const CATALOG_NAMES = new Set(MCP_EVENTS_CATALOG.map((e) => e.name));

const SubscribeParamsSchema = z
  .object({
    name: z.string().min(1),
    arguments: z
      .record(z.unknown())
      .nullish()
      .transform((v) => v ?? {}),
    delivery: z
      .object({
        type: z.string().optional(),
        mode: z.string().optional(),
        url: z.string().url().optional(),
        webhookUrl: z.string().url().optional(),
        callbackUrl: z.string().url().optional(),
        secret: z.string().min(8).optional(),
      })
      .optional(),
    callbackUrl: z.string().url().optional(),
    webhookUrl: z.string().url().optional(),
    secret: z.string().min(8).optional(),
    ttlMs: z.number().int().positive().nullish(),
    cursor: z.string().nullish(),
  })
  .refine(
    (v) => {
      const url =
        v.delivery?.url ??
        v.delivery?.webhookUrl ??
        v.delivery?.callbackUrl ??
        v.callbackUrl ??
        v.webhookUrl;
      const sec = v.delivery?.secret ?? v.secret;
      return Boolean(url && sec);
    },
    { message: "Webhook callback URL and signing secret are required" },
  );

const UnsubscribeParamsSchema = z.object({
  name: z.string().optional(),
  arguments: z
    .record(z.unknown())
    .nullish()
    .transform((v) => v ?? {}),
  delivery: z
    .object({
      url: z.string().url().optional(),
      webhookUrl: z.string().url().optional(),
      callbackUrl: z.string().url().optional(),
    })
    .optional(),
  callbackUrl: z.string().url().optional(),
  id: z.string().optional(),
  subscriptionId: z.string().optional(),
});

export class McpEventsRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message);
  }
}

export function validateCallbackUrl(rawUrl: string, allowLocal: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new McpEventsRpcError(-32602, "Invalid webhook callback URL");
  }
  if (parsed.username || parsed.password) {
    throw new McpEventsRpcError(-32602, "Webhook URL must not contain credentials");
  }
  if (!allowLocal && parsed.protocol !== "https:") {
    throw new McpEventsRpcError(-32602, "Webhook callback URL must use https://");
  }
  if (allowLocal && parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new McpEventsRpcError(-32602, "Webhook callback URL must use http:// or https://");
  }
  if (!allowLocal) {
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const ipv6 = host.includes(":");
    const ipv6Blocked = ipv6 && isForbiddenIpv6(host);
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      ipv6Blocked ||
      isPrivateIpv4(host) ||
      isNonPublicIpv4(host)
    ) {
      throw new McpEventsRpcError(-32602, "Webhook callback URL targets a forbidden private/local host");
    }
  }
  return parsed;
}

function isForbiddenIpv6(host: string): boolean {
  let value = host.toLowerCase();
  if (value.includes(".")) {
    const tail = /(?:^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(value);
    if (!tail) return false;
    const octets = tail[1]!.split(".").map(Number);
    if (octets.some((octet) => octet > 255)) return false;
    value = `${value.slice(0, -tail[1]!.length)}${((octets[0]! << 8) | octets[1]!).toString(16)}:${((octets[2]! << 8) | octets[3]!).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return true;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 1 ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return true;
  const numbers = groups.map((group) => Number.parseInt(group, 16));
  if (numbers.every((group) => group === 0) || numbers.slice(0, 7).every((group) => group === 0) && numbers[7] === 1) return true;
  if ((numbers[0]! & 0xfe00) === 0xfc00 || (numbers[0]! & 0xffc0) === 0xfe80 || (numbers[0]! & 0xffc0) === 0xfec0 || numbers[0]! >= 0xff00) return true;
  if (numbers[0] === 0x0100 && numbers.slice(1, 4).every((group) => group === 0)) return true;
  if (numbers[0] === 0x0064 && numbers[1] === 0xff9b && numbers[2] === 1) return true;
  if (numbers[0] === 0x3fff && (numbers[1]! & 0xf000) === 0) return true;
  if (numbers[0] === 0x2001 && (numbers[1] === 0 || numbers[1] === 0x0db8)) return true;
  if (numbers[0] === 0x2002) {
    const embeddedIpv4 = `${numbers[1]! >> 8}.${numbers[1]! & 255}.${numbers[2]! >> 8}.${numbers[2]! & 255}`;
    if (isPrivateIpv4(embeddedIpv4) || isNonPublicIpv4(embeddedIpv4)) return true;
  }
  const mapped = numbers.slice(0, 5).every((group) => group === 0) && numbers[5] === 0xffff;
  const translated = numbers.slice(0, 4).every((group) => group === 0) && numbers[4] === 0xffff && numbers[5] === 0;
  const compatible = numbers.slice(0, 6).every((group) => group === 0);
  const nat64 = numbers[0] === 0x0064 && numbers[1] === 0xff9b && numbers.slice(2, 6).every((group) => group === 0);
  if (mapped || translated || compatible || nat64) {
    const ipv4 = `${numbers[6]! >> 8}.${numbers[6]! & 255}.${numbers[7]! >> 8}.${numbers[7]! & 255}`;
    return isPrivateIpv4(ipv4) || isNonPublicIpv4(ipv4);
  }
  return false;
}

function isNonPublicIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m || m.slice(1).some((part) => Number(part) > 255)) return false;
  const first = Number(m[1]);
  const second = Number(m[2]);
  const third = Number(m[3]);
  const fourth = Number(m[4]);
  return (first === 192 && second === 0 && third === 0 && fourth !== 9 && fourth !== 10) ||
    (first === 192 && second === 0 && third === 2) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224;
}

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

async function postWebhook(
  env: Env,
  url: string,
  headers: Record<string, string>,
  body: string,
  fetchImpl?: typeof fetch,
): Promise<{ status: number; ok: boolean; body: string }> {
  const callback = validateCallbackUrl(url, env.ALLOW_LOCAL_WEBHOOKS === "true");
  callback.hash = "";
  if (fetchImpl) {
    const resp = await fetchImpl(callback.href, {
      method: "POST",
      redirect: "manual",
      headers,
      body,
    });
    const text = await resp.text().catch(() => "");
    return { status: resp.status, ok: resp.ok, body: text };
  }

  const baseUrl = env.SYNC_AUTH_URL?.replace(/\/+$/, "");
  if (!baseUrl) throw new Error("Webhook egress relay is not configured");
  const path = "/auth/webhook";
  const relayBody = JSON.stringify({
    url: callback.href,
    headers,
    body,
    allow_local: env.ALLOW_LOCAL_WEBHOOKS === "true",
  });
  const signedHeaders = await buildSignedIngestHeaders(
    env.INGEST_SECRET,
    "POST",
    path,
    relayBody,
  );
  const relayResponse = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: signedHeaders,
    body: relayBody,
  });
  if (relayResponse.status >= 300 && relayResponse.status < 400) {
    throw new Error(`Webhook egress relay received disallowed redirect HTTP ${relayResponse.status}`);
  }
  const relayText = await relayResponse.text().catch(() => "");
  if (!relayResponse.ok) {
    throw new Error(`Webhook egress relay failed (HTTP ${relayResponse.status})`);
  }
  let result: { status?: unknown; ok?: unknown; body?: unknown };
  try {
    result = JSON.parse(relayText) as typeof result;
  } catch {
    throw new Error("Webhook egress relay returned invalid JSON");
  }
  if (typeof result.status !== "number" || typeof result.ok !== "boolean") {
    throw new Error("Webhook egress relay returned an invalid response");
  }
  return {
    status: result.status,
    ok: result.ok,
    body: typeof result.body === "string" ? result.body : "",
  };
}

async function sendVerificationChallenge(
  env: Env,
  callbackUrl: string,
  secret: string,
  subscriptionId: string,
  fetchImpl?: typeof fetch,
): Promise<void> {
  const challenge = randomId("chal");
  const webhookId = randomId("msg_verify");
  const webhookTimestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ type: "verification", challenge });
  const signature = await signStandardWebhook(secret, webhookId, webhookTimestamp, rawBody);

  let resp: { status: number; ok: boolean; body: string };
  try {
    resp = await postWebhook(
      env,
      callbackUrl,
      {
        "Content-Type": "application/json",
        "webhook-id": webhookId,
        "webhook-timestamp": webhookTimestamp,
        "webhook-signature": signature,
        "X-MCP-Subscription-Id": subscriptionId,
      },
      rawBody,
      fetchImpl,
    );
  } catch (err) {
    throw new McpEventsRpcError(
      -32015,
      `Webhook verification challenge network failure: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (resp.status >= 300 && resp.status < 400) {
    throw new McpEventsRpcError(
      -32015,
      `Webhook verification challenge received disallowed redirect HTTP ${resp.status}`,
    );
  }

  if (!resp.ok) {
    console.error("[mcp] challenge failed", {
      url: callbackUrl,
      status: resp.status,
      body: resp.body.slice(0, 300),
    });
    throw new McpEventsRpcError(
      -32015,
      `Webhook verification challenge rejected with HTTP ${resp.status}`,
    );
  }

  let body: { challenge?: unknown };
  try {
    body = JSON.parse(resp.body) as { challenge?: unknown };
  } catch {
    throw new McpEventsRpcError(-32015, "Webhook verification response was not valid JSON");
  }

  if (body?.challenge !== challenge) {
    console.error("[mcp] challenge mismatch", { expected: challenge, got: body?.challenge });
    throw new McpEventsRpcError(-32015, "Webhook verification challenge mismatch");
  }
}

export function handleEventsList(_params?: unknown) {
  return {
    resultType: "complete",
    ttlMs: 3_600_000,
    cacheScope: "public",
    events: MCP_EVENTS_CATALOG,
  };
}

export async function handleEventsSubscribe(
  env: Env,
  auth: AuthProps,
  rawParams: unknown,
  fetchImpl?: typeof fetch,
) {
  const parsed = SubscribeParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    throw new McpEventsRpcError(-32602, "Invalid events/subscribe params", parsed.error.flatten());
  }
  const { name, arguments: argsObj, delivery, callbackUrl, webhookUrl, secret, ttlMs } = parsed.data;
  const resolvedUrl = (delivery?.url ??
    delivery?.webhookUrl ??
    delivery?.callbackUrl ??
    callbackUrl ??
    webhookUrl)!;
  const resolvedSecret = (delivery?.secret ?? secret)!;

  if (!CATALOG_NAMES.has(name)) {
    throw new McpEventsRpcError(-32602, `Unknown event name: ${name}`);
  }

  const allowLocal = env.ALLOW_LOCAL_WEBHOOKS === "true";
  validateCallbackUrl(resolvedUrl, allowLocal);

  const argumentsJson = canonicalJson(argsObj);
  const argumentsHash = await hashCanonical(argsObj);

  const existing = await env.DB.prepare(
    `SELECT * FROM mcp_event_subscriptions
     WHERE user_id = ? AND event_name = ? AND arguments_hash = ? AND callback_url = ?`,
  )
    .bind(auth.userId, name, argumentsHash, resolvedUrl)
    .first<EventSubscriptionRow>();

  const subscriptionId = existing?.subscription_id ?? randomId("sub");
  const isLeaseRefresh =
    existing !== null &&
    existing.status === "active" &&
    existing.signing_secret === resolvedSecret;

  if (!isLeaseRefresh) {
    await sendVerificationChallenge(env, resolvedUrl, resolvedSecret, subscriptionId, fetchImpl);
  }

  const effectiveTtl = Math.min(MAX_TTL_MS, Math.max(60_000, ttlMs ?? DEFAULT_TTL_MS));
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + effectiveTtl).toISOString();

  const latestEvent = await env.DB.prepare(
    "SELECT seq FROM mcp_events_log WHERE user_id = ? AND event_name = ? ORDER BY seq DESC LIMIT 1",
  )
    .bind(auth.userId, name)
    .first<{ seq: number }>();
  const currentCursor = latestEvent ? String(latestEvent.seq) : "0";

  await env.DB.prepare(
    `INSERT INTO mcp_event_subscriptions (
      subscription_id, user_id, event_name, arguments_json, arguments_hash,
      callback_url, signing_secret, client_id,
      expires_at, last_cursor, status, consecutive_failures, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)
    ON CONFLICT(user_id, event_name, arguments_hash, callback_url) DO UPDATE SET
      signing_secret = excluded.signing_secret,
      expires_at = excluded.expires_at,
      status = 'active',
      consecutive_failures = 0,
      updated_at = excluded.updated_at`,
  )
    .bind(
      subscriptionId,
      auth.userId,
      name,
      argumentsJson,
      argumentsHash,
      resolvedUrl,
      resolvedSecret,
      auth.clientId ?? null,
      expiresAt,
      currentCursor,
      nowIso,
      nowIso,
    )
    .run();

  return {
    resultType: "complete",
    id: subscriptionId,
    subscriptionId,
    refreshBefore: expiresAt,
    cursor: currentCursor,
    truncated: false,
  };
}

export async function handleEventsUnsubscribe(env: Env, auth: AuthProps, rawParams: unknown) {
  const parsed = UnsubscribeParamsSchema.safeParse(rawParams);
  if (!parsed.success) {
    throw new McpEventsRpcError(-32602, "Invalid events/unsubscribe params", parsed.error.flatten());
  }
  const { name, arguments: argsObj, delivery, callbackUrl, id, subscriptionId } = parsed.data;
  const resolvedSubId = subscriptionId ?? id;
  const resolvedUrl = delivery?.url ?? delivery?.webhookUrl ?? delivery?.callbackUrl ?? callbackUrl;
  const nowIso = new Date().toISOString();

  if (resolvedSubId) {
    await env.DB.prepare(
      "UPDATE mcp_event_subscriptions SET status = 'revoked', updated_at = ? WHERE subscription_id = ? AND user_id = ?",
    )
      .bind(nowIso, resolvedSubId, auth.userId)
      .run();
    return { resultType: "complete" };
  }

  if (!name || !resolvedUrl) {
    throw new McpEventsRpcError(
      -32602,
      "events/unsubscribe requires either subscriptionId or (name + delivery.url / callbackUrl)",
    );
  }

  const argumentsHash = await hashCanonical(argsObj);
  await env.DB.prepare(
    `UPDATE mcp_event_subscriptions
     SET status = 'revoked', updated_at = ?
     WHERE user_id = ? AND event_name = ? AND arguments_hash = ? AND callback_url = ?`,
  )
    .bind(nowIso, auth.userId, name, argumentsHash, resolvedUrl)
    .run();

  return { resultType: "complete" };
}

export function matchesEventFilters(
  eventName: string,
  filters: Record<string, unknown>,
  data: Record<string, unknown>,
): boolean {
  if (eventName === "garmin.workout.completed") {
    if (
      typeof filters.sport_type === "string" &&
      String(data.sport_type ?? "").toLowerCase() !== filters.sport_type.toLowerCase()
    ) {
      return false;
    }
    if (
      typeof filters.parent_sport_type === "string" &&
      String(data.parent_sport_type ?? "").toLowerCase() !== filters.parent_sport_type.toLowerCase()
    ) {
      return false;
    }
    if (
      typeof filters.min_duration_min === "number" &&
      (typeof data.duration_min !== "number" || data.duration_min < filters.min_duration_min)
    ) {
      return false;
    }
  }

  if (eventName === "garmin.training_alert.triggered") {
    if (
      typeof filters.alert_type === "string" &&
      String(data.alert_type ?? "") !== filters.alert_type
    ) {
      return false;
    }
    if (
      typeof filters.severity === "string" &&
      String(data.severity ?? "") !== filters.severity
    ) {
      return false;
    }
  }

  if (
    eventName === "garmin.sync.attention_required" &&
    typeof filters.reason === "string" &&
    String(data.reason ?? "") !== filters.reason
  ) {
    return false;
  }

  return true;
}

export async function emitMcpEvent(
  env: Env,
  userId: string,
  eventName: string,
  dedupKey: string,
  data: Record<string, unknown>,
  fetchImpl?: typeof fetch,
): Promise<{ emitted: boolean; eventId?: string; delivered: number; failed: number }> {
  const nowIso = new Date().toISOString();
  const eventId = randomId("evt");
  const payloadObj = { eventId, name: eventName, timestamp: nowIso, data, cursor: "9223372036854775807" as string | null };
  if (new TextEncoder().encode(JSON.stringify(payloadObj)).byteLength > MAX_WEBHOOK_BYTES) {
    throw new Error(`MCP Event payload for ${eventName} exceeds 256 KiB limit`);
  }

  const existing = await env.DB.prepare(
    "SELECT event_id FROM mcp_events_log WHERE user_id = ? AND dedup_key = ?",
  )
    .bind(userId, dedupKey)
    .first<{ event_id: string }>();
  if (existing) {
    return { emitted: false, delivered: 0, failed: 0 };
  }

  const insertRes = await env.DB.prepare(
    `INSERT OR IGNORE INTO mcp_events_log (user_id, event_id, event_name, dedup_key, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(userId, eventId, eventName, dedupKey, JSON.stringify(data), nowIso)
    .run();

  if ((insertRes.meta.changes ?? 0) === 0) {
    return { emitted: false, delivered: 0, failed: 0 };
  }

  const seqRow = await env.DB.prepare("SELECT seq FROM mcp_events_log WHERE event_id = ?")
    .bind(eventId)
    .first<{ seq: number }>();
  const cursor = seqRow ? String(seqRow.seq) : null;

  const subsRes = await env.DB.prepare(
    `SELECT * FROM mcp_event_subscriptions
     WHERE user_id = ? AND event_name = ? AND status = 'active'
       AND (expires_at IS NULL OR expires_at > ?)`,
  )
    .bind(userId, eventName, nowIso)
    .all<EventSubscriptionRow>();

  payloadObj.cursor = cursor;
  const rawBody = JSON.stringify(payloadObj);

  let delivered = 0;
  let failed = 0;
  const allowLocal = env.ALLOW_LOCAL_WEBHOOKS === "true";

  for (const sub of subsRes.results ?? []) {
    const filters = safeJsonParse<Record<string, unknown>>(sub.arguments_json, {});
    if (!matchesEventFilters(eventName, filters, data)) {
      continue;
    }

    try {
      validateCallbackUrl(sub.callback_url, allowLocal);
      const webhookTimestamp = String(Math.floor(Date.now() / 1000));
      const signature = await signStandardWebhook(
        sub.signing_secret,
        eventId,
        webhookTimestamp,
        rawBody,
      );

      const resp = await postWebhook(
        env,
        sub.callback_url,
        {
          "Content-Type": "application/json",
          "webhook-id": eventId,
          "webhook-timestamp": webhookTimestamp,
          "webhook-signature": signature,
          "X-MCP-Subscription-Id": sub.subscription_id,
        },
        rawBody,
        fetchImpl,
      );

      if (resp.ok) {
        delivered += 1;
        console.log("[mcp] webhook delivered", {
          userId,
          eventId,
          eventName,
          subscriptionId: sub.subscription_id,
          status: resp.status,
        });
        await env.DB.prepare(
          `UPDATE mcp_event_subscriptions
           SET consecutive_failures = 0, last_cursor = ?, updated_at = ?
           WHERE subscription_id = ?`,
        )
          .bind(cursor, nowIso, sub.subscription_id)
          .run();
      } else {
        failed += 1;
        console.error("[mcp] webhook rejected", {
          userId,
          eventId,
          eventName,
          subscriptionId: sub.subscription_id,
          status: resp.status,
          body: resp.body.slice(0, 500),
        });
        const nextFail = sub.consecutive_failures + 1;
        const nextStatus = nextFail >= MAX_CONSECUTIVE_FAILURES ? "failed" : "active";
        await env.DB.prepare(
          `UPDATE mcp_event_subscriptions
           SET consecutive_failures = ?, status = ?, updated_at = ?
           WHERE subscription_id = ?`,
        )
          .bind(nextFail, nextStatus, nowIso, sub.subscription_id)
          .run();
      }
    } catch (err) {
      failed += 1;
      console.error("[mcp] webhook exception", {
        userId,
        eventId,
        eventName,
        subscriptionId: sub.subscription_id,
        error: err instanceof Error ? err.message : String(err),
      });
      const nextFail = sub.consecutive_failures + 1;
      const nextStatus = nextFail >= MAX_CONSECUTIVE_FAILURES ? "failed" : "active";
      await env.DB.prepare(
        `UPDATE mcp_event_subscriptions
         SET consecutive_failures = ?, status = ?, updated_at = ?
         WHERE subscription_id = ?`,
      )
        .bind(nextFail, nextStatus, nowIso, sub.subscription_id)
        .run();
    }
  }

  return { emitted: true, eventId, delivered, failed };
}

export async function redeliverEventById(
  env: Env,
  eventId: string,
  fetchImpl?: typeof fetch,
): Promise<{
  found: boolean;
  attempts: Array<{
    subscriptionId: string;
    status: number | null;
    ok: boolean;
    body?: string;
    error?: string;
  }>;
}> {
  const row = await env.DB.prepare(
    "SELECT seq, user_id, event_id, event_name, payload_json, created_at FROM mcp_events_log WHERE event_id = ?",
  )
    .bind(eventId)
    .first<{
      seq: number;
      user_id: string;
      event_id: string;
      event_name: string;
      payload_json: string;
      created_at: string;
    }>();
  if (!row) return { found: false, attempts: [] };

  const data = safeJsonParse<Record<string, unknown>>(row.payload_json, {});
  const nowIso = new Date().toISOString();
  const subsRes = await env.DB.prepare(
    `SELECT * FROM mcp_event_subscriptions
     WHERE user_id = ? AND event_name = ? AND status = 'active'
       AND (expires_at IS NULL OR expires_at > ?)`,
  )
    .bind(row.user_id, row.event_name, nowIso)
    .all<EventSubscriptionRow>();

  const payloadObj = {
    eventId: row.event_id,
    name: row.event_name,
    timestamp: row.created_at,
    data,
    cursor: String(row.seq),
  };
  const rawBody = JSON.stringify(payloadObj);
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) {
    throw new Error(`MCP Event payload for ${row.event_name} exceeds 256 KiB limit`);
  }
  const attempts: Array<{
    subscriptionId: string;
    status: number | null;
    ok: boolean;
    body?: string;
    error?: string;
  }> = [];

  for (const sub of subsRes.results ?? []) {
    try {
      validateCallbackUrl(sub.callback_url, env.ALLOW_LOCAL_WEBHOOKS === "true");
    } catch (err) {
      attempts.push({ subscriptionId: sub.subscription_id, status: null, ok: false, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const filters = safeJsonParse<Record<string, unknown>>(sub.arguments_json, {});
    if (!matchesEventFilters(row.event_name, filters, data)) continue;
    try {
      const webhookTimestamp = String(Math.floor(Date.now() / 1000));
      const signature = await signStandardWebhook(
        sub.signing_secret,
        row.event_id,
        webhookTimestamp,
        rawBody,
      );
      const resp = await postWebhook(
        env,
        sub.callback_url,
        {
          "Content-Type": "application/json",
          "webhook-id": row.event_id,
          "webhook-timestamp": webhookTimestamp,
          "webhook-signature": signature,
          "X-MCP-Subscription-Id": sub.subscription_id,
        },
        rawBody,
        fetchImpl,
      );
      attempts.push({
        subscriptionId: sub.subscription_id,
        status: resp.status,
        ok: resp.ok,
        body: resp.body.slice(0, 500),
      });
      if (resp.ok) {
        await env.DB.prepare(
          "UPDATE mcp_event_subscriptions SET consecutive_failures = 0, last_cursor = ?, updated_at = ? WHERE subscription_id = ?",
        )
          .bind(String(row.seq), nowIso, sub.subscription_id)
          .run();
      }
    } catch (err) {
      attempts.push({
        subscriptionId: sub.subscription_id,
        status: null,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { found: true, attempts };
}

export async function purgeExpiredSubscriptions(db: D1Database): Promise<number> {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      "UPDATE mcp_event_subscriptions SET status = 'revoked', updated_at = ? WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?",
    )
    .bind(nowIso, nowIso)
    .run();
  return res.meta.changes ?? 0;
}
