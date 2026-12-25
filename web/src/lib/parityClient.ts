"use client";

export interface MathTreeNode {
  id: string;
  role: string;
  kind: string;
  speech: string;
  text: string;
  nemeth: string;
  ueb: string;
  children: MathTreeNode[];
}

export interface MathConvertResponse {
  latex: string;
  speech: string;
  mathml: string;
  nemeth_unicode: string;
  nemeth_brf: string;
  ueb_unicode: string;
  ueb_brf: string;
  tree: MathTreeNode;
}

export interface BrailleDisplayStatus {
  connected: boolean;
  host: string;
  port: number;
  driver_mode: string;
  message: string;
  liblouis?: { available: boolean; version: string | null };
}

export interface BrailleDisplayWindow {
  translator: string;
  cell_width: number;
  offset: number;
  total_cells: number;
  window_unicode: string;
  window_brf: string;
  dot_masks: number[];
  can_pan_left: boolean;
  can_pan_right: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
}

export interface AnnotationRecord {
  id: string;
  doc_id: string;
  doc_title: string;
  page_number: number;
  block_id: string;
  kind: "highlight" | "note" | "bookmark";
  color: string;
  quote: string;
  note_text: string;
  created_at: number;
  updated_at: number;
}

export interface SearchResultItem {
  doc_id: string;
  doc_title: string;
  page_number: number;
  block_id: string;
  block_type: string;
  snippet: string;
  score: number;
  match_count?: number;
}

const API_BASE = "";
const TOKEN_KEY = "stemsense_auth_token_v1";

export function getSavedAuthToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_KEY) || "";
}

export function setSavedAuthToken(token: string): void {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getSavedAuthToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra || {}),
  };
}

export async function convertMathAccessible(
  latex: string,
  lang: "en" | "hi" = "en",
  verbosity: "verbose" | "terse" | "overview" = "verbose",
): Promise<MathConvertResponse> {
  const res = await fetch(`${API_BASE}/api/v1/accessibility/math/convert`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ latex, lang, verbosity }),
  });
  if (!res.ok) throw new Error(`Math convert failed (${res.status})`);
  return res.json();
}

export async function fetchBrailleDisplayStatus(): Promise<BrailleDisplayStatus> {
  const res = await fetch(`${API_BASE}/api/v1/accessibility/braille-display/status`);
  if (!res.ok) throw new Error(`Braille status failed (${res.status})`);
  return res.json();
}

export async function sendBrailleDisplay(
  text: string,
  cellWidth = 40,
  offset = 0,
  pushHardware = false,
): Promise<{ sent_to_hardware: boolean; display: BrailleDisplayWindow }> {
  const res = await fetch(`${API_BASE}/api/v1/accessibility/braille-display/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, cell_width: cellWidth, offset, push_hardware: pushHardware }),
  });
  if (!res.ok) throw new Error(`Braille send failed (${res.status})`);
  return res.json();
}

export async function downloadBrfFile(title: string, paragraphs: string[], filename = "stemsense-page.brf"): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/accessibility/export-brf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, paragraphs, filename }),
  });
  if (!res.ok) throw new Error(`BRF export failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".brf") ? filename : `${filename}.brf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type TactilePaperSize =
  | "11x11.5"
  | "8.5x11"
  | "letter"
  | "letter-landscape"
  | "a4"
  | "a4-landscape";

export interface TactileBrailleLegendEntry {
  key: string;
  label: string;
  braille: string;
  brf: string;
  code: string;
}

export async function generateBanaTactileSvg(payload: {
  title: string;
  labels: string[];
  edges?: string[][];
  page_size?: TactilePaperSize;
  paper_size?: TactilePaperSize;
  include_dot_grid: boolean;
  include_braille_legend?: boolean;
  image_data_url?: string;
}): Promise<{
  svg: string;
  page_size: string;
  paper_size?: string;
  physical_width?: string;
  physical_height?: string;
  view_box?: string;
  title_braille?: string;
  include_braille_legend?: boolean;
  braille_legend?: TactileBrailleLegendEntry[];
  labels_placed: number;
  collisions_resolved: number;
  traced_strokes?: number;
  textures_used: string[];
}> {
  const res = await fetch(`${API_BASE}/api/v1/accessibility/tactile-svg`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Tactile SVG failed (${res.status})`);
  return res.json();
}

export async function importMultiFormatFile(file: File, lang: "en" | "hi" = "en"): Promise<Record<string, unknown>> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("lang", lang);
  const res = await fetch(`${API_BASE}/api/v1/sessions/import-file`, { method: "POST", body: fd });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || `Import failed (${res.status})`);
  }
  return res.json();
}

export async function importWebUrl(url: string, lang: "en" | "hi" = "en"): Promise<Record<string, unknown>> {
  const res = await fetch(`${API_BASE}/api/v1/sessions/import-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, lang }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || `URL import failed (${res.status})`);
  }
  return res.json();
}

export async function authRegister(email: string, password: string, displayName: string): Promise<{ user: AuthUser; token: string }> {
  const res = await fetch(`${API_BASE}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, display_name: displayName }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || "Registration failed");
  }
  const data = await res.json();
  setSavedAuthToken(data.token);
  return data;
}

export async function authLogin(email: string, password: string): Promise<{ user: AuthUser; token: string }> {
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || "Login failed");
  }
  const data = await res.json();
  setSavedAuthToken(data.token);
  return data;
}

export async function authMe(): Promise<AuthUser | null> {
  if (!getSavedAuthToken()) return null;
  const res = await fetch(`${API_BASE}/api/v1/auth/me`, { headers: authHeaders() });
  if (!res.ok) {
    setSavedAuthToken("");
    return null;
  }
  const data = await res.json();
  return data.user;
}

export async function authLogout(): Promise<void> {
  await fetch(`${API_BASE}/api/v1/auth/logout`, { method: "POST", headers: authHeaders() }).catch(() => {});
  setSavedAuthToken("");
}

export async function syncPreferencesUp(preferences: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/sync/preferences`, {
    method: "PUT",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ preferences }),
  });
  if (!res.ok) throw new Error(`Sync failed (${res.status})`);
}

export async function syncPreferencesDown(): Promise<Record<string, unknown>> {
  const res = await fetch(`${API_BASE}/api/v1/sync/preferences`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Fetch prefs failed (${res.status})`);
  const data = await res.json();
  return data.preferences || {};
}

export async function listUserAnnotations(docId?: string): Promise<AnnotationRecord[]> {
  const q = docId ? `?doc_id=${encodeURIComponent(docId)}` : "";
  const res = await fetch(`${API_BASE}/api/v1/annotations${q}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Annotations failed (${res.status})`);
  const data = await res.json();
  return data.annotations || [];
}

export async function createUserAnnotation(payload: {
  doc_id: string;
  doc_title: string;
  page_number: number;
  block_id: string;
  kind: "highlight" | "note" | "bookmark";
  color: string;
  quote: string;
  note_text: string;
}): Promise<AnnotationRecord> {
  const res = await fetch(`${API_BASE}/api/v1/annotations`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Save annotation failed (${res.status})`);
  const data = await res.json();
  return data.annotation;
}

export async function deleteUserAnnotation(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/annotations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Delete failed (${res.status})`);
}

export async function downloadStudyGuide(docId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/study-guide/${encodeURIComponent(docId)}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Study guide failed (${res.status})`);
  const text = await res.text();
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `study-guide-${docId.replace(/\.[^.]+$/, "")}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function indexAllNcertChapters(): Promise<{ indexed_docs: number; indexed_entries: number }> {
  const res = await fetch(`${API_BASE}/api/v1/search/index-ncert`, { method: "POST" });
  if (!res.ok) throw new Error(`Indexing failed (${res.status})`);
  return res.json();
}

export async function runMultiChapterSearch(query: string, docId?: string): Promise<SearchResultItem[]> {
  const params = new URLSearchParams({ q: query });
  if (docId) params.set("doc_id", docId);
  const res = await fetch(`${API_BASE}/api/v1/search?${params.toString()}`);
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const data = await res.json();
  return data.results || [];
}

export async function triggerDbBackup(): Promise<{ backup_path: string; size_bytes: number }> {
  const res = await fetch(`${API_BASE}/api/v1/storage/backup`, { method: "POST" });
  if (!res.ok) throw new Error(`Backup failed (${res.status})`);
  return res.json();
}

export interface LibraryCatalogItem {
  doc_id: string;
  filename: string;
  title: string;
  class_level: string;
  subject: string;
  size_kb: number;
}

export async function fetchLibraryCatalog(): Promise<LibraryCatalogItem[]> {
  const res = await fetch(`${API_BASE}/api/v1/library/catalog`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.items || [];
}

export async function openLibraryPdfSession(
  docId: string,
  pageNumber = 1,
): Promise<{ session_id: string; filename: string; page_count: number; requested_page: number }> {
  const res = await fetch(`${API_BASE}/api/v1/sessions/open-library-pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc_id: docId, page_number: pageNumber }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || `Could not open ${docId}`);
  }
  return res.json();
}

export async function transcribeVoiceQuery(audioBlob: Blob, lang: "en" | "hi" = "en"): Promise<string> {
  const fd = new FormData();
  fd.append("file", audioBlob, "search.webm");
  fd.append("lang", lang);
  const res = await fetch(`${API_BASE}/api/v1/stt/transcribe`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`Voice transcription failed (${res.status})`);
  const data = await res.json();
  return String(data.text || "").trim();
}
