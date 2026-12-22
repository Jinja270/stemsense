import {
  getBlockHeadline,
  getDisplayText,
  humanizeLatexForChip,
  isDecorativeBlock,
} from "@/lib/readingOrder";
import type {
  DocumentAnalysisResponse,
  LanguageCode,
  PageBlock,
  PageResult,
  TutorNarrationResponse,
} from "@/types/stemsense";

export type AccessibleFontId = "default" | "hyperlegible" | "dyslexic";

export interface BookmarkEntry {
  id: string;
  docKey: string;
  filename: string;
  pageNumber: number;
  blockId: string;
  label: string;
  note: string;
  createdAt: number;
}

export interface ReadingPosition {
  docKey: string;
  filename: string;
  pageNumber: number;
  blockId: string;
  updatedAt: number;
}

export interface BookShelfEntry {
  docKey: string;
  sessionId: string;
  filename: string;
  totalPages: number;
  lastPage: number;
  lastOpenedAt: number;
  source: "demo" | "sample" | "upload";
}

const PRONUNCIATION_KEY = "stemsense.pronunciation.v1";
const BOOKMARKS_KEY = "stemsense.bookmarks.v1";
const POSITION_KEY = "stemsense.last_position.v1";
const SHELF_KEY = "stemsense.bookshelf.v1";
const FONT_KEY = "stemsense.font_family.v1";

export const DEFAULT_PRONUNCIATION_MAP: Record<string, string> = {};

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota failures
  }
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 1. Pronunciation Dictionary
export function loadPronunciationMap(): Record<string, string> {
  return readJson<Record<string, string>>(PRONUNCIATION_KEY, DEFAULT_PRONUNCIATION_MAP);
}

export function savePronunciationMap(map: Record<string, string>): void {
  writeJson(PRONUNCIATION_KEY, map);
}

// 2. Bookmarks
export function loadBookmarks(): BookmarkEntry[] {
  return readJson<BookmarkEntry[]>(BOOKMARKS_KEY, []);
}

export function saveBookmarks(items: BookmarkEntry[]): void {
  writeJson(BOOKMARKS_KEY, items.slice(0, 100));
}

// 3. Reading Position Memory
export function loadReadingPosition(docKey?: string): ReadingPosition | null {
  const map = readJson<Record<string, ReadingPosition>>(POSITION_KEY, {});
  if (docKey) return map[docKey] ?? null;
  const values = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
  return values[0] ?? null;
}

export function saveReadingPosition(pos: ReadingPosition): void {
  const map = readJson<Record<string, ReadingPosition>>(POSITION_KEY, {});
  map[pos.docKey] = pos;
  writeJson(POSITION_KEY, map);
}

// 4. Library / Book Shelf
export function loadBookShelf(): BookShelfEntry[] {
  return readJson<BookShelfEntry[]>(SHELF_KEY, []).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

export function upsertBookShelfEntry(entry: BookShelfEntry): BookShelfEntry[] {
  const cur = loadBookShelf().filter((x) => x.docKey !== entry.docKey);
  const next = [entry, ...cur].slice(0, 12);
  writeJson(SHELF_KEY, next);
  return next;
}

// 5. Accessible Font Family Picker
export function loadAccessibleFont(): AccessibleFontId {
  if (typeof window === "undefined") return "default";
  const v = window.localStorage.getItem(FONT_KEY);
  if (v === "hyperlegible" || v === "dyslexic") return v;
  return "default";
}

export function applyAccessibleFont(font: AccessibleFontId): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FONT_KEY, font);
  } catch {
    // ignore
  }
  if (font === "default") {
    delete document.documentElement.dataset.font;
  } else {
    document.documentElement.dataset.font = font;
  }
}

// 6. Real 6-Dot Braille Encoding (Grade 1 English NABCC .BRF + Unicode Braille preview)
const ASCII_BRAILLE_LINE_LEN = 40;

const BRAILLE_MAP: Record<string, string> = {
  a: "⠁", b: "⠃", c: "⠉", d: "⠙", e: "⠑", f: "⠋", g: "⠛", h: "⠓", i: "⠊", j: "⠚",
  k: "⠅", l: "⠇", m: "⠍", n: "⠝", o: "⠕", p: "⠏", q: "⠟", r: "⠗", s: "⠎", t: "⠞",
  u: "⠥", v: "⠧", w: "⠺", x: "⠭", y: "⠽", z: "⠵",
  " ": " ", ",": "⠂", ";": "⠆", ":": "⠒", ".": "⠲", "!": "⠖", "?": "⠦",
  "-": "⠤", "+": "⠐⠖", "=": "⠐⠶", "×": "⠐⠦", "÷": "⠐⠌", "(": "⠐⠣", ")": "⠐⠜",
  "/": "⠸⠌", "'": "⠄", '"': "⠦",
};

const DIGIT_BRAILLE: Record<string, string> = {
  "1": "⠁", "2": "⠃", "3": "⠉", "4": "⠙", "5": "⠑",
  "6": "⠋", "7": "⠛", "8": "⠓", "9": "⠊", "0": "⠚",
};

const NABCC_FROM_UNICODE: Record<string, string> = {
  " ": " ", "⠁": "A", "⠃": "B", "⠉": "C", "⠙": "D", "⠑": "E", "⠋": "F", "⠛": "G",
  "⠓": "H", "⠊": "I", "⠚": "J", "⠅": "K", "⠇": "L", "⠍": "M", "⠝": "N", "⠕": "O",
  "⠏": "P", "⠟": "Q", "⠗": "R", "⠎": "S", "⠞": "T", "⠥": "U", "⠧": "V", "⠺": "W",
  "⠭": "X", "⠽": "Y", "⠵": "Z", "⠂": "1", "⠆": "2", "⠒": "3", "⠲": "4", "⠖": "6",
  "⠦": "8", "⠤": "-", "⠐": "\"", "⠸": "_", "⠼": "#", "⠠": ",", "⠄": "'", "⠣": "<",
  "⠜": ">", "⠶": "7", "⠌": "/",
};

export function textToUnicodeBraille(text: string): string {
  let out = "";
  let inNumber = false;
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") {
      if (!inNumber) {
        out += "⠼";
        inNumber = true;
      }
      out += DIGIT_BRAILLE[ch];
      continue;
    }
    inNumber = false;
    if (ch >= "A" && ch <= "Z") {
      out += "⠠" + (BRAILLE_MAP[ch.toLowerCase()] || "");
      continue;
    }
    if (ch === "\n") {
      out += "\n";
      continue;
    }
    out += BRAILLE_MAP[ch.toLowerCase()] ?? " ";
  }
  return out;
}

export function unicodeBrailleToBrf(uni: string): string {
  let out = "";
  for (const ch of uni) {
    if (ch === "\n") out += "\n";
    else out += NABCC_FROM_UNICODE[ch] ?? " ";
  }
  return out;
}

function wrapBrfLines(text: string): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (!w) continue;
    if (!line) {
      line = w;
    } else if (line.length + 1 + w.length <= ASCII_BRAILLE_LINE_LEN) {
      line = `${line} ${w}`;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.join("\r\n");
}

export function buildPageBraillePreview(
  doc: DocumentAnalysisResponse,
  page: PageResult,
  lang: LanguageCode,
  tutorNotes: Record<string, TutorNarrationResponse>
): { plainText: string; unicodeBraille: string; brfText: string } {
  const blocks = page.blocks.filter((b) => !isDecorativeBlock(b));
  const plainLines: string[] = [`${doc.filename} - Page ${page.page_number}`];
  for (let i = 0; i < blocks.length; i += 1) {
    const blk = blocks[i];
    const headline = getBlockHeadline(blk, lang);
    const note = tutorNotes[blk.block_id];
    const body = note?.narration || getDisplayText(blk, lang);
    plainLines.push("");
    plainLines.push(`${i + 1}. ${headline}`);
    if (blk.block_type === "equation" && blk.equation) {
      plainLines.push(humanizeLatexForChip(blk.equation.latex));
    }
    if (body) plainLines.push(body);
    if (blk.block_type === "diagram" && blk.diagram?.nodes?.length) {
      for (const n of blk.diagram.nodes) {
        plainLines.push(`${n.label}: ${n.description || n.role || ""}`);
      }
    }
  }
  const plainText = plainLines.join("\n");
  const unicodeBraille = textToUnicodeBraille(plainText);
  const brfText = unicodeBraille
    .split("\n")
    .map((ln) => wrapBrfLines(unicodeBrailleToBrf(ln)))
    .join("\r\n");
  return { plainText, unicodeBraille, brfText };
}

export function downloadBrailleBrf(
  doc: DocumentAnalysisResponse,
  page: PageResult,
  lang: LanguageCode,
  tutorNotes: Record<string, TutorNarrationResponse>
): void {
  const { brfText } = buildPageBraillePreview(doc, page, lang, tutorNotes);
  const safeDoc =
    doc.filename
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "stemsense";
  triggerDownload(`${safeDoc}-page-${page.page_number}.brf`, brfText + "\r\n", "text/plain;charset=utf-8");
}

// 7. Teacher Review Flag (Human Fallback Ticket Export)
export function downloadTeacherReviewTicket(
  doc: DocumentAnalysisResponse,
  page: PageResult,
  block: PageBlock,
  lang: LanguageCode
): void {
  const ticket = {
    schema: "stemsense.teacher_review.v1",
    created_at: new Date().toISOString(),
    document: doc.filename,
    page_number: page.page_number,
    block_id: block.block_id,
    block_type: block.block_type,
    headline: getBlockHeadline(block, lang),
    verification: block.verification,
    extracted_text: getDisplayText(block, lang),
    equation_latex: block.equation?.latex ?? null,
    diagram_summary: block.diagram?.summary_en ?? null,
    crop_url: block.source_crop?.crop_url ?? null,
    reviewer_notes: "",
  };
  const safeId = block.block_id.replace(/[^a-z0-9-_]+/gi, "-");
  triggerDownload(
    `teacher-review-p${page.page_number}-${safeId}.json`,
    JSON.stringify(ticket, null, 2),
    "application/json;charset=utf-8"
  );
}
