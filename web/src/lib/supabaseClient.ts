"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const BUILD_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
const BUILD_SUPABASE_PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || "";

let runtimeSupabaseUrl = "";
let runtimeSupabasePublishableKey = "";
let cachedClient: SupabaseClient | null | undefined;
let cachedConfigKey = "";
const configListeners = new Set<() => void>();

function isUnsafeSupabaseKey(raw: string): boolean {
  const key = raw.trim();
  if (!key) return false;
  if (key.toLowerCase().includes("service_role")) return true;
  // Also guard against raw JWTs whose payload declares role=service_role
  const parts = key.split(".");
  if (parts.length === 3 && typeof atob === "function") {
    try {
      const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
      const payload = JSON.parse(atob(padded)) as { role?: unknown };
      if (String(payload?.role || "").toLowerCase() === "service_role") {
        return true;
      }
    } catch {
      // Non-JWT or malformed segment — safe to ignore
    }
  }
  return false;
}

function resolveSupabaseConfig(): { url: string; key: string } {
  const url = BUILD_SUPABASE_URL || runtimeSupabaseUrl;
  const candidateKey = BUILD_SUPABASE_PUBLISHABLE_KEY || runtimeSupabasePublishableKey;
  const key = candidateKey && !isUnsafeSupabaseKey(candidateKey) ? candidateKey : "";
  return { url, key };
}

function getEffectiveConfigKey(): string {
  const { url, key } = resolveSupabaseConfig();
  return url && key ? `${url}::${key}` : "";
}

function notifyConfigListeners(): void {
  configListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Never let a single subscriber break config propagation
    }
  });
}

/**
 * Hydrate public Supabase configuration at runtime (e.g. from GET /api/v1/edition
 * inside compiled desktop installers without build-time env vars).
 * Build-time NEXT_PUBLIC_SUPABASE_* values always retain highest priority.
 * Keys containing `service_role` are strictly rejected.
 */
export function configureSupabaseRuntime(
  url: string | null | undefined,
  publishableKey: string | null | undefined
): boolean {
  const nextUrl = typeof url === "string" ? url.trim() : "";
  const nextKey = typeof publishableKey === "string" ? publishableKey.trim() : "";
  if (!nextUrl || !nextKey) return false;
  if (isUnsafeSupabaseKey(nextKey)) {
    if (typeof console !== "undefined") {
      console.error("[STEMSense] Rejected unsafe Supabase runtime key (service_role is forbidden in browser).");
    }
    return false;
  }

  const prevEffectiveKey = getEffectiveConfigKey();
  runtimeSupabaseUrl = nextUrl;
  runtimeSupabasePublishableKey = nextKey;
  const nextEffectiveKey = getEffectiveConfigKey();

  if (nextEffectiveKey !== prevEffectiveKey) {
    cachedClient = undefined;
    cachedConfigKey = "";
    notifyConfigListeners();
    return true;
  }
  return false;
}

export function subscribeSupabaseConfig(listener: () => void): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getEffectiveConfigKey());
}

export function getSupabaseClient(): SupabaseClient | null {
  const { url, key } = resolveSupabaseConfig();
  const configKey = url && key ? `${url}::${key}` : "";
  if (cachedClient !== undefined && configKey === cachedConfigKey) {
    return cachedClient;
  }
  cachedConfigKey = configKey;
  if (!configKey) {
    cachedClient = null;
    return null;
  }
  cachedClient = createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: "stemsense.supabase.auth.v1",
    },
  });
  return cachedClient;
}
