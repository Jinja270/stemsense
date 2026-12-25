import type { DocumentAnalysisResponse, PageBlock } from "@/types/stemsense";

export type AnalysisStageName =
  | "layout"
  | "cropping"
  | "extracting"
  | "verifying"
  | "narrating";

export interface AnalysisStageEvent {
  stage: AnalysisStageName;
  step: number;
  total_steps: number;
  label: string;
  percent: number;
  total_blocks?: number;
}

export interface AnalysisBlockReadyEvent {
  block: PageBlock;
  index: number;
  total_blocks: number;
  verified_count: number;
}

export interface AnalysisDoneEvent {
  page: DocumentAnalysisResponse;
  cached: boolean;
  elapsed_ms: number;
}

export interface AnalysisErrorEvent {
  code: string;
  message: string;
  stage: string;
}

export interface AnalysisProgressState {
  stage: AnalysisStageName | null;
  step: number;
  totalSteps: number;
  label: string;
  percent: number;
  verifiedCount: number;
  totalBlocks: number;
  elapsedMs: number | null;
  cached: boolean;
  error: string | null;
  streamingBlocks: PageBlock[];
  isFallback: boolean;
}

export function createInitialAnalysisProgress(): AnalysisProgressState {
  return {
    stage: null,
    step: 0,
    totalSteps: 5,
    label: "",
    percent: 0,
    verifiedCount: 0,
    totalBlocks: 0,
    elapsedMs: null,
    cached: false,
    error: null,
    streamingBlocks: [],
    isFallback: false,
  };
}

export class SseUnavailableError extends Error {
  constructor(message = "SSE streaming endpoint unavailable") {
    super(message);
    this.name = "SseUnavailableError";
  }
}

export class SseStreamError extends Error {
  code: string;
  stage: string;

  constructor(code: string, message: string, stage: string) {
    super(message);
    this.name = "SseStreamError";
    this.code = code;
    this.stage = stage;
  }
}

export interface ParsedSseFrame {
  event: string;
  data: string;
}

/**
 * Parse complete SSE frames from a text buffer, returning parsed frames
 * and the unconsumed trailing remainder.
 */
export function parseSseFrames(buffer: string): {
  events: ParsedSseFrame[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const events: ParsedSseFrame[] = [];
  let cursor = 0;

  while (true) {
    const boundary = normalized.indexOf("\n\n", cursor);
    if (boundary === -1) break;

    const rawFrame = normalized.slice(cursor, boundary);
    cursor = boundary + 2;

    if (!rawFrame.trim()) continue;

    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of rawFrame.split("\n")) {
      if (line.startsWith(":")) continue; // SSE comment / keep-alive
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;
      const field = line.slice(0, colonIdx).trim();
      const rawVal = line.slice(colonIdx + 1);
      const value = rawVal.startsWith(" ") ? rawVal.slice(1) : rawVal;

      if (field === "event") {
        eventName = value;
      } else if (field === "data") {
        dataLines.push(value);
      }
    }

    if (dataLines.length > 0) {
      events.push({
        event: eventName,
        data: dataLines.join("\n"),
      });
    }
  }

  return {
    events,
    remainder: normalized.slice(cursor),
  };
}

export interface AnalyzePageStreamCallbacks {
  onStage?: (event: AnalysisStageEvent) => void;
  onBlockReady?: (event: AnalysisBlockReadyEvent) => void;
  onDone?: (event: AnalysisDoneEvent) => void;
  onError?: (event: AnalysisErrorEvent) => void;
  onFallback?: () => void;
}

export interface AnalyzePageStreamParams extends AnalyzePageStreamCallbacks {
  sessionId: string;
  pageNumber: number;
  signal: AbortSignal;
  parseErrorResponse?: (res: Response) => Promise<string>;
}

const FALLBACK_HTTP_STATUSES = new Set([404, 405, 501]);

export async function analyzePageStream({
  sessionId,
  pageNumber,
  signal,
  onStage,
  onBlockReady,
  onDone,
  onError,
  parseErrorResponse,
}: AnalyzePageStreamParams): Promise<DocumentAnalysisResponse> {
  const url = `/api/v1/sessions/${encodeURIComponent(sessionId)}/pages/${pageNumber}/analyze-stream`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "text/event-stream",
      },
      signal,
    });
  } catch (err) {
    if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
      throw err;
    }
    throw new SseUnavailableError(
      err instanceof Error ? err.message : "Failed to connect to SSE endpoint"
    );
  }

  if (FALLBACK_HTTP_STATUSES.has(res.status)) {
    throw new SseUnavailableError(`SSE endpoint returned HTTP ${res.status}`);
  }

  if (!res.ok) {
    const message = parseErrorResponse
      ? await parseErrorResponse(res)
      : `Page stream failed with HTTP ${res.status}`;
    throw new Error(message);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/event-stream") || !res.body) {
    throw new SseUnavailableError("Response is not an SSE event stream");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let donePayload: DocumentAnalysisResponse | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(value, { stream: true });
      }

      const parsed = parseSseFrames(buffer);
      buffer = parsed.remainder;

      for (const frame of parsed.events) {
        let json: unknown;
        try {
          json = JSON.parse(frame.data);
        } catch {
          continue;
        }

        if (frame.event === "stage") {
          onStage?.(json as AnalysisStageEvent);
        } else if (frame.event === "block_ready") {
          onBlockReady?.(json as AnalysisBlockReadyEvent);
        } else if (frame.event === "done") {
          const doneEvt = json as AnalysisDoneEvent;
          onDone?.(doneEvt);
          donePayload = doneEvt.page;
        } else if (frame.event === "error") {
          const errEvt = json as AnalysisErrorEvent;
          onError?.(errEvt);
          throw new SseStreamError(
            errEvt.code || "STREAM_ERROR",
            errEvt.message || "Page analysis stream failed.",
            errEvt.stage || "unknown"
          );
        }
      }

      if (done) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors when stream already closed
    }
    reader.releaseLock();
  }

  if (!donePayload) {
    throw new SseUnavailableError("SSE stream closed before emitting done event");
  }

  return donePayload;
}

/**
 * Consume the SSE page-analysis stream, silently falling back to the
 * synchronous GET endpoint if SSE is unavailable (network error, 404/405/501,
 * or non-stream response).
 */
export async function fetchPageWithStreamFallback(
  params: AnalyzePageStreamParams
): Promise<DocumentAnalysisResponse> {
  try {
    return await analyzePageStream(params);
  } catch (err) {
    if (
      params.signal.aborted ||
      (err instanceof DOMException && err.name === "AbortError")
    ) {
      throw err;
    }
    if (!(err instanceof SseUnavailableError)) {
      throw err;
    }

    params.onFallback?.();

    const syncUrl = `/api/v1/sessions/${encodeURIComponent(params.sessionId)}/pages/${params.pageNumber}`;
    const res = await fetch(syncUrl, { signal: params.signal });
    if (!res.ok) {
      const message = params.parseErrorResponse
        ? await params.parseErrorResponse(res)
        : `Page load failed with HTTP ${res.status}`;
      throw new Error(message);
    }
    return (await res.json()) as DocumentAnalysisResponse;
  }
}
