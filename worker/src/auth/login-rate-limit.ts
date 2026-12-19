import { sha256Hex } from "../crypto";
import type { Env } from "../types";

const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

async function bucketKeys(request: Request, username: string): Promise<[string, string]> {
  const ip = (request.headers.get("CF-Connecting-IP") ?? "unknown").trim().toLowerCase();
  const normalizedUsername = username.trim().toLowerCase() || "owner";
  const [accountKey, ipKey] = await Promise.all([
    sha256Hex(`account\n${ip}\n${normalizedUsername}`),
    sha256Hex(`ip\n${ip}`),
  ]);
  return [`account:${accountKey}`, `ip:${ipKey}`];
}

async function incrementBucket(env: Env, bucketKey: string, now: Date): Promise<number> {
  const nowIso = now.toISOString();
  const resetBefore = new Date(now.getTime() - WINDOW_MS).toISOString();
  const row = await env.DB.prepare(
    `INSERT INTO login_rate_limits (bucket_key, attempts, window_started_at)
     VALUES (?, 1, ?)
     ON CONFLICT(bucket_key) DO UPDATE SET
       attempts = CASE WHEN login_rate_limits.window_started_at <= ? THEN 1 ELSE login_rate_limits.attempts + 1 END,
       window_started_at = CASE WHEN login_rate_limits.window_started_at <= ? THEN excluded.window_started_at ELSE login_rate_limits.window_started_at END
     RETURNING attempts`,
  )
    .bind(bucketKey, nowIso, resetBefore, resetBefore)
    .first<{ attempts: number }>();
  return row?.attempts ?? MAX_ATTEMPTS + 1;
}

export async function registerLoginAttempt(env: Env, request: Request, username: string): Promise<boolean> {
  const keys = await bucketKeys(request, username);
  const now = new Date();
  await env.DB.prepare("DELETE FROM login_rate_limits WHERE window_started_at <= ?")
    .bind(new Date(now.getTime() - WINDOW_MS).toISOString())
    .run();
  const counts = await Promise.all(keys.map((key) => incrementBucket(env, key, now)));
  return counts.some((count) => count > MAX_ATTEMPTS);
}

export async function clearLoginFailures(env: Env, request: Request, username: string): Promise<void> {
  const keys = await bucketKeys(request, username);
  await env.DB.batch(keys.map((key) => env.DB.prepare("DELETE FROM login_rate_limits WHERE bucket_key = ?").bind(key)));
}
