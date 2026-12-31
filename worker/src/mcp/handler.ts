import {
  handleEventsList,
  handleEventsSubscribe,
  handleEventsUnsubscribe,
  McpEventsRpcError,
} from "../events/mcp-events";
import {
  enqueueSyncRequest,
  getActivityDetail,
  getBodyAndGear,
  getCoachMemory,
  getDailyReadiness,
  getLocalDateString,
  getSleepAndHrvTrends,
  getSyncStatus,
  getTrainingLoadTrends,
  listActivities,
  saveCoachNote,
  updateCoachNoteStatus,
} from "../repository";
import { getUserById } from "../users";
import type { AuthProps, Env } from "../types";

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
]);
const LATEST_PROTOCOL_VERSION = "2026-07-28";

const SERVER_INSTRUCTIONS = `You are connected to the user's personal Garmin China (garmin.cn) fitness & wellness dataset across all sport types (running, cycling, swimming, strength, hiking, racket sports, etc.), backed by a persistent AI Coach Memory store.
Best practices when coaching the user:
1. Always combine workout data (get_activity_detail / list_activities) with recovery context (get_daily_readiness / get_training_load_trends) and long-term coaching context (get_coach_memory) before giving training or recovery recommendations.
2. When you learn important persistent facts (race goals, injuries/soreness, weekly plans, training preferences) or finish an important post-workout/weekly review, save a concise structured entry with save_coach_note so future conversations and autonomous agents maintain continuity.
3. Mark resolved injuries or completed goals using update_coach_note_status.
4. For proactive automation in MCP-Events-capable agents, subscribe to garmin.workout.completed, garmin.daily_readiness.ready, garmin.training_alert.triggered, and garmin.sync.attention_required via MCP Events. On garmin.sync.attention_required, notify the user promptly with rebind_url so they can re-bind Garmin or check sync status.`;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    idempotentHint?: boolean;
    destructiveHint?: boolean;
  };
}

const TOOLS: ToolDefinition[] = [
  {
    name: "get_daily_readiness",
    description:
      "Get sleep score & stages, overnight HRV vs baseline, resting heart rate, Body Battery, stress, training readiness, ACWR, and daily steps for a specific date (defaults to today in Asia/Shanghai).",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description: "Optional YYYY-MM-DD local date. Defaults to today.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_activities",
    description:
      "List recorded Garmin workouts across all sport types (running, cycling, swimming, strength, hiking, badminton, yoga, etc.) with normalized distance, duration, pace/speed, HR, power, training effect, load, and RPE.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "Start date (YYYY-MM-DD inclusive)" },
        end_date: { type: "string", description: "End date (YYYY-MM-DD inclusive)" },
        sport_type: {
          type: "string",
          description: "Exact Garmin sport key (e.g. 'running', 'strength_training', 'cycling')",
        },
        parent_sport_type: {
          type: "string",
          description:
            "Broad sport category ('running', 'cycling', 'swimming', 'fitness_equipment', 'hiking_walking', 'racket_sports', 'team_sports', 'winter_sports', 'water_sports', 'other')",
        },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_activity_detail",
    description:
      "Deep breakdown of a single workout: lap/km splits, computed aerobic decoupling (cardiac drift), HR zone distribution, power zones, strength exercise sets/reps/weights, sport-specific dynamics (GCT, cadence, SWOLF, TSS), weather, and gear used.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        activity_id: { type: "string", description: "Garmin activity ID" },
        include_splits: { type: "boolean", default: true },
        include_hr_zones: { type: "boolean", default: true },
        include_exercise_sets: { type: "boolean", default: true },
      },
      required: ["activity_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_training_load_trends",
    description:
      "Aggregate multi-sport training volume, load breakdown by sport, acute:chronic workload ratio (ACWR) & overload assessment, and 80/20 heart-rate zone polarization over 7-365 days.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 7, maximum: 365, default: 28 },
        sport_type: {
          type: "string",
          description: "Optional filter by sport_type or parent_sport_type",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_sleep_and_hrv_trends",
    description:
      "Analyze multi-day recovery trends: sleep duration & scores, overnight HRV trajectory, resting HR drift, Body Battery, stress, and training readiness over 3-365 days.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 3, maximum: 365, default: 14 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_body_and_gear",
    description:
      "Get weight/body composition history, latest VO2max (running/cycling), endurance & hill scores, lactate threshold, and gear (shoes/bikes) mileage & replacement warnings.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 7, maximum: 365, default: 60 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_coach_memory",
    description:
      "Read persistent AI Coach long-term memory entries: active training goals, injury/pain notes, weekly plans, training preferences, and past workout/weekly review takeaways.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: [
            "goal",
            "injury",
            "plan",
            "workout_review",
            "preference",
            "observation",
            "weekly_review",
          ],
        },
        status: {
          type: "string",
          enum: ["active", "resolved", "archived"],
          default: "active",
        },
        sport_type: { type: "string" },
        query: { type: "string", description: "Keyword search across title, content, tags" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "save_coach_note",
    description:
      "Save or update a structured entry in the user's persistent AI Coach long-term memory (e.g. a race goal, injury feedback, workout review takeaway, or weekly training plan adjustment).",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional existing note ID to update in place" },
        date: { type: "string", description: "YYYY-MM-DD date (defaults to today)" },
        category: {
          type: "string",
          enum: [
            "goal",
            "injury",
            "plan",
            "workout_review",
            "preference",
            "observation",
            "weekly_review",
          ],
        },
        sport_type: { type: "string" },
        activity_id: { type: "string" },
        title: { type: "string", minLength: 1 },
        content: { type: "string", minLength: 1 },
        action_items: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        created_by: { type: "string", description: "Client/agent identifier (e.g. 'agent', 'chatgpt-dot', 'gemini')" },
      },
      required: ["category", "title", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "update_coach_note_status",
    description:
      "Update the lifecycle status of an existing AI Coach memory note (e.g. mark an injury 'resolved' or an old plan 'archived').",
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["active", "resolved", "archived"] },
      },
      required: ["id", "status"],
      additionalProperties: false,
    },
  },
  {
    name: "sync_garmin_now",
    description:
      "Queue an immediate incremental sync from Garmin Connect on the background syncer daemon (typically completes within ~30-60 seconds). Useful right after finishing a workout.",
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        lookback_days: {
          type: "integer",
          minimum: 1,
          maximum: 14,
          default: 2,
          description: "How many recent days of daily metrics to refresh",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_sync_status",
    description:
      "Check Garmin CN syncer health, token status, last sync time, stored record counts, and active MCP Event subscriptions.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const PROMPTS = [
  {
    name: "post_workout_review",
    description:
      "Structured post-workout coaching analysis covering execution, cardiac drift, cumulative load, injury/goal context, and recovery actions.",
    arguments: [
      {
        name: "activity_id",
        description: "Garmin activity ID (if omitted, reviews the most recent workout)",
        required: false,
      },
    ],
  },
  {
    name: "morning_readiness_briefing",
    description:
      "Morning readiness check combining sleep, HRV vs baseline, resting HR, Body Battery, ACWR, and active coach memory to prescribe today's optimal training intensity.",
    arguments: [
      {
        name: "date",
        description: "Optional YYYY-MM-DD date (defaults to today)",
        required: false,
      },
    ],
  },
  {
    name: "weekly_training_report",
    description:
      "Comprehensive 7-day vs 28-day multi-sport training review with polarization check, overload risk, progress toward goals, and next week's adjustments.",
    arguments: [],
  },
];

function jsonRpcSuccess(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: unknown,
) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function toolResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

async function executeTool(
  env: Env,
  auth: AuthProps,
  name: string,
  args: Record<string, unknown>,
) {
  const userId = auth.userId || "owner";
  const userRow = await getUserById(env.DB, userId);
  const tz = userRow?.timezone || env.TIMEZONE || "Asia/Shanghai";
  const today = getLocalDateString(tz);

  switch (name) {
    case "get_daily_readiness": {
      const dateStr = typeof args.date === "string" && args.date ? args.date : today;
      return toolResult(await getDailyReadiness(env.DB, userId, dateStr));
    }
    case "list_activities": {
      return toolResult({
        activities: await listActivities(env.DB, userId, {
          start_date: typeof args.start_date === "string" ? args.start_date : undefined,
          end_date: typeof args.end_date === "string" ? args.end_date : undefined,
          sport_type: typeof args.sport_type === "string" ? args.sport_type : undefined,
          parent_sport_type:
            typeof args.parent_sport_type === "string" ? args.parent_sport_type : undefined,
          limit: typeof args.limit === "number" ? args.limit : 20,
        }),
      });
    }
    case "get_activity_detail": {
      const activityId = String(args.activity_id ?? "").trim();
      if (!activityId) {
        return toolResult({ error: "activity_id is required" }, true);
      }
      return toolResult(
        await getActivityDetail(env.DB, userId, activityId, {
          include_splits: args.include_splits !== false,
          include_hr_zones: args.include_hr_zones !== false,
          include_exercise_sets: args.include_exercise_sets !== false,
        }),
      );
    }
    case "get_training_load_trends": {
      const days = typeof args.days === "number" ? args.days : 28;
      const sportType = typeof args.sport_type === "string" ? args.sport_type : undefined;
      return toolResult(await getTrainingLoadTrends(env.DB, userId, days, sportType));
    }
    case "get_sleep_and_hrv_trends": {
      const days = typeof args.days === "number" ? args.days : 14;
      return toolResult(await getSleepAndHrvTrends(env.DB, userId, days));
    }
    case "get_body_and_gear": {
      const days = typeof args.days === "number" ? args.days : 60;
      return toolResult(await getBodyAndGear(env.DB, userId, days));
    }
    case "get_coach_memory": {
      return toolResult({
        notes: await getCoachMemory(env.DB, userId, {
          category: typeof args.category === "string" ? args.category : undefined,
          status: typeof args.status === "string" ? args.status : "active",
          sport_type: typeof args.sport_type === "string" ? args.sport_type : undefined,
          query: typeof args.query === "string" ? args.query : undefined,
          limit: typeof args.limit === "number" ? args.limit : 20,
        }),
      });
    }
    case "save_coach_note": {
      const category = String(args.category ?? "");
      const title = String(args.title ?? "").trim();
      const content = String(args.content ?? "").trim();
      const allowedCategories = [
        "goal", "injury", "plan", "workout_review",
        "preference", "observation", "weekly_review",
      ];
      if (!allowedCategories.includes(category) || !title || !content) {
        return toolResult({ error: "category must be a supported value, and title and content are required" }, true);
      }
      return toolResult(
        await saveCoachNote(env.DB, userId, {
          id: typeof args.id === "string" ? args.id : undefined,
          date: typeof args.date === "string" && args.date ? args.date : today,
          category,
          sport_type: typeof args.sport_type === "string" ? args.sport_type : undefined,
          activity_id: typeof args.activity_id === "string" ? args.activity_id : undefined,
          title,
          content,
          action_items: Array.isArray(args.action_items) ? args.action_items.map(String) : [],
          tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
          created_by:
            typeof args.created_by === "string"
              ? args.created_by
              : auth.clientId || auth.authMethod,
        }),
      );
    }
    case "update_coach_note_status": {
      const id = String(args.id ?? "").trim();
      const status = String(args.status ?? "");
      if (!id || !["active", "resolved", "archived"].includes(status)) {
        return toolResult(
          { error: "Valid id and status (active|resolved|archived) required" },
          true,
        );
      }
      return toolResult(
        await updateCoachNoteStatus(
          env.DB,
          userId,
          id,
          status as "active" | "resolved" | "archived",
        ),
      );
    }
    case "sync_garmin_now": {
      const lookbackDays = typeof args.lookback_days === "number" ? args.lookback_days : 2;
      const req = await enqueueSyncRequest(
        env.DB,
        userId,
        auth.clientId || userId,
        lookbackDays,
        "incremental",
      );
      return toolResult({
        ...req,
        note: "Queued for syncer daemon. Check get_sync_status or list_activities again in ~45-60 seconds.",
      });
    }
    case "get_sync_status": {
      return toolResult(await getSyncStatus(env.DB, userId));
    }
    default:
      throw new McpEventsRpcError(-32601, `Unknown tool: ${name}`);
  }
}

function getPromptMessages(name: string, args: Record<string, string>) {
  switch (name) {
    case "post_workout_review":
      return {
        description: "Post-workout coaching review workflow",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                args.activity_id
                  ? `Review Garmin activity ${args.activity_id}.`
                  : "Find my most recent workout with list_activities(limit=1) and review it.",
                "Steps:",
                "1. Call get_activity_detail for full splits, cardiac drift, HR/power zones, exercise sets, and sport-specific dynamics.",
                "2. Call get_training_load_trends(days=28) and get_daily_readiness() for fatigue/recovery context.",
                "3. Call get_coach_memory() to respect active goals, injuries, and plans.",
                "4. Deliver a concise, actionable review in Chinese: execution quality, intensity/drift diagnosis, recovery window, nutrition/hydration, and next-session suggestion.",
                "5. Persist key takeaways or plan updates via save_coach_note(category='workout_review').",
              ].join("\n"),
            },
          },
        ],
      };
    case "morning_readiness_briefing":
      return {
        description: "Morning readiness & daily training prescription",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Prepare my morning readiness briefing${args.date ? ` for ${args.date}` : ""}.`,
                "Steps:",
                "1. Call get_daily_readiness and get_sleep_and_hrv_trends(days=14).",
                "2. Call get_training_load_trends(days=14) and get_coach_memory().",
                "3. Output a clear recommendation in Chinese: Green (train as planned / intensity ok), Yellow (easy Zone 1-2 or technique/mobility), or Red (rest/recovery), with specific HR caps and recovery priorities.",
              ].join("\n"),
            },
          },
        ],
      };
    case "weekly_training_report":
      return {
        description: "Multi-sport weekly coaching report",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Generate my weekly multi-sport training & health report.",
                "Steps:",
                "1. Call list_activities(limit=30), get_training_load_trends(days=28), get_sleep_and_hrv_trends(days=14), get_body_and_gear(), and get_coach_memory().",
                "2. Analyze volume by sport, ACWR trend, 80/20 HR polarization, recovery trend, gear wear, and progress toward active goals.",
                "3. Give concrete next-week adjustments and save a concise summary with save_coach_note(category='weekly_review').",
              ].join("\n"),
            },
          },
        ],
      };
    default:
      throw new McpEventsRpcError(-32602, `Unknown prompt: ${name}`);
  }
}

export async function dispatchJsonRpcMessage(
  env: Env,
  auth: AuthProps,
  msg: JsonRpcRequest,
  fetchImpl?: typeof fetch,
  protocolVersion: string = LATEST_PROTOCOL_VERSION,
): Promise<Record<string, unknown> | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return jsonRpcError(msg?.id, -32600, "Invalid JSON-RPC 2.0 request");
  }

  const isNotification = msg.id === undefined;
  const params = msg.params ?? {};
  const metaVersion =
    params._meta && typeof params._meta === "object"
      ? (params._meta as Record<string, unknown>)["io.modelcontextprotocol/protocolVersion"]
      : undefined;
  const effectiveVersion =
    typeof metaVersion === "string" ? metaVersion : protocolVersion;
  const isV2026 = effectiveVersion === "2026-07-28";
  const withResultType = <T extends Record<string, unknown>>(obj: T): T & { resultType?: string } =>
    isV2026 ? { resultType: "complete", ...obj } : obj;

  console.log("[mcp] rpc", msg.method, "proto=", effectiveVersion);

  try {
    switch (msg.method) {
      case "server/discover": {
        return jsonRpcSuccess(msg.id, {
          resultType: "complete",
          supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"],
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
            events: {},
          },
          _meta: {
            "io.modelcontextprotocol/serverInfo": {
              name: "garmin-cn-mcp",
              version: "0.1.0",
            },
          },
          instructions: SERVER_INSTRUCTIONS,
          ttlMs: 3_600_000,
          cacheScope: "public",
        });
      }

      case "initialize": {
        const requestedVersion =
          typeof params.protocolVersion === "string" ? params.protocolVersion : LATEST_PROTOCOL_VERSION;
        const negotiated = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
          ? requestedVersion
          : LATEST_PROTOCOL_VERSION;
        return jsonRpcSuccess(msg.id, {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
            events: {},
          },
          serverInfo: {
            name: "garmin-cn-mcp",
            version: "0.1.0",
          },
          instructions: SERVER_INSTRUCTIONS,
        });
      }

      case "notifications/initialized":
      case "notifications/cancelled":
        return null;

      case "ping":
        return jsonRpcSuccess(msg.id, withResultType({}));

      case "tools/list":
        return jsonRpcSuccess(
          msg.id,
          isV2026
            ? {
                resultType: "complete",
                ttlMs: 3_600_000,
                cacheScope: "public",
                tools: TOOLS,
              }
            : { tools: TOOLS },
        );

      case "tools/call": {
        const toolName = String(params.name ?? "");
        const toolArgs =
          params.arguments && typeof params.arguments === "object"
            ? (params.arguments as Record<string, unknown>)
            : {};
        const result = await executeTool(env, auth, toolName, toolArgs);
        return jsonRpcSuccess(msg.id, withResultType(result));
      }

      case "prompts/list":
        return jsonRpcSuccess(
          msg.id,
          isV2026
            ? {
                resultType: "complete",
                ttlMs: 3_600_000,
                cacheScope: "public",
                prompts: PROMPTS,
              }
            : { prompts: PROMPTS },
        );

      case "prompts/get": {
        const promptName = String(params.name ?? "");
        const promptArgs =
          params.arguments && typeof params.arguments === "object"
            ? Object.fromEntries(
                Object.entries(params.arguments as Record<string, unknown>).map(([k, v]) => [
                  k,
                  String(v),
                ]),
              )
            : {};
        return jsonRpcSuccess(msg.id, withResultType(getPromptMessages(promptName, promptArgs)));
      }

      case "events/list": {
        console.log("[mcp] events/list", { protocol: effectiveVersion });
        return jsonRpcSuccess(msg.id, handleEventsList(params));
      }

      case "events/subscribe": {
        const sanitizedParams = {
          ...params,
          secret: params.secret ? "[REDACTED]" : undefined,
          delivery:
            params.delivery && typeof params.delivery === "object"
              ? {
                  ...(params.delivery as Record<string, unknown>),
                  secret: (params.delivery as Record<string, unknown>).secret
                    ? "[REDACTED]"
                    : undefined,
                }
              : params.delivery,
        };
        console.log("[mcp] events/subscribe IN", JSON.stringify({ protocol: effectiveVersion, params: sanitizedParams }));
        try {
          const subRes = await handleEventsSubscribe(env, auth, params, fetchImpl);
          console.log("[mcp] events/subscribe OK", JSON.stringify(subRes));
          return jsonRpcSuccess(msg.id, subRes);
        } catch (subErr) {
          console.error(
            "[mcp] events/subscribe ERR",
            subErr instanceof McpEventsRpcError
              ? JSON.stringify({ code: subErr.code, message: subErr.message, data: subErr.data })
              : String(subErr),
          );
          throw subErr;
        }
      }

      case "events/unsubscribe": {
        console.log("[mcp] events/unsubscribe IN", JSON.stringify({ protocol: effectiveVersion, params }));
        return jsonRpcSuccess(msg.id, await handleEventsUnsubscribe(env, auth, params));
      }

      default:
        if (isNotification) return null;
        return jsonRpcError(msg.id, -32601, `Method not found: ${msg.method}`);
    }
  } catch (err) {
    if (isNotification) return null;
    if (err instanceof McpEventsRpcError) {
      return jsonRpcError(msg.id, err.code, err.message, err.data);
    }
    return jsonRpcError(
      msg.id,
      -32603,
      err instanceof Error ? err.message : "Internal MCP server error",
    );
  }
}

export async function handleMcpHttpRequest(
  request: Request,
  env: Env,
  auth: AuthProps,
  fetchImpl?: typeof fetch,
): Promise<Response> {
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name",
  };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method === "DELETE") {
    // Stateless MCP server: session teardown is a clean no-op
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method Not Allowed. Use POST for stateless Streamable HTTP MCP." }),
      {
        status: 405,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
          Allow: "POST, DELETE, OPTIONS",
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify(jsonRpcError(null, -32700, "Parse error: invalid JSON")), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const reqProtocol = request.headers.get("MCP-Protocol-Version");
  const respProtocol =
    reqProtocol && SUPPORTED_PROTOCOL_VERSIONS.has(reqProtocol)
      ? reqProtocol
      : LATEST_PROTOCOL_VERSION;

  const baseHeaders = {
    ...corsHeaders,
    "Content-Type": "application/json",
    "MCP-Protocol-Version": respProtocol,
  };

  if (Array.isArray(body)) {
    const responses: Record<string, unknown>[] = [];
    for (const item of body) {
      const res = await dispatchJsonRpcMessage(
        env,
        auth,
        item as JsonRpcRequest,
        fetchImpl,
        respProtocol,
      );
      if (res !== null) responses.push(res);
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: corsHeaders });
    }
    return new Response(JSON.stringify(responses), { status: 200, headers: baseHeaders });
  }

  const res = await dispatchJsonRpcMessage(
    env,
    auth,
    body as JsonRpcRequest,
    fetchImpl,
    respProtocol,
  );
  if (res === null) {
    return new Response(null, { status: 202, headers: corsHeaders });
  }
  return new Response(JSON.stringify(res), { status: 200, headers: baseHeaders });
}
