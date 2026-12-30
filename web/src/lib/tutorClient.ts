import type {
  PageBlock,
  StudyLanguageCode,
  TutorNarrationResponse,
} from "@/types/stemsense";

const MAX_TUTOR_CACHE_SIZE = 80;
const clientTutorCache = new Map<string, TutorNarrationResponse>();
const inflightTutor = new Map<string, Promise<TutorNarrationResponse>>();
const inflightPageTutor = new Map<string, Promise<Record<string, TutorNarrationResponse>>>();
const TUTOR_FETCH_TIMEOUT_MS = 15000;

function getTutorCache(key: string): TutorNarrationResponse | undefined {
  const hit = clientTutorCache.get(key);
  if (!hit) return undefined;
  clientTutorCache.delete(key);
  clientTutorCache.set(key, hit);
  return hit;
}

function setTutorCache(key: string, value: TutorNarrationResponse): void {
  if (clientTutorCache.has(key)) {
    clientTutorCache.delete(key);
  } else if (clientTutorCache.size >= MAX_TUTOR_CACHE_SIZE) {
    const oldest = clientTutorCache.keys().next().value;
    if (oldest !== undefined) clientTutorCache.delete(oldest);
  }
  clientTutorCache.set(key, value);
}

function makeBaseBlockCacheKey(
  blockId: string,
  lang: StudyLanguageCode,
  style: "teach" | "brief" | "deep"
): string {
  return `block|${blockId}|${lang}|${style}`;
}

export function buildPageContext(blocks: PageBlock[], maxChars = 2400): string {
  const lines: string[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const idx = i + 1;
    if (b.block_type === "text") {
      const txt = (b.text_en || b.text_hi || "").trim();
      if (txt) lines.push(`[${idx} text] ${txt.slice(0, 260)}`);
    } else if (b.block_type === "equation" && b.equation) {
      lines.push(
        `[${idx} equation] latex=${b.equation.latex} | ${(b.equation.spoken_en || "").slice(0, 160)}`
      );
    } else if (b.block_type === "diagram" && b.diagram) {
      lines.push(
        `[${idx} diagram] ${b.diagram.title || "Diagram"}: ${(b.diagram.summary_en || "").slice(0, 200)}`
      );
    } else if (b.block_type === "table" && b.table) {
      const headers = (b.table.headers || []).slice(0, 6).join(", ");
      lines.push(
        `[${idx} table] columns=(${headers}) | ${(b.table.summary_en || "").slice(0, 180)}`
      );
    }
  }
  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;
  const sliced = joined.slice(0, maxChars);
  const lastNl = sliced.lastIndexOf("\n");
  return lastNl > 0 ? sliced.slice(0, lastNl) : sliced;
}

export interface FetchTutorOptions {
  block: PageBlock;
  pageContext: string;
  lang: StudyLanguageCode;
  style?: "teach" | "brief" | "deep";
  nodeLabel?: string;
  nodeDetail?: string;
  previousNodes?: string[];
  nodePosition?: string;
  fallbackText: string;
  signal?: AbortSignal;
}

function makeCacheKey(opts: FetchTutorOptions): string {
  const sig = [
    opts.block.block_id,
    opts.lang,
    opts.style || "teach",
    opts.nodeLabel || "",
    opts.nodeDetail || "",
    opts.nodePosition || "",
    (opts.previousNodes || []).join(">"),
    opts.fallbackText.slice(0, 120),
  ].join("|");
  return sig;
}

function buildLocalFallback(opts: FetchTutorOptions): TutorNarrationResponse {
  return {
    cache_key: `local-${opts.block.block_id}`,
    narration: opts.fallbackText,
    key_concept: "",
    glossary: [],
    tour_steps: [],
    model: "fallback",
    lang: opts.lang,
    style: opts.style || "teach",
    cached: false,
    fallback: true,
  };
}

export async function fetchTutorNarration(
  opts: FetchTutorOptions
): Promise<TutorNarrationResponse> {
  const style = opts.style || "teach";
  const key = makeCacheKey(opts);
  const isBaseBlock =
    !opts.nodeLabel &&
    !opts.nodeDetail &&
    !opts.nodePosition &&
    (!opts.previousNodes || opts.previousNodes.length === 0);
  const baseKey = isBaseBlock ? makeBaseBlockCacheKey(opts.block.block_id, opts.lang, style) : "";

  const existing = getTutorCache(key) || (baseKey ? getTutorCache(baseKey) : undefined);
  if (existing) return existing;

  if (opts.signal?.aborted) {
    return buildLocalFallback(opts);
  }

  const inflight = inflightTutor.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<TutorNarrationResponse> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TUTOR_FETCH_TIMEOUT_MS);
    const onCallerAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onCallerAbort, { once: true });
    try {
      const res = await fetch("/api/v1/tutor/narrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          block: opts.block,
          page_context: opts.pageContext,
          lang: opts.lang,
          style,
          node_label: opts.nodeLabel ?? null,
          node_detail: opts.nodeDetail ?? null,
          previous_nodes: opts.previousNodes ?? [],
          node_position: opts.nodePosition ?? "",
        }),
      });
      if (!res.ok) {
        return buildLocalFallback(opts);
      }
      const data = (await res.json()) as Partial<TutorNarrationResponse>;
      if (!data.narration || typeof data.narration !== "string" || !data.narration.trim()) {
        return buildLocalFallback(opts);
      }
      const normalized: TutorNarrationResponse = {
        cache_key: data.cache_key || key,
        narration: data.narration.trim(),
        key_concept: typeof data.key_concept === "string" ? data.key_concept.trim() : "",
        glossary: Array.isArray(data.glossary) ? data.glossary : [],
        tour_steps: Array.isArray(data.tour_steps) ? data.tour_steps : [],
        model: typeof data.model === "string" ? data.model : "",
        lang: data.lang === "hi" || data.lang === "ta" || data.lang === "te" || data.lang === "ml" || data.lang === "bn" || data.lang === "mr" || data.lang === "kn" ? data.lang : "en",
        style: data.style === "brief" || data.style === "deep" ? data.style : "teach",
        cached: Boolean(data.cached),
        fallback: Boolean(data.fallback),
        skipped: Boolean(data.skipped),
      };
      if (!normalized.fallback) {
        setTutorCache(key, normalized);
        if (baseKey) setTutorCache(baseKey, normalized);
      }
      return normalized;
    } catch {
      return buildLocalFallback(opts);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onCallerAbort);
      inflightTutor.delete(key);
    }
  })();

  inflightTutor.set(key, task);
  return task;
}

export async function fetchPageTutorNarrations(
  blocks: PageBlock[],
  lang: StudyLanguageCode,
  style: "teach" | "brief" | "deep" = "teach",
  signal?: AbortSignal
): Promise<Record<string, TutorNarrationResponse>> {
  if (blocks.length === 0 || signal?.aborted) return {};
  const pageKey = `${blocks.map((b) => b.block_id).join(",")}|${lang}|${style}`;
  const existing = inflightPageTutor.get(pageKey);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<Record<string, TutorNarrationResponse>> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    const onCallerAbort = () => controller.abort();
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    try {
      const res = await fetch("/api/v1/tutor/narrate-page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ blocks, lang, style }),
      });
      if (!res.ok) return {};
      const body = (await res.json()) as { items?: Record<string, Partial<TutorNarrationResponse>> };
      const out: Record<string, TutorNarrationResponse> = {};
      const rawItems = body.items || {};
      for (const [bid, data] of Object.entries(rawItems)) {
        if (!data) continue;
        const narration = typeof data.narration === "string" ? data.narration.trim() : "";
        if (!narration) continue;
        const resolvedLang =
          data.lang === "hi" || data.lang === "ta" || data.lang === "te" || data.lang === "ml" || data.lang === "bn" || data.lang === "mr" || data.lang === "kn"
            ? data.lang
            : "en";
        const resolvedStyle: "teach" | "brief" | "deep" =
          data.style === "brief" || data.style === "deep" ? data.style : style;
        const normalized: TutorNarrationResponse = {
          cache_key: data.cache_key || `page-${bid}`,
          narration,
          key_concept: typeof data.key_concept === "string" ? data.key_concept.trim() : "",
          glossary: Array.isArray(data.glossary) ? data.glossary : [],
          tour_steps: Array.isArray(data.tour_steps) ? data.tour_steps : [],
          model: typeof data.model === "string" ? data.model : "",
          lang: resolvedLang,
          style: resolvedStyle,
          cached: Boolean(data.cached),
          fallback: Boolean(data.fallback),
          skipped: Boolean(data.skipped),
        };
        out[bid] = normalized;
        if (!normalized.fallback && !normalized.skipped) {
          setTutorCache(makeBaseBlockCacheKey(bid, resolvedLang, resolvedStyle), normalized);
        }
      }
      return out;
    } catch {
      return {};
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
      inflightPageTutor.delete(pageKey);
    }
  })();

  inflightPageTutor.set(pageKey, task);
  return task;
}
