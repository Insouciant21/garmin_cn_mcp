import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  randomId,
  randomToken,
  sha256Hex,
  timingSafeEqual,
  verifyPassword,
} from "./crypto";
import type { Env, InviteTokenRow, UserRow } from "./types";

const SESSION_COOKIE_NAME = "garmin_session";
const SESSION_TTL_SECONDS = 14 * 24 * 3600; // 14 days

export const currentGarminBinding = `status = 'active' AND garmin_token_version IS ?
  AND (garmin_tokens_enc IS NOT NULL OR (user_id = 'owner' AND garmin_token_version IS NULL))`;

export function getTokenEncryptionKey(env: Env): string {
  const key = env.TOKEN_ENCRYPTION_KEY || env.COOKIE_ENCRYPTION_KEY;
  if (!key || key.length < 16) {
    throw new Error("TOKEN_ENCRYPTION_KEY (or COOKIE_ENCRYPTION_KEY) must be configured");
  }
  return key;
}

export async function getUserById(db: D1Database, userId: string): Promise<UserRow | null> {
  return db.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).first<UserRow>();
}

export async function getUserByUsername(db: D1Database, username: string): Promise<UserRow | null> {
  return db
    .prepare("SELECT * FROM users WHERE LOWER(username) = LOWER(?)")
    .bind(username.trim())
    .first<UserRow>();
}

export async function authenticateUser(
  env: Env,
  usernameInput: string,
  password: string,
): Promise<UserRow | null> {
  const uname = usernameInput.trim() || "owner";
  if (uname.toLowerCase() === "owner" && env.OWNER_PASSWORD && timingSafeEqual(password, env.OWNER_PASSWORD)) {
    const owner = await getUserById(env.DB, "owner");
    if (owner && owner.status === "active") return owner;
  }

  const user = await getUserByUsername(env.DB, uname);
  if (!user || user.status !== "active" || !user.password_hash) {
    return null;
  }
  const ok = await verifyPassword(password, user.password_hash);
  return ok ? user : null;
}

export async function resolveUserByPat(env: Env, token: string): Promise<UserRow | null> {
  if (env.PAT_TOKEN && timingSafeEqual(token, env.PAT_TOKEN)) {
    return (await getUserById(env.DB, "owner")) ?? null;
  }
  const hash = await sha256Hex(token);
  const user = await env.DB.prepare(
    "SELECT * FROM users WHERE pat_hash = ? AND status = 'active'",
  )
    .bind(hash)
    .first<UserRow>();
  return user ?? null;
}

export async function createWebSession(
  db: D1Database,
  userId: string,
  isHttps: boolean,
): Promise<{ cookieHeader: string }> {
  const rawSession = randomToken(32);
  const hash = await sha256Hex(rawSession);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await db
    .prepare(
      "INSERT INTO user_sessions (session_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    )
    .bind(hash, userId, nowIso, expiresAt)
    .run();

  const parts = [
    `${SESSION_COOKIE_NAME}=${rawSession}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) parts.push("Secure");
  return { cookieHeader: parts.join("; ") };
}

export function clearSessionCookie(isHttps: boolean): string {
  const parts = [`${SESSION_COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export async function getSessionUser(db: D1Database, request: Request): Promise<UserRow | null> {
  const raw = readCookie(request, SESSION_COOKIE_NAME);
  if (!raw) return null;
  const hash = await sha256Hex(raw);
  const nowIso = new Date().toISOString();
  const sess = await db
    .prepare("SELECT user_id FROM user_sessions WHERE session_hash = ? AND expires_at > ?")
    .bind(hash, nowIso)
    .first<{ user_id: string }>();
  if (!sess) return null;
  const user = await getUserById(db, sess.user_id);
  return user && user.status === "active" ? user : null;
}

export async function deleteWebSession(db: D1Database, request: Request): Promise<void> {
  const raw = readCookie(request, SESSION_COOKIE_NAME);
  if (!raw) return;
  const hash = await sha256Hex(raw);
  await db.prepare("DELETE FROM user_sessions WHERE session_hash = ?").bind(hash).run();
}

export async function purgeExpiredSessions(db: D1Database): Promise<number> {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare("DELETE FROM user_sessions WHERE expires_at <= ?")
    .bind(nowIso)
    .run();
  return res.meta.changes ?? 0;
}

export async function createInviteLink(
  db: D1Database,
  createdBy: string,
  label: string,
  note: string | null,
  ttlHours = 168,
): Promise<{ rawToken: string; tokenHash: string; expiresAt: string }> {
  const rawToken = randomToken(24);
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  const preview = `${rawToken.slice(0, 6)}…${rawToken.slice(-4)}`;

  await db
    .prepare(
      `INSERT INTO invite_tokens (token_hash, token_preview, label, note, created_by, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(tokenHash, preview, label.trim(), note?.trim() || null, createdBy, nowIso, expiresAt)
    .run();

  return { rawToken, tokenHash, expiresAt };
}

export async function getValidInvite(
  db: D1Database,
  rawToken: string,
): Promise<InviteTokenRow | null> {
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  const row = await db
    .prepare(
      "SELECT * FROM invite_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
    )
    .bind(tokenHash, nowIso)
    .first<InviteTokenRow>();
  return row ?? null;
}

export async function listInvites(db: D1Database): Promise<InviteTokenRow[]> {
  const res = await db
    .prepare("SELECT * FROM invite_tokens ORDER BY created_at DESC LIMIT 50")
    .all<InviteTokenRow>();
  return res.results ?? [];
}

export async function revokeInvite(db: D1Database, tokenHash: string): Promise<void> {
  await db
    .prepare("DELETE FROM invite_tokens WHERE token_hash = ? AND used_at IS NULL")
    .bind(tokenHash)
    .run();
}

export async function acceptInviteAndCreateUser(
  db: D1Database,
  rawToken: string,
  input: { username: string; displayName: string; password: string; timezone?: string },
): Promise<UserRow> {
  const invite = await getValidInvite(db, rawToken);
  if (!invite) {
    throw new Error("邀请链接无效、已被使用或已过期");
  }
  const username = input.username.trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,64}$/.test(username)) {
    throw new Error("用户名/邮箱格式不合法（3-64位字母、数字、._@-）");
  }
  if (username === "owner") {
    throw new Error("不能使用保留用户名 owner");
  }
  if (input.password.length < 8) {
    throw new Error("密码长度至少 8 位");
  }

  const existing = await getUserByUsername(db, username);
  if (existing) {
    throw new Error("该用户名/邮箱已被使用");
  }

  // User ID must not contain ':' per @cloudflare/workers-oauth-provider rule
  const userId = randomId("usr");
  const passwordHash = await hashPassword(input.password);
  const nowIso = new Date().toISOString();
  const tz = input.timezone?.trim() || "Asia/Shanghai";
  const displayName = input.displayName.trim() || invite.label;

  // Atomically mark invite used first to prevent race conditions
  const claimRes = await db
    .prepare(
      "UPDATE invite_tokens SET used_at = ?, used_by_user_id = ? WHERE token_hash = ? AND used_at IS NULL",
    )
    .bind(nowIso, userId, invite.token_hash)
    .run();
  if ((claimRes.meta.changes ?? 0) === 0) {
    throw new Error("邀请链接已被使用");
  }

  await db
    .prepare(
      `INSERT INTO users (
        user_id, username, display_name, role, password_hash, timezone,
        garmin_is_cn, garmin_token_status, status, created_at, updated_at
      ) VALUES (?, ?, ?, 'member', ?, ?, 1, 'unlinked', 'active', ?, ?)`,
    )
    .bind(userId, username, displayName, passwordHash, tz, nowIso, nowIso)
    .run();

  return (await getUserById(db, userId))!;
}

export async function listAllUsersWithStats(db: D1Database) {
  const res = await db
    .prepare(
      `SELECT
        u.user_id, u.username, u.display_name, u.role, u.timezone,
        u.garmin_is_cn, u.garmin_email, u.garmin_token_status, u.garmin_last_error,
        u.garmin_last_sync_at, u.status, u.created_at,
        (SELECT COUNT(*) FROM activities a WHERE a.user_id = u.user_id) AS activity_count,
        (SELECT COUNT(*) FROM daily_metrics d WHERE d.user_id = u.user_id) AS daily_count,
        (SELECT COUNT(*) FROM mcp_event_subscriptions s WHERE s.user_id = u.user_id AND s.status = 'active') AS active_subs
       FROM users u
       ORDER BY CASE WHEN u.role = 'owner' THEN 0 ELSE 1 END, u.created_at ASC`,
    )
    .all<Record<string, unknown>>();
  return res.results ?? [];
}

export async function rotateUserPat(
  db: D1Database,
  userId: string,
): Promise<{ rawToken: string; prefix: string }> {
  const rawToken = `gcn_pat_${randomToken(28)}`;
  const hash = await sha256Hex(rawToken);
  const prefix = `${rawToken.slice(0, 14)}…`;
  const nowIso = new Date().toISOString();
  await db
    .prepare("UPDATE users SET pat_hash = ?, pat_prefix = ?, updated_at = ? WHERE user_id = ?")
    .bind(hash, prefix, nowIso, userId)
    .run();
  return { rawToken, prefix };
}

export async function saveUserGarminTokens(
  env: Env,
  userId: string,
  input: { isCn: boolean; garminEmail?: string | null; rawTokensJson: string },
  expectedTokenVersion?: string | null,
): Promise<boolean> {
  const enc = await encryptSecret(getTokenEncryptionKey(env), input.rawTokensJson);
  const nowIso = new Date().toISOString();
  const tokenVersion = randomId("tok");
  const statement = expectedTokenVersion === undefined
    ? env.DB.prepare(
        `UPDATE users
     SET garmin_is_cn = ?,
         garmin_email = COALESCE(?, garmin_email),
         garmin_tokens_enc = ?,
         garmin_token_version = ?,
         garmin_token_status = 'ok',
         garmin_last_error = NULL,
         garmin_consecutive_errors = 0,
         updated_at = ?
     WHERE user_id = ?`,
      ).bind(input.isCn ? 1 : 0, input.garminEmail ?? null, enc, tokenVersion, nowIso, userId)
    : expectedTokenVersion === null
      ? env.DB.prepare(
          `UPDATE users
           SET garmin_is_cn = ?, garmin_email = COALESCE(?, garmin_email),
               garmin_tokens_enc = ?, garmin_token_version = ?, garmin_token_status = 'ok',
               garmin_last_error = NULL, garmin_consecutive_errors = 0, updated_at = ?
           WHERE user_id = ? AND garmin_token_version IS NULL AND garmin_tokens_enc IS NULL`,
        ).bind(input.isCn ? 1 : 0, input.garminEmail ?? null, enc, tokenVersion, nowIso, userId)
      : env.DB.prepare(
          `UPDATE users
           SET garmin_is_cn = ?, garmin_email = COALESCE(?, garmin_email),
               garmin_tokens_enc = ?, garmin_token_version = ?, garmin_token_status = 'ok',
               garmin_last_error = NULL, garmin_consecutive_errors = 0, updated_at = ?
           WHERE user_id = ? AND garmin_token_version = ? AND garmin_tokens_enc IS NOT NULL`,
        ).bind(input.isCn ? 1 : 0, input.garminEmail ?? null, enc, tokenVersion, nowIso, userId, expectedTokenVersion);
  if (expectedTokenVersion === undefined) {
    const results = await env.DB.batch([
      statement,
      env.DB.prepare(`UPDATE sync_requests SET status = 'failed', completed_at = ?, result_json = ?
        WHERE user_id = ? AND status IN ('pending', 'running')`)
        .bind(nowIso, JSON.stringify({ error: "Garmin account binding replaced" }), userId),
    ]);
    return Boolean(results[0]?.meta.changes);
  }
  const result = await statement.run();
  return (result.meta.changes ?? 0) > 0;
}

export async function getUserDecryptedGarminTokens(
  env: Env,
  userId: string,
): Promise<{ is_cn: boolean; tokens_json: string | null; token_version: string | null; timezone: string } | null> {
  const user = await getUserById(env.DB, userId);
  if (!user || user.status !== "active") return null;
  const tokensJson = user.garmin_tokens_enc
    ? await decryptSecret(getTokenEncryptionKey(env), user.garmin_tokens_enc)
    : null;
  return {
    is_cn: user.garmin_is_cn === 1,
    tokens_json: tokensJson,
    token_version: user.garmin_token_version,
    timezone: user.timezone || "Asia/Shanghai",
  };
}

export async function listActiveSyncUsers(db: D1Database) {
  const res = await db
    .prepare(
      `SELECT user_id, timezone, garmin_is_cn, garmin_token_status, garmin_last_sync_at,
              CASE WHEN garmin_tokens_enc IS NOT NULL THEN 1 ELSE 0 END AS has_db_tokens
       FROM users
       WHERE status = 'active'
         AND (garmin_tokens_enc IS NOT NULL OR (user_id = 'owner' AND garmin_token_version IS NULL))`,
    )
    .all<{
      user_id: string;
      timezone: string;
      garmin_is_cn: number;
      garmin_token_status: string;
      garmin_last_sync_at: string | null;
      has_db_tokens: number;
    }>();
  return res.results ?? [];
}

export async function updateUserSyncHealth(
  db: D1Database,
  userId: string,
  tokenStatus: string,
  lastError: string | null,
  tokenVersion: string | null,
): Promise<UserRow | null> {
  const nowIso = new Date().toISOString();
  const user = await db
    .prepare(
      `UPDATE users
       SET garmin_token_status = ?,
           garmin_last_error = ?,
           garmin_consecutive_errors = CASE WHEN ? = 'ok' THEN 0 ELSE garmin_consecutive_errors + 1 END,
           updated_at = ?
       WHERE user_id = ? AND ${currentGarminBinding}
       RETURNING *`,
    )
    .bind(tokenStatus, lastError, tokenStatus, nowIso, userId, tokenVersion)
    .first<UserRow>();
  if (!user || user.status !== "active") return null;
  if ((user.garmin_token_version ?? null) !== tokenVersion) return null;
  return user;
}

export async function setUserStatus(
  db: D1Database,
  userId: string,
  status: "active" | "disabled",
): Promise<void> {
  if (userId === "owner") throw new Error("Cannot disable owner");
  const nowIso = new Date().toISOString();
  await db
    .prepare("UPDATE users SET status = ?, updated_at = ? WHERE user_id = ?")
    .bind(status, nowIso, userId)
    .run();
  if (status === "disabled") {
    await db.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(userId).run();
    await db
      .prepare("UPDATE mcp_event_subscriptions SET status = 'revoked', updated_at = ? WHERE user_id = ?")
      .bind(nowIso, userId)
      .run();
  }
}

export async function wipeUserGarminData(db: D1Database, userId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await db.batch([
    db.prepare("DELETE FROM activities WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM daily_metrics WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM body_measurements WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM gear WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM coach_memory WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM mcp_event_subscriptions WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM mcp_events_log WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM sync_requests WHERE user_id = ?").bind(userId),
    db
      .prepare(
        `UPDATE users
         SET garmin_tokens_enc = NULL,
             garmin_token_version = lower(hex(randomblob(16))),
             garmin_email = NULL,
             garmin_token_status = 'unlinked',
             garmin_last_error = NULL,
             garmin_consecutive_errors = 0,
             garmin_last_sync_at = NULL,
             updated_at = ?
         WHERE user_id = ?`,
      )
      .bind(nowIso, userId),
  ]);
}
