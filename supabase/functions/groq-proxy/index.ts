// Zero-dependency Supabase Edge Function: groq-proxy
// Uses ONLY native Deno.serve + fetch() (no external imports).
// Deploy with verify_jwt: false so sb_publishable_... keys work without legacy JWT rejection.

const GROQ_ORIGIN = "https://api.groq.com";
const MAX_BODY_BYTES = 15 * 1024 * 1024; // 15 MB
const UPSTREAM_TIMEOUT_MS = 45_000;

const CHAT_PATH = "/openai/v1/chat/completions";
const TRANSCRIPTION_PATH = "/openai/v1/audio/transcriptions";

const ALLOWED_CHAT_MODELS = new Set<string>([
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "llama-3.3-70b-versatile",
]);

const ALLOWED_STT_MODEL = "whisper-large-v3-turbo";

const RETRYABLE_STATUSES = new Set<number>([429, 502, 503, 504]);

// Lightweight in-memory per-IP rate limiter (fixed 60s window).
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const MAX_RATE_ENTRIES = 1024;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

let poolCursor = 0;

function corsHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info, x-stainless-os, x-stainless-lang, x-stainless-package-version, x-stainless-runtime, x-stainless-runtime-version, x-stainless-arch, x-stainless-retry-count, x-stainless-read-timeout",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  });
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return headers;
}

function jsonError(
  status: number,
  message: string,
  type = "proxy_error",
  extraHeaders?: Record<string, string>,
): Response {
  const headers = corsHeaders({
    "Content-Type": "application/json; charset=utf-8",
    ...(extraHeaders ?? {}),
  });
  return new Response(JSON.stringify({ error: { message, type } }), {
    status,
    headers,
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    const av = i < ab.length ? ab[i] : 0;
    const bv = i < bb.length ? bb[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}

function getAllowedPublicKeys(): string[] {
  const candidates = [
    Deno.env.get("STEMSENSE_PUBLIC_KEY") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function isAuthorized(req: Request, allowedKeys: string[]): boolean {
  const apiKeyHeader = (req.headers.get("apikey") ?? "").trim();
  const authHeader = (req.headers.get("authorization") ?? "").trim();
  let bearerToken = "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    bearerToken = authHeader.slice(7).trim();
  }

  for (const expected of allowedKeys) {
    if (apiKeyHeader && timingSafeEqualStr(apiKeyHeader, expected)) {
      return true;
    }
    if (bearerToken && timingSafeEqualStr(bearerToken, expected)) {
      return true;
    }
  }
  return false;
}

function getGroqKeyPool(): string[] {
  const rawPool = Deno.env.get("GROQ_API_KEYS") ?? "";
  const rawSingle = Deno.env.get("GROQ_API_KEY") ?? "";
  const parts = [
    ...rawPool.split(","),
    rawSingle,
  ];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      keys.push(trimmed);
    }
  }
  return keys;
}

function getClientIp(req: Request): string {
  const cfIp = (req.headers.get("cf-connecting-ip") ?? "").trim();
  if (cfIp) return cfIp;
  const xff = (req.headers.get("x-forwarded-for") ?? "").trim();
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = (req.headers.get("x-real-ip") ?? "").trim();
  if (realIp) return realIp;
  return "unknown";
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterS: number } {
  const now = Date.now();
  if (rateBuckets.size > MAX_RATE_ENTRIES) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) {
        rateBuckets.delete(k);
      }
    }
  }
  const existing = rateBuckets.get(ip);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterS: 0 };
  }
  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterS = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterS };
  }
  existing.count += 1;
  return { allowed: true, retryAfterS: 0 };
}

function normalizeTargetPath(pathname: string): string {
  let p = pathname || "/";
  if (p.startsWith("/functions/v1/groq-proxy")) {
    p = p.slice("/functions/v1/groq-proxy".length);
  } else if (p.startsWith("/groq-proxy")) {
    p = p.slice("/groq-proxy".length);
  }
  if (!p.startsWith("/")) {
    p = "/" + p;
  }
  if (p.length > 1 && p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  return p;
}

async function readBodyBounded(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: number; message: string }> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const parsedLen = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, status: 413, message: "Request body exceeds 15 MB limit." };
    }
  }

  if (!req.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, message: "Request body exceeds 15 MB limit." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, message: "Failed to read request body." };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

function buildUpstreamResponseHeaders(upstream: Response): Headers {
  const headers = corsHeaders();
  for (const name of ["content-type", "retry-after", "x-request-id"]) {
    const val = upstream.headers.get(name);
    if (val) headers.set(name, val);
  }
  upstream.headers.forEach((value, key) => {
    if (key.toLowerCase().startsWith("x-ratelimit-")) {
      headers.set(key, value);
    }
  });
  return headers;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const allowedPublicKeys = getAllowedPublicKeys();
  if (allowedPublicKeys.length === 0) {
    return jsonError(503, "Proxy authentication is not configured.", "configuration_error");
  }

  if (!isAuthorized(req, allowedPublicKeys)) {
    return jsonError(401, "Unauthorized caller.", "auth_error");
  }

  if (req.method !== "POST") {
    return jsonError(405, "Only POST requests are supported.", "method_not_allowed");
  }

  const url = new URL(req.url);
  const targetPath = normalizeTargetPath(url.pathname);
  if (targetPath !== CHAT_PATH && targetPath !== TRANSCRIPTION_PATH) {
    return jsonError(403, "Requested upstream path is not allowed.", "forbidden");
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip);
  if (!rl.allowed) {
    return jsonError(
      429,
      "Rate limit exceeded. Please slow down.",
      "rate_limit_error",
      { "Retry-After": String(rl.retryAfterS) },
    );
  }

  const bodyResult = await readBodyBounded(req, MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonError(
      bodyResult.status,
      bodyResult.message,
      bodyResult.status === 413 ? "payload_too_large" : "invalid_request",
    );
  }
  const rawBytes = bodyResult.bytes;
  if (rawBytes.byteLength === 0) {
    return jsonError(400, "Request body must not be empty.", "invalid_request");
  }

  let upstreamContentType = req.headers.get("content-type") ?? "application/json";

  if (targetPath === CHAT_PATH) {
    let parsed: unknown;
    try {
      const text = new TextDecoder().decode(rawBytes);
      parsed = JSON.parse(text);
    } catch {
      return jsonError(400, "Invalid JSON request body.", "invalid_request");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonError(400, "JSON body must be an object.", "invalid_request");
    }
    const model = (parsed as Record<string, unknown>).model;
    if (typeof model !== "string" || !ALLOWED_CHAT_MODELS.has(model)) {
      return jsonError(403, "Requested model is not allowed by proxy policy.", "forbidden");
    }
    upstreamContentType = "application/json";
  } else {
    const contentType = req.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return jsonError(
        400,
        "Audio transcription requests must use multipart/form-data.",
        "invalid_request",
      );
    }
    let form: FormData;
    try {
      const cloneReq = new Request(req.url, {
        method: "POST",
        headers: { "content-type": contentType },
        body: rawBytes,
      });
      form = await cloneReq.formData();
    } catch {
      return jsonError(400, "Malformed multipart form upload.", "invalid_request");
    }
    const model = form.get("model");
    if (typeof model !== "string" || model !== ALLOWED_STT_MODEL) {
      return jsonError(403, "Requested transcription model is not allowed by proxy policy.", "forbidden");
    }
    upstreamContentType = contentType;
  }

  const groqKeys = getGroqKeyPool();
  if (groqKeys.length === 0) {
    return jsonError(
      503,
      "Server-side Groq API keys are not configured on the proxy.",
      "configuration_error",
    );
  }

  const startIdx = poolCursor % groqKeys.length;
  poolCursor = (startIdx + 1) % groqKeys.length;
  const rotatedKeys = [...groqKeys.slice(startIdx), ...groqKeys.slice(0, startIdx)];
  const upstreamUrl = `${GROQ_ORIGIN}${targetPath}`;

  let lastResponse: Response | null = null;
  let lastErrorWasTimeout = false;

  for (let i = 0; i < rotatedKeys.length; i++) {
    const key = rotatedKeys[i];
    const isLast = i === rotatedKeys.length - 1;
    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": upstreamContentType,
        },
        body: rawBytes,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      if (RETRYABLE_STATUSES.has(upstreamRes.status) && !isLast) {
        try {
          await upstreamRes.body?.cancel();
        } catch {
          // ignore body cancel error
        }
        continue;
      }

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: buildUpstreamResponseHeaders(upstreamRes),
      });
    } catch (err) {
      lastErrorWasTimeout =
        err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError");
      lastResponse = null;
      if (!isLast) {
        continue;
      }
    }
  }

  if (lastResponse) {
    return new Response(lastResponse.body, {
      status: lastResponse.status,
      headers: buildUpstreamResponseHeaders(lastResponse),
    });
  }

  return jsonError(
    lastErrorWasTimeout ? 504 : 502,
    lastErrorWasTimeout
      ? "Upstream Groq request timed out."
      : "Unable to reach upstream Groq API.",
    "upstream_error",
  );
});
