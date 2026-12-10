const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function sha256Raw(data: string | Uint8Array): Promise<Uint8Array> {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(digest);
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  return toHex(await sha256Raw(data));
}

export async function hmacSha256Raw(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(sig);
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const sig = await hmacSha256Raw(encoder.encode(secret), message);
  return toHex(sig);
}

export async function signStandardWebhook(
  whsecSecret: string,
  webhookId: string,
  webhookTimestamp: string,
  rawBody: string,
): Promise<string> {
  const b64 = whsecSecret.startsWith("whsec_") ? whsecSecret.slice("whsec_".length) : whsecSecret;
  const keyBytes = fromBase64(b64);
  const payload = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const rawSig = await hmacSha256Raw(keyBytes, payload);
  return `v1,${toBase64(rawSig)}`;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i]! ^ bBytes[i]!;
  }
  return diff === 0;
}

export async function buildSignedIngestHeaders(
  secret: string,
  method: string,
  pathAndQuery: string,
  rawBody: string,
): Promise<Record<string, string>> {
  const ts = String(Math.floor(Date.now() / 1000));
  const bodyHash = await sha256Hex(rawBody);
  const signingInput = `${ts}.${method.toUpperCase()}.${pathAndQuery}.${bodyHash}`;
  const sig = await hmacSha256Hex(secret, signingInput);
  return {
    "Content-Type": "application/json",
    "X-Ingest-Timestamp": ts,
    "X-Ingest-Signature": `v1=${sig}`,
  };
}

export async function verifyIngestSignature(
  secret: string,
  request: Request,
  rawBody: string,
  maxSkewSeconds = 300,
): Promise<boolean> {
  if (!secret) return false;
  const ts = request.headers.get("X-Ingest-Timestamp");
  const sigHeader = request.headers.get("X-Ingest-Signature");
  if (!ts || !sigHeader || !sigHeader.startsWith("v1=")) {
    return false;
  }
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > maxSkewSeconds) {
    return false;
  }
  const url = new URL(request.url);
  const pathAndQuery = `${url.pathname}${url.search}`;
  const bodyHash = await sha256Hex(rawBody);
  const signingInput = `${ts}.${request.method.toUpperCase()}.${pathAndQuery}.${bodyHash}`;
  const expected = await hmacSha256Hex(secret, signingInput);
  return timingSafeEqual(sigHeader.slice(3), expected);
}

/** PBKDF2-SHA256 password hashing (100,000 iterations, 16-byte random salt). */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const iterations = 100_000;
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    256,
  );
  return `pbkdf2$${iterations}$${toBase64(salt)}$${toBase64(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
  const salt = fromBase64(parts[2]!);
  const expectedB64 = parts[3]!;
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    256,
  );
  return timingSafeEqual(toBase64(new Uint8Array(bits)), expectedB64);
}

/** AES-256-GCM symmetric encryption for storing per-user garmin_tokens.json at rest in D1. */
export async function encryptSecret(masterKey: string, plaintext: string): Promise<string> {
  const keyBytes = await sha256Raw(masterKey);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext));
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(ct))}`;
}

export async function decryptSecret(masterKey: string, encoded: string): Promise<string> {
  const parts = encoded.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format");
  }
  const keyBytes = await sha256Raw(masterKey);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const iv = fromBase64(parts[1]!);
  const ct = fromBase64(parts[2]!);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return decoder.decode(pt);
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export async function hashCanonical(value: unknown): Promise<string> {
  return sha256Hex(canonicalJson(value));
}

export function randomId(prefix: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${toHex(bytes)}`;
}

export function randomToken(byteLen = 24): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}
