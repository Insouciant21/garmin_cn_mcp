import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { computeAerobicDecoupling, detectTrainingAlerts } from "../src/analytics";
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  hmacSha256Hex,
  sha256Hex,
  signStandardWebhook,
  toBase64,
  verifyPassword,
} from "../src/crypto";
import { emitMcpEvent, validateCallbackUrl } from "../src/events/mcp-events";
import { handleInternalRoute } from "../src/internal/routes";
import { handleMcpHttpRequest } from "../src/mcp/handler";
import { claimNextSyncRequest, enqueueSyncRequest, heartbeatSyncRequest, IngestBatchSchema, isSyncRequestActive, upsertIngestBatch } from "../src/repository";
import { registerLoginAttempt, clearLoginFailures } from "../src/auth/login-rate-limit";
import { isSameOriginPost } from "../src/web/security";
import { buildAgentPromptPresets, serializeJsonForHtmlScript } from "../src/web/agent-prompts";
import { handleWebRoute } from "../src/web/portal";
import {
  acceptInviteAndCreateUser,
  authenticateUser,
  createInviteLink,
  createWebSession,
  getUserDecryptedGarminTokens,
  resolveUserByPat,
  rotateUserPat,
  saveUserGarminTokens,
  wipeUserGarminData,
} from "../src/users";
import type { AuthProps, Env } from "../src/types";

/** Real SQLite D1 test double running all schema migrations. */
function createSqliteD1(): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  const m1 = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  const m2 = readFileSync(new URL("../migrations/0002_multitenant.sql", import.meta.url), "utf8");
  const m3 = readFileSync(new URL("../migrations/0003_sync_request_lease.sql", import.meta.url), "utf8");
  const m4 = readFileSync(new URL("../migrations/0004_login_limits_and_token_versions.sql", import.meta.url), "utf8");
  const m5 = readFileSync(new URL("../migrations/0005_sync_request_heartbeat.sql", import.meta.url), "utf8");
  const m6 = readFileSync(new URL("../migrations/0006_sync_attention.sql", import.meta.url), "utf8");
  sqlite.exec(m1);
  sqlite.exec(m2);
  sqlite.exec(m3);
  sqlite.exec(m4);
  sqlite.exec(m5);
  sqlite.exec(m6);

  const makeStmt = (sql: string, boundArgs: unknown[] = []): D1PreparedStatement =>
    ({
      bind(...values: unknown[]) {
        return makeStmt(sql, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const row = sqlite.prepare(sql).get(...(boundArgs as never[])) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const info = sqlite.prepare(sql).run(...(boundArgs as never[]));
        return {
          results: [],
          success: true,
          meta: {
            changed_db: info.changes > 0,
            changes: Number(info.changes),
            duration: 0,
            last_row_id: Number(info.lastInsertRowid ?? 0),
            rows_read: 0,
            rows_written: Number(info.changes),
            size_after: 0,
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const rows = sqlite.prepare(sql).all(...(boundArgs as never[])) as T[];
        return {
          results: rows,
          success: true,
          meta: {
            changed_db: false,
            changes: 0,
            duration: 0,
            last_row_id: 0,
            rows_read: rows.length,
            rows_written: 0,
            size_after: 0,
          },
        };
      },
    }) as unknown as D1PreparedStatement;

  return {
    prepare: (sql: string) => makeStmt(sql),
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      for (const s of statements) {
        results.push((await s.run()) as D1Result<T>);
      }
      return results;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;
}

function makeTestEnv(db: D1Database): Env {
  return {
    DB: db,
    OAUTH_KV: {} as KVNamespace,
    OAUTH_PROVIDER: {} as Env["OAUTH_PROVIDER"],
    MCP_RESOURCE: "https://garmin.example.com/mcp",
    MCP_ISSUER: "https://garmin.example.com",
    TIMEZONE: "Asia/Shanghai",
    ALLOW_LOCAL_WEBHOOKS: "false",
    OWNER_PASSWORD: "super-secret-owner-pass",
    COOKIE_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
    TOKEN_ENCRYPTION_KEY: "fedcba9876543210fedcba9876543210",
    INGEST_SECRET: "ingest-secret-test-key-32-chars!!",
    PAT_TOKEN: "pat-owner-legacy-token",
  };
}

const OWNER_AUTH: AuthProps = {
  userId: "owner",
  authMethod: "oauth",
  clientId: "chatgpt-dots",
};

async function signedInternalCall(env: Env, path: string, method: string, bodyObj?: unknown) {
  const rawBody = bodyObj === undefined ? "" : JSON.stringify(bodyObj);
  const ts = String(Math.floor(Date.now() / 1000));
  const bodyHash = await sha256Hex(rawBody);
  const sig = await hmacSha256Hex(env.INGEST_SECRET, `${ts}.${method}.${path}.${bodyHash}`);
  const req = new Request(`https://garmin.example.com${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Ingest-Timestamp": ts,
      "X-Ingest-Signature": `v1=${sig}`,
    },
    body: method === "GET" ? undefined : rawBody,
  });
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pending.push(p);
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;

  const resp = await handleInternalRoute(req, env, ctx);
  await Promise.all(pending);
  return resp;
}

async function mcpRpc(
  env: Env,
  auth: AuthProps,
  method: string,
  params: Record<string, unknown> = {},
  fetchImpl?: typeof fetch,
) {
  const resp = await handleMcpHttpRequest(
    new Request("https://garmin.example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "MCP-Protocol-Version": "2026-07-28" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    env,
    auth,
    fetchImpl,
  );
  return { status: resp.status, json: (await resp.json()) as Record<string, any> };
}

describe("Crypto primitives (PBKDF2 + AES-256-GCM)", () => {
  it("hashes and verifies passwords with random salt", async () => {
    const h1 = await hashPassword("MyStrongPass123!");
    const h2 = await hashPassword("MyStrongPass123!");
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("MyStrongPass123!", h1)).toBe(true);
    expect(await verifyPassword("wrong", h1)).toBe(false);
  });

  it("encrypts and decrypts Garmin tokens JSON via AES-256-GCM", async () => {
    const secret = '{"di_token":"abc","di_refresh_token":"xyz"}';
    const enc = await encryptSecret("master-key-32-chars-minimum-1234", secret);
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("abc");
    const dec = await decryptSecret("master-key-32-chars-minimum-1234", enc);
    expect(dec).toBe(secret);
  });
});

describe("Garmin CN MCP analytics", () => {
  it("computes aerobic decoupling and detects alerts", () => {
    const result = computeAerobicDecoupling([
      { index: 1, duration_s: 300, avg_speed_mps: 3.5, avg_hr: 145 },
      { index: 2, duration_s: 300, avg_speed_mps: 3.5, avg_hr: 148 },
      { index: 3, duration_s: 300, avg_speed_mps: 3.4, avg_hr: 162 },
      { index: 4, duration_s: 300, avg_speed_mps: 3.35, avg_hr: 168 },
    ]);
    expect(result!.decoupling_pct).toBeGreaterThan(10);

    const alerts = detectTrainingAlerts(
      [
        { date: "2026-12-10", hrv_last_night_ms: 42, hrv_baseline_low_ms: 55, hrv_status: "LOW", acwr_ratio: 1.62, resting_hr: 58 } as never,
        { date: "2026-12-09", hrv_last_night_ms: 45, hrv_baseline_low_ms: 55, hrv_status: "LOW", resting_hr: 49 } as never,
        { date: "2026-12-08", hrv_last_night_ms: 48, hrv_baseline_low_ms: 55, hrv_status: "LOW", resting_hr: 48 } as never,
      ],
      [{ gear_uuid: "shoe-1", display_name: "Vaporfly 3", status: "active", max_distance_m: 500000, total_distance_m: 480000 } as never],
    );
    expect(alerts.map((a) => a.alert_type)).toEqual(
      expect.arrayContaining(["hrv_sustained_drop", "high_acwr_overload", "gear_mileage_warning"]),
    );
  });
});

describe("Multi-tenant Family & Friends isolation (invites, encrypted tokens, MCP tools & Events)", () => {
  it("enforces single-use invites, per-user encrypted tokens, and strict data & webhook isolation", async () => {
    const db = createSqliteD1();
    const env = makeTestEnv(db);

    // 1. Owner creates a private invite link for Alice
    const invite = await createInviteLink(db, "owner", "Alice", "Tennis buddy");
    const alice = await acceptInviteAndCreateUser(db, invite.rawToken, {
      username: "alice@example.com",
      displayName: "Alice",
      password: "alice-password-123",
    });
    expect(alice.role).toBe("member");
    expect(alice.user_id).toMatch(/^usr_/);

    // Reuse of the same invite must fail
    await expect(
      acceptInviteAndCreateUser(db, invite.rawToken, {
        username: "bob",
        displayName: "Bob",
        password: "bob-password-123",
      }),
    ).rejects.toThrow();

    // Auth check for both owner and Alice
    expect((await authenticateUser(env, "owner", env.OWNER_PASSWORD))?.user_id).toBe("owner");
    expect((await authenticateUser(env, "alice@example.com", "alice-password-123"))?.user_id).toBe(
      alice.user_id,
    );
    expect(await authenticateUser(env, "alice@example.com", "wrong")).toBeNull();

    // Per-user PATs map strictly to their respective users
    const alicePat = await rotateUserPat(db, alice.user_id);
    expect((await resolveUserByPat(env, env.PAT_TOKEN!))?.user_id).toBe("owner");
    expect((await resolveUserByPat(env, alicePat.rawToken))?.user_id).toBe(alice.user_id);

    // Encrypted Garmin token round-trip
    await saveUserGarminTokens(env, alice.user_id, {
      isCn: false,
      garminEmail: "alice@garmin.com",
      rawTokensJson: '{"di_token":"alice-secret-token"}',
    });
    const decrypted = await getUserDecryptedGarminTokens(env, alice.user_id);
    expect(decrypted?.is_cn).toBe(false);
    expect(decrypted?.tokens_json).toBe('{"di_token":"alice-secret-token"}');

    // 2. Ingest activities for Owner and Alice independently
    await signedInternalCall(env, "/internal/ingest", "POST", {
      user_id: "owner",
      synced_at: "2026-12-10T03:00:00Z",
      is_backfill: true,
      activities: [
        {
          activity_id: "act_owner_1",
          start_time_utc: "2026-12-10T01:00:00Z",
          activity_name: "Owner Tennis",
          sport_type: "tennis_v2",
          parent_sport_type: "racket_sports",
          duration_s: 3600,
        },
      ],
    });
    await signedInternalCall(env, "/internal/ingest", "POST", {
      user_id: alice.user_id,
      token_version: decrypted!.token_version,
      synced_at: "2026-12-10T03:05:00Z",
      is_backfill: true,
      activities: [
        {
          activity_id: "act_alice_1",
          start_time_utc: "2026-12-10T02:00:00Z",
          activity_name: "Alice Swim",
          sport_type: "lap_swimming",
          parent_sport_type: "swimming",
          duration_s: 2400,
        },
      ],
    });

    const ALICE_AUTH: AuthProps = { userId: alice.user_id, authMethod: "oauth", clientId: "dot-alice" };

    // 3. Verify Alice cannot see Owner's activity or detail
    const aliceActs = JSON.parse(
      (await mcpRpc(env, ALICE_AUTH, "tools/call", { name: "list_activities", arguments: {} }))
        .json.result.content[0].text,
    );
    expect(aliceActs.activities).toHaveLength(1);
    expect(aliceActs.activities[0].activity_id).toBe("act_alice_1");

    const crossDetail = JSON.parse(
      (
        await mcpRpc(env, ALICE_AUTH, "tools/call", {
          name: "get_activity_detail",
          arguments: { activity_id: "act_owner_1" },
        })
      ).json.result.content[0].text,
    );
    expect(crossDetail.found).toBe(false);

    // 4. Verify MCP Events webhook isolation between Owner and Alice
    const whSecret = `whsec_${toBase64(new TextEncoder().encode("0123456789abcdef0123456789abcdef"))}`;
    const receivedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const rawBody = String(init?.body ?? "");
      const headers = init?.headers as Record<string, string>;
      const expectedSig = await signStandardWebhook(
        whSecret,
        headers["webhook-id"]!,
        headers["webhook-timestamp"]!,
        rawBody,
      );
      expect(headers["webhook-signature"]).toBe(expectedSig);
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      if (parsed.type === "verification") {
        return Response.json({ challenge: parsed.challenge });
      }
      receivedUrls.push(String(input));
      return new Response(null, { status: 200 });
    };

    const ownerSub = await mcpRpc(
      env,
      OWNER_AUTH,
      "events/subscribe",
      {
        name: "garmin.workout.completed",
        arguments: {},
        delivery: { mode: "webhook", url: "https://connectors.api.openai.com/owner", secret: whSecret },
      },
      mockFetch,
    );
    await mcpRpc(
      env,
      ALICE_AUTH,
      "events/subscribe",
      {
        name: "garmin.workout.completed",
        arguments: {},
        delivery: { mode: "webhook", url: "https://connectors.api.openai.com/alice", secret: whSecret },
      },
      mockFetch,
    );

    // Emit event for Owner -> ONLY Owner's Dot receives it
    const ownerEmit = await emitMcpEvent(
      env,
      "owner",
      "garmin.workout.completed",
      "workout:owner_live",
      { activity_id: "owner_live", sport_type: "tennis_v2", duration_min: 60 },
      mockFetch,
    );
    expect(ownerEmit.delivered).toBe(1);
    expect(receivedUrls).toEqual(["https://connectors.api.openai.com/owner"]);

    // Alice trying to unsubscribe Owner's subscriptionId must NOT revoke Owner's subscription
    await mcpRpc(env, ALICE_AUTH, "events/unsubscribe", {
      subscriptionId: ownerSub.json.result.subscriptionId,
    });
    const ownerEmit2 = await emitMcpEvent(
      env,
      "owner",
      "garmin.workout.completed",
      "workout:owner_live_2",
      { activity_id: "owner_live_2", sport_type: "tennis_v2", duration_min: 60 },
      mockFetch,
    );
    expect(ownerEmit2.delivered).toBe(1);

    // 5. Alice wiping all her data leaves Owner's data 100% untouched
    await wipeUserGarminData(db, alice.user_id);
    const ownerActsAfterWipe = JSON.parse(
      (await mcpRpc(env, OWNER_AUTH, "tools/call", { name: "list_activities", arguments: {} }))
        .json.result.content[0].text,
    );
    expect(ownerActsAfterWipe.activities).toHaveLength(1);
    expect(ownerActsAfterWipe.activities[0].activity_id).toBe("act_owner_1");
  });

  it("rejects private/local callback URLs", () => {
    expect(() => validateCallbackUrl("http://example.com/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://10.0.0.1/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://[::ffff:7f00:1]/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://[::ffff:0:7f00:1]/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://[64:ff9b::a00:1]/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://[2002:a00:1::1]/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://[fd00::1]/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://192.0.2.8/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://198.51.100.4/hook", false)).toThrow();
    expect(() => validateCallbackUrl("https://192.0.0.9/hook", false)).not.toThrow();
    expect(() => validateCallbackUrl("https://[2002:808:808::1]/hook", false)).not.toThrow();
    expect(() => validateCallbackUrl("https://203.0.114.10/hook", false)).not.toThrow();
    expect(() => validateCallbackUrl("https://connectors.api.openai.com/webhook", false)).not.toThrow();
  });

  it("claims queued sync requests atomically and recovers expired running requests", async () => {
    const db = createSqliteD1();
    const queued = await enqueueSyncRequest(db, "owner", "test");
    const claimed = await claimNextSyncRequest(db);
    expect(claimed?.id).toBe(queued.id);
    expect(await isSyncRequestActive(db, queued.id, "owner")).toBe(true);
    expect(await claimNextSyncRequest(db)).toBeNull();

    const staleTime = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await db.prepare("UPDATE sync_requests SET started_at = ?, heartbeat_at = ? WHERE id = ?")
      .bind(staleTime, new Date().toISOString(), queued.id).run();
    expect(await heartbeatSyncRequest(db, queued.id)).toBe(true);
    expect((await enqueueSyncRequest(db, "owner", "retry")).deduplicated).toBe(true);

    await db.prepare("UPDATE sync_requests SET heartbeat_at = ? WHERE id = ?")
      .bind(staleTime, queued.id).run();
    expect(await heartbeatSyncRequest(db, queued.id)).toBe(false);
    const replacement = await enqueueSyncRequest(db, "owner", "retry");
    expect(replacement.deduplicated).toBe(false);
    expect(await isSyncRequestActive(db, queued.id, "owner")).toBe(false);

    await upsertIngestBatch(
      db,
      IngestBatchSchema.parse({
        user_id: "owner",
        synced_at: new Date().toISOString(),
        sync_request_id: queued.id,
      }),
      "UTC",
    );
    const expired = await db.prepare("SELECT status FROM sync_requests WHERE id = ?")
      .bind(queued.id).first<{ status: string }>();
    expect(expired?.status).toBe("failed");

    const claimedReplacement = await claimNextSyncRequest(db);
    expect(claimedReplacement?.id).toBe(replacement.id);
    const overlongStartedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare("UPDATE sync_requests SET started_at = ?, heartbeat_at = ? WHERE id = ?")
      .bind(overlongStartedAt, new Date().toISOString(), replacement.id).run();
    expect(await isSyncRequestActive(db, replacement.id, "owner")).toBe(false);
    const rejected = await signedInternalCall(makeTestEnv(db), "/internal/ingest", "POST", {
      synced_at: new Date().toISOString(), sync_request_id: replacement.id,
      gear: [{ gear_uuid: "old", display_name: "old" }],
    });
    expect(rejected.status).toBe(409);
    expect(await db.prepare("SELECT * FROM gear").first()).toBeNull();
    expect(await heartbeatSyncRequest(db, replacement.id)).toBe(false);
    expect((await enqueueSyncRequest(db, "owner", "retry")).deduplicated).toBe(false);
  });

  it("rejects ingest batches for expired sync requests", async () => {
    const db = createSqliteD1();
    const env = makeTestEnv(db);
    const queued = await enqueueSyncRequest(db, "owner", "test");
    await claimNextSyncRequest(db);
    const batch = db.batch.bind(db);
    db.batch = async (statements) => {
      await db.prepare("UPDATE sync_requests SET status = 'failed' WHERE id = ?").bind(queued.id).run();
      return batch(statements);
    };

    const response = await signedInternalCall(env, "/internal/ingest", "POST", {
      user_id: "owner",
      synced_at: new Date().toISOString(),
      sync_request_id: queued.id,
      daily_metrics: [{ date: "2026-12-18", sleep_score: 42 }],
      token_version: null,
      refreshed_tokens_json: "obsolete",
    });
    expect(response.status).toBe(409);
    expect(await db.prepare("SELECT * FROM daily_metrics").first()).toBeNull();
    expect((await getUserDecryptedGarminTokens(env, "owner"))?.tokens_json).toBeNull();
    expect(await isSyncRequestActive(db, queued.id, "owner")).toBe(false);
  });

  it("rejects a scheduled batch wiped immediately before the write transaction", async () => {
    const db = createSqliteD1();
    const env = makeTestEnv(db);
    const invite = await createInviteLink(db, "owner", "Member", "test");
    const member = await acceptInviteAndCreateUser(db, invite.rawToken, {
      username: "member", displayName: "Member", password: "member-password",
    });
    const userId = member.user_id;
    await saveUserGarminTokens(env, userId, { isCn: true, rawTokensJson: "before" });
    const version = (await getUserDecryptedGarminTokens(env, userId))!.token_version;
    const original = db.batch.bind(db);
    db.batch = async (statements) => {
      db.batch = original;
      await wipeUserGarminData(db, userId);
      return original(statements);
    };
    const synced = new Date().toISOString();
    const response = await signedInternalCall(env, "/internal/ingest", "POST", {
      user_id: userId, synced_at: synced, token_version: version, refreshed_tokens_json: "obsolete",
      activities: [{ activity_id: "old", sport_type: "running", start_time_utc: synced }],
      daily_metrics: [{ date: "2026-12-19", sleep_score: 90 }],
      body_measurements: [{ date: "2026-12-19", measured_at_utc: synced, weight_kg: 70 }],
      gear: [{ gear_uuid: "old", display_name: "old" }],
    });
    expect(response.status).toBe(409);
    const status = await signedInternalCall(env, "/internal/syncer-status", "POST", {
      user_id: userId, token_version: version, token_status: "error",
    });
    expect(status.status).toBe(409);
    for (const table of ["activities", "daily_metrics", "body_measurements", "gear", "mcp_events_log"]) {
      expect(await db.prepare(`SELECT * FROM ${table} WHERE user_id = ?`).bind(userId).first()).toBeNull();
    }
    expect(await db.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).first()).toMatchObject({
      garmin_token_status: "unlinked", garmin_last_sync_at: null, garmin_tokens_enc: null,
    });
  });

  it("replaces an active backfill on rebind and rejects subsequent old chunks", async () => {
    const db = createSqliteD1();
    const env = makeTestEnv(db);
    await saveUserGarminTokens(env, "owner", { isCn: true, rawTokensJson: "old" });
    const old = await enqueueSyncRequest(db, "owner", "portal-bind", 365, "backfill");
    await claimNextSyncRequest(db);
    let version = (await getUserDecryptedGarminTokens(env, "owner"))!.token_version;
    const push = (date: string) => signedInternalCall(env, "/internal/ingest", "POST", {
      synced_at: new Date().toISOString(), is_backfill: true, sync_request_id: old.id,
      token_version: version, refreshed_tokens_json: "refreshed", daily_metrics: [{ date }],
    });
    for (const date of ["2026-12-17", "2026-12-18"]) {
      const response = await push(date);
      expect(response.status).toBe(200);
      version = (await response.json() as { token_version: string }).token_version;
      expect(version).toBeTruthy();
    }
    await saveUserGarminTokens(env, "owner", { isCn: false, rawTokensJson: "new" });
    const next = await enqueueSyncRequest(db, "owner", "portal-bind", 365, "backfill");
    expect(next.deduplicated).toBe(false);
    expect((await claimNextSyncRequest(db))?.id).toBe(next.id);
    expect((await push("2026-12-19")).status).toBe(409);
    expect(await db.prepare("SELECT * FROM daily_metrics WHERE date = '2026-12-19'").first()).toBeNull();
    expect((await getUserDecryptedGarminTokens(env, "owner"))?.tokens_json).toBe("new");
    expect(await isSyncRequestActive(db, next.id, "owner")).toBe(true);
  });

  it("returns only the token version written by each chunk and fences a wipe", async () => {
    const env = makeTestEnv(createSqliteD1());
    const push = async (version: string | null, value: string) => {
      const response = await signedInternalCall(env, "/internal/ingest", "POST", {
        synced_at: new Date().toISOString(), is_backfill: true,
        token_version: version, refreshed_tokens_json: value,
      });
      return (await response.json() as { token_version?: string }).token_version;
    };
    const initial = await push(null, "first");
    expect(initial).toBeTruthy();
    const next = await push(initial!, "second");
    expect(next).toBeTruthy();
    expect(next).not.toBe(initial);
    expect(await push(initial!, "stale")).toBeUndefined();
    expect((await getUserDecryptedGarminTokens(env, "owner"))?.tokens_json).toBe("second");
    await wipeUserGarminData(env.DB, "owner");
    expect(await push(next!, "obsolete")).toBeUndefined();
    expect(await push(null, "fallback")).toBeUndefined();
    expect((await getUserDecryptedGarminTokens(env, "owner"))?.tokens_json).toBeNull();
  });

  it("sends the WHATWG host and escaped path for international callbacks", async () => {
    const urls: string[] = [];
    await mcpRpc(makeTestEnv(createSqliteD1()), OWNER_AUTH, "events/subscribe", {
      name: "garmin.workout.completed",
      delivery: { mode: "webhook", url: "https://faß.example/中文?q=雪#fragment", secret: "whsec_YSB0ZXN0IHNlY3JldA==" },
    }, async (url, init) => {
      urls.push(String(url));
      return Response.json({ challenge: JSON.parse(String(init?.body)).challenge });
    });
    expect(urls).toEqual(["https://xn--fa-hia.example/%E4%B8%AD%E6%96%87?q=%E9%9B%AA"]);
  });

  it("rejects oversized events before reserving their deduplication key", async () => {
    const env = makeTestEnv(createSqliteD1());
    await expect(emitMcpEvent(env, "owner", "garmin.workout.completed", "large-event", { text: "x".repeat(270_000) }))
      .rejects.toThrow(/exceeds 256 KiB/);
    await expect(emitMcpEvent(env, "owner", "garmin.workout.completed", "large-event", { text: "ok" }))
      .resolves.toMatchObject({ emitted: true });
  });

  it("rejects unsupported coach note categories", async () => {
    const result = await mcpRpc(makeTestEnv(createSqliteD1()), OWNER_AUTH, "tools/call", {
      name: "save_coach_note",
      arguments: { category: "admin", title: "Title", content: "Content" },
    });
    expect(result.json.result.isError).toBe(true);
    expect(result.json.result.content[0].text).toContain("supported value");
  });

  it("conditionally saves refreshed tokens against the version used for sync", async () => {
    const env = makeTestEnv(createSqliteD1());
    expect(await saveUserGarminTokens(env, "owner", { isCn: true, rawTokensJson: "initial" }, null)).toBe(true);
    const initial = await getUserDecryptedGarminTokens(env, "owner");
    expect(initial?.token_version).toBeTruthy();
    expect(await saveUserGarminTokens(env, "owner", { isCn: true, rawTokensJson: "refreshed" }, initial!.token_version)).toBe(true);
    expect(await saveUserGarminTokens(env, "owner", { isCn: true, rawTokensJson: "stale" }, initial!.token_version)).toBe(false);
    expect((await getUserDecryptedGarminTokens(env, "owner"))?.tokens_json).toBe("refreshed");
  });

  it("preserves existing daily raw data when an ingest batch has no raw fields", async () => {
    const db = createSqliteD1();
    const first = IngestBatchSchema.parse({ synced_at: "2026-12-19T00:00:00Z", daily_metrics: [{ date: "2026-12-18", raw: { sleep: { score: 82 } } }] });
    const sparse = IngestBatchSchema.parse({ synced_at: "2026-12-19T01:00:00Z", daily_metrics: [{ date: "2026-12-18" }] });
    await upsertIngestBatch(db, first, "Asia/Shanghai");
    await upsertIngestBatch(db, sparse, "Asia/Shanghai");
    const row = await db.prepare("SELECT raw_json FROM daily_metrics WHERE user_id = 'owner' AND date = '2026-12-18'").first<{ raw_json: string }>();
    expect(JSON.parse(row!.raw_json)).toEqual({ sleep: { score: 82 } });
  });

  it("applies atomic login attempt limits across account and IP buckets", async () => {
    const env = makeTestEnv(createSqliteD1());
    const request = new Request("https://garmin.example.com/login", { headers: { "CF-Connecting-IP": "192.0.2.44" } });
    const results = await Promise.all(Array.from({ length: 12 }, () => registerLoginAttempt(env, request, "alice")));
    expect(results.filter(Boolean)).toHaveLength(4);
    await clearLoginFailures(env, request, "alice");
    expect(await registerLoginAttempt(env, request, "alice")).toBe(false);
  });

  it("accepts same-origin Referer when Origin is absent and rejects unverifiable posts", () => {
    const sameOriginReferer = new Request("https://garmin.example.com/login", {
      method: "POST",
      headers: { Referer: "https://garmin.example.com/portal" },
    });
    const noOriginOrReferer = new Request("https://garmin.example.com/login", { method: "POST" });
    expect(isSameOriginPost(sameOriginReferer)).toBe(true);
    expect(isSameOriginPost(noOriginOrReferer)).toBe(false);
  });

  it("builds agent event subscription prompts covering events, tools, and safe JSON escaping", () => {
    const presets = buildAgentPromptPresets("Asia/Tokyo");
    expect(presets.map((p) => p.id)).toEqual(["full", "workout_alerts", "alerts_only"]);

    const full = presets[0]!;
    expect(full.prompt).toContain("Asia/Tokyo");
    expect(full.prompt).toContain("events/subscribe");
    expect(full.prompt).toContain("garmin.workout.completed");
    expect(full.prompt).toContain("garmin.daily_readiness.ready");
    expect(full.prompt).toContain("garmin.training_alert.triggered");
    expect(full.prompt).toContain("get_activity_detail");
    expect(full.prompt).toContain("get_daily_readiness");
    expect(full.prompt).toContain("save_coach_note");

    const workoutAlerts = presets[1]!;
    expect(workoutAlerts.events).toEqual([
      "garmin.workout.completed",
      "garmin.training_alert.triggered",
      "garmin.sync.attention_required",
    ]);
    expect(full.prompt).toContain("garmin.sync.attention_required");
    expect(presets[2]!.prompt).toContain("garmin.sync.attention_required");
    expect(workoutAlerts.prompt).toContain("min_duration_min");

    const escaped = serializeJsonForHtmlScript({ text: "</script>&<>" });
    expect(escaped).not.toContain("</script>");
    expect(JSON.parse(escaped)).toEqual({ text: "</script>&<>" });
  });

  it("renders copyable agent prompt and per-user subscription state on /portal", async () => {
    const db = createSqliteD1();
    const env = makeTestEnv(db);
    const invite = await createInviteLink(db, "owner", "Alice", "Runner");
    const alice = await acceptInviteAndCreateUser(db, invite.rawToken, {
      username: "alice",
      displayName: "Alice",
      password: "alice-password-123",
      timezone: "America/Los_Angeles",
    });

    const whSecret = `whsec_${toBase64(new TextEncoder().encode("0123456789abcdef0123456789abcdef"))}`;
    await mcpRpc(
      env,
      OWNER_AUTH,
      "events/subscribe",
      {
        name: "garmin.workout.completed",
        arguments: {},
        delivery: { mode: "webhook", url: "https://connectors.api.openai.com/owner", secret: whSecret },
      },
      async (_url, init) => Response.json({ challenge: JSON.parse(String(init?.body)).challenge }),
    );

    const ownerSession = await createWebSession(db, "owner", true);
    const ownerCookie = ownerSession.cookieHeader.split(";")[0]!;
    const ownerResp = await handleWebRoute(
      new Request("https://garmin.example.com/portal", { headers: { Cookie: ownerCookie } }),
      env,
    );
    expect(ownerResp?.status).toBe(200);
    const ownerHtml = await ownerResp!.text();
    expect(ownerHtml).toContain('id="agent-prompt"');
    expect(ownerHtml).toContain('id="agent-event-prompt"');
    expect(ownerHtml).toContain('data-copy-target="agent-event-prompt"');
    expect(ownerHtml).toContain("Agent 事件订阅 Prompt");
    expect(ownerHtml).toContain("活跃事件订阅");
    expect(ownerHtml).toContain("garmin.workout.completed");
    expect(ownerHtml).toContain("garmin.daily_readiness.ready");
    expect(ownerHtml).toContain("garmin.training_alert.triggered");
    expect(ownerHtml).toContain("已订阅 1 / 4 类事件");
    expect(ownerHtml).not.toContain("Dot 订阅");
    expect(ownerHtml).not.toContain("Dot Prompt");

    const aliceSession = await createWebSession(db, alice.user_id, true);
    const aliceCookie = aliceSession.cookieHeader.split(";")[0]!;
    const aliceResp = await handleWebRoute(
      new Request("https://garmin.example.com/portal", { headers: { Cookie: aliceCookie } }),
      env,
    );
    expect(aliceResp?.status).toBe(200);
    const aliceHtml = await aliceResp!.text();
    expect(aliceHtml).toContain("已订阅 0 / 4 类事件");
    expect(aliceHtml).toContain("garmin.sync.attention_required");
    expect(aliceHtml).toContain("America/Los_Angeles");
  });
  it("emits garmin.sync.attention_required with 24h per-reason cooldown, filters, and rebind fencing", async () => {
    const relayPosts: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/webhook")) {
        relayPosts.push(JSON.parse(String(init?.body)));
        return Response.json({ status: 200, ok: true, body: "ok" });
      }
      return Response.json({ challenge: JSON.parse(String(init?.body ?? "{}")).challenge });
    });

    try {
      const db = createSqliteD1();
      const env = { ...makeTestEnv(db), SYNC_AUTH_URL: "https://syncer.example.com", MCP_ISSUER: "https://garmin.example.com" };
      const whSecret = `whsec_${toBase64(new TextEncoder().encode("0123456789abcdef0123456789abcdef"))}`;
      await mcpRpc(
        env,
        OWNER_AUTH,
        "events/subscribe",
        {
          name: "garmin.sync.attention_required",
          arguments: {},
          delivery: { mode: "webhook", url: "https://connectors.api.openai.com/owner-sync", secret: whSecret },
        },
        async (_url, init) => Response.json({ challenge: JSON.parse(String(init?.body)).challenge }),
      );

      await saveUserGarminTokens(env, "owner", { rawTokensJson: "{}", isCn: true, garminEmail: "a@b.c" });
      const initialVer = (await getUserDecryptedGarminTokens(env, "owner"))!.token_version;

      // 1. auth_expired fires once; a second immediate auth_expired is suppressed by 24h cooldown
      const r1 = await signedInternalCall(env, "/internal/syncer-status", "POST", {
        user_id: "owner", token_status: "auth_expired", last_error: "401 Unauthorized", token_version: initialVer,
      });
      expect(r1.status).toBe(200);
      const r2 = await signedInternalCall(env, "/internal/syncer-status", "POST", {
        user_id: "owner", token_status: "auth_expired", last_error: "401 Unauthorized again", token_version: initialVer,
      });
      expect(r2.status).toBe(200);

      const authDeliveries = relayPosts.filter((p) => JSON.parse(p.body).data?.reason === "auth_expired");
      expect(authDeliveries.length).toBe(1);
      const firstAuthPayload = JSON.parse(authDeliveries[0]!.body);
      expect(firstAuthPayload.name).toBe("garmin.sync.attention_required");
      expect(firstAuthPayload.data.severity).toBe("high");
      expect(firstAuthPayload.data.rebind_url).toBe("https://garmin.example.com/portal#garmin-link");

      // /portal highlights expired status in Chinese and renders rebind banner
      const ownerSession = await createWebSession(db, "owner", true);
      const cookie = ownerSession.cookieHeader.split(";")[0]!;
      const page = await handleWebRoute(new Request("https://garmin.example.com/portal", { headers: { Cookie: cookie } }), env);
      const html = await page!.text();
      expect(html).toContain("登录过期 · 需重绑");
      expect(html).toContain("Garmin 登录已过期");
      expect(html).toContain("/portal#garmin-link");

      // 2. repeated_errors requires 3 consecutive failures and respects its own cooldown
      relayPosts.length = 0;
      for (let i = 0; i < 3; i++) {
        const rr = await signedInternalCall(env, "/internal/syncer-status", "POST", {
          user_id: "owner", token_status: "error", last_error: "boom", token_version: initialVer,
        });
        expect(rr.status).toBe(200);
      }
      const errDeliveries = relayPosts.filter((p) => JSON.parse(p.body).data?.reason === "repeated_errors");
      expect(errDeliveries.length).toBe(1);
      expect(await db.prepare("SELECT garmin_consecutive_errors FROM users WHERE user_id = 'owner'").first<number>("garmin_consecutive_errors")).toBe(5);

      // 3. Stalled sync evaluation triggers after 6h and dedupes on repeat run
      relayPosts.length = 0;
      const eightHoursAgo = new Date(Date.now() - 8 * 3600 * 1000).toISOString();
      await db.prepare("UPDATE users SET garmin_last_sync_at = ?, garmin_token_status = 'ok' WHERE user_id = 'owner'").bind(eightHoursAgo).run();
      const { evaluateStalledSyncs } = await import("../src/events/sync-attention");
      expect((await evaluateStalledSyncs({ env })).alerted).toBe(1);
      expect((await evaluateStalledSyncs({ env })).alerted).toBe(0);

      // 4. Reason filter subscription skips other reasons
      relayPosts.length = 0;
      await db.prepare("DELETE FROM mcp_events_log WHERE event_name = 'garmin.sync.attention_required'").run();
      await mcpRpc(
        env,
        OWNER_AUTH,
        "events/subscribe",
        {
          name: "garmin.sync.attention_required",
          arguments: { reason: "sync_stalled" },
          delivery: { mode: "webhook", url: "https://connectors.api.openai.com/owner-stall-only", secret: whSecret },
        },
        async (_url, init) => Response.json({ challenge: JSON.parse(String(init?.body)).challenge }),
      );
      await signedInternalCall(env, "/internal/syncer-status", "POST", {
        user_id: "owner", token_status: "auth_expired", last_error: "401", token_version: initialVer,
      });
      expect(relayPosts.filter((p) => JSON.parse(p.body).data?.reason === "auth_expired").length).toBe(1);
      expect(relayPosts.filter((p) => p.url.includes("owner-stall-only")).length).toBe(0);

      // 5. Rebinding fences out late failure status reports from old token version
      await saveUserGarminTokens(env, "owner", { rawTokensJson: "{}", isCn: true, garminEmail: "a@b.c" });
      const stale = await signedInternalCall(env, "/internal/syncer-status", "POST", {
        user_id: "owner", token_status: "auth_expired", last_error: "stale", token_version: initialVer,
      });
      expect(stale.status).toBe(409);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses redirect: 'manual' and rejects 3xx responses on the webhook egress relay", async () => {
    const db = createSqliteD1();
    const env = { ...makeTestEnv(db), SYNC_AUTH_URL: "https://syncer.example.com" };
    const whSecret = `whsec_${toBase64(new TextEncoder().encode("0123456789abcdef0123456789abcdef"))}`;
    const seenRedirects: Array<RequestRedirect | undefined> = [];

    // 1. Relay returning 302 must be rejected without following redirects
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenRedirects.push(init?.redirect);
      return new Response(null, { status: 302, headers: { Location: "https://evil.example.com" } });
    });
    try {
      const failed = await mcpRpc(env, OWNER_AUTH, "events/subscribe", {
        name: "garmin.sync.attention_required",
        arguments: {},
        delivery: { mode: "webhook", url: "https://connectors.api.openai.com/owner-relay", secret: whSecret },
      });
      expect(failed.json.error?.code).toBe(-32015);
      expect(failed.json.error?.message).toContain("disallowed redirect HTTP 302");
      expect(seenRedirects).toEqual(["manual"]);
    } finally {
      vi.unstubAllGlobals();
    }

    // 2. Relay returning 200 with valid challenge echo succeeds with redirect: "manual"
    seenRedirects.length = 0;
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenRedirects.push(init?.redirect);
      const relayPayload = JSON.parse(String(init?.body)) as { body: string };
      const inner = JSON.parse(relayPayload.body) as { challenge: string };
      return Response.json({
        status: 200,
        ok: true,
        body: JSON.stringify({ challenge: inner.challenge }),
      });
    });
    try {
      const ok = await mcpRpc(env, OWNER_AUTH, "events/subscribe", {
        name: "garmin.sync.attention_required",
        arguments: {},
        delivery: { mode: "webhook", url: "https://connectors.api.openai.com/owner-relay", secret: whSecret },
      });
      expect(ok.json.error).toBeUndefined();
      expect(ok.json.result?.subscriptionId).toBeTruthy();
      expect(seenRedirects).toEqual(["manual"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
