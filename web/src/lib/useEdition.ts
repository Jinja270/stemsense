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

export interface UseEditionResult {
  edition: AppEdition;
  isResolved: boolean;
  lanEnabled: boolean;
  lanIp: string | null;
  dbReady: boolean;
  isUrlOverride: boolean;
}

export function useEdition(): UseEditionResult {
  const [state, setState] = useState<UseEditionResult>({
    edition: "both",
    isResolved: false,
    lanEnabled: false,
    lanIp: null,
    dbReady: false,
    isUrlOverride: false,
  });

  useEffect(() => {
    let active = true;
    const urlEdition = getUrlEdition();
    const envEdition = getEnvEdition();

    if (urlEdition) {
      setState({
        edition: urlEdition,
        isResolved: true,
        lanEnabled: false,
        lanIp: null,
        dbReady: false,
        isUrlOverride: true,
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
          }));
        })
        .catch(() => {
          // ignore if backend is offline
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
      });
      void fetchEdition()
        .then((meta: EditionResponse) => {
          hydrateSupabaseFromEdition(meta);
          if (!active) return;
          setState((prev) => ({
            ...prev,
            lanEnabled: meta.lan_enabled,
            lanIp: meta.lan_ip,
            dbReady: meta.db_ready,
          }));
        })
        .catch(() => {
          // ignore
        });
      return () => {
        active = false;
      };
    }

    void fetchEdition()
      .then((meta: EditionResponse) => {
        hydrateSupabaseFromEdition(meta);
        if (!active) return;
        setState({
          edition: meta.edition || "both",
          isResolved: true,
          lanEnabled: meta.lan_enabled,
          lanIp: meta.lan_ip,
          dbReady: meta.db_ready,
          isUrlOverride: false,
        });
      })
      .catch(() => {
        if (!active) return;
        setState({
          edition: "both",
          isResolved: true,
          lanEnabled: false,
          lanIp: null,
          dbReady: false,
          isUrlOverride: false,
        });
      });

    return () => {
      active = false;
    };
  }, []);

  return state;
}
