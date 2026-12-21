import { constantTimeEqual, HttpError } from "./http.ts";

const encoder = new TextEncoder();

export interface WebLoginConfig {
  username: string;
  saltHex: string;
  passwordHashHex: string;
  iterations: number;
  sessionSecret: string;
  ttlSeconds: number;
  ownerId: string;
}

export interface WebSession {
  username: string;
  ownerId: string;
  role: "owner";
  issuedAt: number;
  expiresAt: number;
  sessionId: string;
}

export interface WebLoginResult {
  token: string;
  token_type: "Bearer";
  expires_in: number;
  expires_at: string;
  user: {
    username: string;
    role: "owner";
  };
}

function env(name: string): string | undefined {
  return Deno.env.get(name)?.trim();
}

export function isWebLoginConfigured(): boolean {
  return Boolean(
    env("WEB_LOGIN_USERNAME") &&
      env("WEB_LOGIN_PASSWORD_SALT") &&
      env("WEB_LOGIN_PASSWORD_HASH") &&
      env("WEB_LOGIN_PASSWORD_ITERATIONS") &&
      env("WEB_SESSION_SECRET"),
  );
}

export function getWebLoginConfig(): WebLoginConfig {
  const username = env("WEB_LOGIN_USERNAME");
  const saltHex = env("WEB_LOGIN_PASSWORD_SALT");
  const passwordHashHex = env("WEB_LOGIN_PASSWORD_HASH");
  const iterationsRaw = env("WEB_LOGIN_PASSWORD_ITERATIONS");
  const sessionSecret = env("WEB_SESSION_SECRET");
  const ttlRaw = env("WEB_SESSION_TTL_SECONDS");
  const iterations = Number(iterationsRaw);
  const ttl = Number(ttlRaw || "604800");
  if (
    !username || !saltHex || !passwordHashHex || !sessionSecret ||
    !Number.isInteger(iterations) || iterations < 100_000 ||
    !/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(passwordHashHex) ||
    sessionSecret.length < 16
  ) {
    throw new HttpError(500, "Server misconfigured: web login is not configured");
  }
  return {
    username,
    saltHex,
    passwordHashHex: passwordHashHex.toLowerCase(),
    iterations,
    sessionSecret,
    ttlSeconds: Number.isFinite(ttl) && ttl >= 60
      ? Math.floor(ttl)
      : 604800,
    ownerId: env("DEFAULT_OWNER_ID") || "default",
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) {
    throw new HttpError(500, "Server misconfigured: invalid web password hash");
  }
  const bytes = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function pbkdf2HashHex(
  password: string,
  saltHex: string,
  iterations: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: hexToBytes(saltHex),
      iterations,
    },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

function b64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (value.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new HttpError(401, "Unauthorized: malformed session token");
  }
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function b64urlJson(value: unknown): string {
  return b64urlEncode(encoder.encode(JSON.stringify(value)));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function passwordVersion(config: WebLoginConfig): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(
      `${config.saltHex}:${config.passwordHashHex}:${config.iterations}`,
    ),
  );
  return bytesToHex(new Uint8Array(digest)).slice(0, 16);
}

export async function verifyWebCredentials(
  username: string,
  password: string,
): Promise<WebLoginConfig | null> {
  const config = getWebLoginConfig();
  const derived = await pbkdf2HashHex(password, config.saltHex, config.iterations);
  const usernameMatches = constantTimeEqual(username, config.username);
  const passwordMatches = constantTimeEqual(derived, config.passwordHashHex);
  return usernameMatches && passwordMatches ? config : null;
}

export async function createWebSession(
  config: WebLoginConfig,
): Promise<WebLoginResult> {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + config.ttlSeconds;
  const header = b64urlJson({ alg: "HS256", typ: "JWT" });
  const payload = b64urlJson({
    iss: "ai-knowledge-base",
    sub: config.username,
    owner_id: config.ownerId,
    role: "owner",
    iat: now,
    exp,
    jti: crypto.randomUUID(),
    pwv: await passwordVersion(config),
  });
  const signingInput = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(config.sessionSecret),
    encoder.encode(signingInput),
  );
  const token = `${signingInput}.${b64urlEncode(new Uint8Array(signature))}`;
  return {
    token,
    token_type: "Bearer",
    expires_in: config.ttlSeconds,
    expires_at: new Date(exp * 1000).toISOString(),
    user: { username: config.username, role: "owner" },
  };
}

export async function verifyWebSession(token: string): Promise<WebSession> {
  const config = getWebLoginConfig();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new HttpError(401, "Unauthorized: invalid session token");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let signature: Uint8Array<ArrayBuffer>;
  try {
    signature = b64urlDecode(signatureB64);
  } catch {
    throw new HttpError(401, "Unauthorized: malformed session token");
  }
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(config.sessionSecret),
    signature,
    encoder.encode(`${headerB64}.${payloadB64}`),
  );
  if (!valid) {
    throw new HttpError(401, "Unauthorized: invalid session token");
  }

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(payloadB64)));
  } catch {
    throw new HttpError(401, "Unauthorized: malformed session token");
  }
  if (header.alg !== "HS256") {
    throw new HttpError(401, "Unauthorized: invalid session token");
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = Number(payload.exp);
  const iat = Number(payload.iat);
  if (
    payload.iss !== "ai-knowledge-base" || payload.role !== "owner" ||
    !Number.isFinite(exp) || !Number.isFinite(iat) || exp <= now ||
    exp <= iat
  ) {
    throw new HttpError(401, "Unauthorized: session token is invalid or has expired");
  }
  if (payload.sub !== config.username) {
    throw new HttpError(401, "Unauthorized: session token is no longer valid");
  }
  if (payload.pwv !== await passwordVersion(config)) {
    throw new HttpError(401, "Unauthorized: session token is no longer valid");
  }
  if (payload.owner_id !== config.ownerId) {
    throw new HttpError(401, "Unauthorized: session token is no longer valid");
  }
  return {
    username: config.username,
    ownerId: config.ownerId,
    role: "owner",
    issuedAt: iat,
    expiresAt: exp,
    sessionId: String(payload.jti ?? ""),
  };
}

export async function webLogin(
  username: string,
  password: string,
): Promise<WebLoginResult | null> {
  const config = await verifyWebCredentials(username, password);
  if (!config) return null;
  return await createWebSession(config);
}

export function webLogout(): { ok: true } {
  // Sessions are stateless signed tokens; the frontend discards the token.
  return { ok: true };
}
