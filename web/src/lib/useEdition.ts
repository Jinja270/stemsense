"use client";

import { useEffect, useState } from "react";
import {
  type AppEdition,
  type EditionResponse,
  fetchEdition,
  setTeacherApiToken,
} from "@/lib/lmsClient";
import { configureSupabaseRuntime } from "@/lib/supabaseClient";

function parseEdition(raw?: string | null): AppEdition | null {
  if (!raw) return null;
  const val = raw.trim().toLowerCase();
  if (val === "teacher" || val === "student" || val === "both") {
    return val;
  }
  return null;
}

function getEnvEdition(): AppEdition | null {
  return parseEdition(process.env.NEXT_PUBLIC_STEMSENSE_EDITION);
}

function getUrlEdition(): AppEdition | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    return parseEdition(params.get("edition"));
  } catch {
    return null;
  }
}

function hydrateSupabaseFromEdition(meta: EditionResponse): void {
  setTeacherApiToken(meta.teacher_api_token ?? null);
  if (meta.supabase_url && meta.supabase_publishable_key) {
    configureSupabaseRuntime(meta.supabase_url, meta.supabase_publishable_key);
  }
}

function getPortFallbackEdition(): AppEdition | null {
  if (typeof window === "undefined") return null;
  try {
    if (window.location.port === "3001") return "student";
  } catch {
    return null;
  }
  return null;
}

export interface UseEditionResult {
  edition: AppEdition;
  isResolved: boolean;
  lanEnabled: boolean;
  lanIp: string | null;
  dbReady: boolean;
  isUrlOverride: boolean;
  offlineError: boolean;
}

export function useEdition(): UseEditionResult {
  const [state, setState] = useState<UseEditionResult>({
    edition: "both",
    isResolved: false,
    lanEnabled: false,
    lanIp: null,
    dbReady: false,
    isUrlOverride: false,
    offlineError: false,
  });

  useEffect(() => {
    let active = true;
    const urlEdition = getUrlEdition();
    const envEdition = getEnvEdition();
    const portFallback = getPortFallbackEdition();

    if (urlEdition) {
      setState({
        edition: urlEdition,
        isResolved: true,
        lanEnabled: false,
        lanIp: null,
        dbReady: false,
        isUrlOverride: true,
        offlineError: false,
      });
      // Still fetch metadata (lanEnabled/lanIp/dbReady + runtime Supabase config) without overriding ?edition=
      void fetchEdition()
        .then((meta: EditionResponse) => {
          hydrateSupabaseFromEdition(meta);
          if (!active) return;
          setState((prev) => ({
            ...prev,
            lanEnabled: meta.lan_enabled,
            lanIp: meta.lan_ip,
            dbReady: meta.db_ready,
            offlineError: false,
          }));
        })
        .catch(() => {
          if (!active) return;
          setState((prev) => ({
            ...prev,
            offlineError: true,
          }));
        });
      return () => {
        active = false;
      };
    }

    if (envEdition) {
      setState({
        edition: envEdition,
        isResolved: true,
        lanEnabled: false,
        lanIp: null,
        dbReady: false,
        isUrlOverride: false,
        offlineError: false,
      });
    }

    void fetchEdition()
      .then((meta: EditionResponse) => {
        hydrateSupabaseFromEdition(meta);
        if (!active) return;
        setState({
          edition: parseEdition(meta.edition) || envEdition || portFallback || "both",
          isResolved: true,
          lanEnabled: meta.lan_enabled,
          lanIp: meta.lan_ip,
          dbReady: meta.db_ready,
          isUrlOverride: false,
          offlineError: false,
        });
      })
      .catch(() => {
        if (!active) return;
        setState({
          edition: envEdition || portFallback || "both",
          isResolved: true,
          lanEnabled: false,
          lanIp: null,
          dbReady: false,
          isUrlOverride: false,
          offlineError: true,
        });
      });

    return () => {
      active = false;
    };
  }, []);

  return state;
}
