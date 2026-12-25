export type BlockType = "text" | "equation" | "diagram" | "table";
export type StudyLanguageCode = "en" | "hi" | "ta" | "te" | "ml" | "bn" | "mr" | "kn";
export type DiagramType = "flowchart" | "biology_diagram" | "circuit" | "plot" | "other";
export type EquationDomain =
  | "algebraic_calculus"
  | "derivation_steps"
  | "physics_units"
  | "chemical_equation"
  | "other";
export type ConfidenceLevel = "high" | "medium" | "low";

export interface BBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RegionCrop {
  region_id: string;
  page_number: number;
  block_type: BlockType;
  bbox: BBox;
  image_path: string;
  image_width: number;
  image_height: number;
  caption_text: string | null;
  image_base64: string | null;
  crop_url: string | null;
  order_index: number;
  text_hint?: string | null;
}

export interface DiagramNode {
  id: string;
  label: string;
  role: string | null;
  description: string | null;
}

export interface DiagramEdge {
  source: string;
  target: string;
  label: string | null;
  directed: boolean;
}

export interface CircuitComponent {
  id: string;
  type: string;
  label: string | null;
  value: string | null;
}

export interface CircuitConnection {
  source: string;
  target: string;
  label: string | null;
}

export interface PlotAxis {
  name: string;
  label: string | null;
  unit: string | null;
  range_min: string | number | null;
  range_max: string | number | null;
  ticks: string[];
}

export interface PlotCurve {
  label: string | null;
  description: string | null;
  trend: string | null;
  key_points: string[];
}

export interface DiagramData {
  diagram_type: DiagramType;
  title: string | null;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  components: CircuitComponent[];
  connections: CircuitConnection[];
  axes: PlotAxis[];
  curves: PlotCurve[];
  key_trends: string[];
  labels: string[];
  summary_en: string;
  summary_hi: string;
}

export interface TableData {
  headers: string[];
  rows: string[][];
  notes: string[];
  summary_en: string;
  summary_hi: string;
}

export interface EquationStep {
  latex: string;
  explanation_en: string;
  explanation_hi: string;
}

export interface EquationData {
  latex: string;
  domain: EquationDomain;
  spoken_en: string;
  spoken_hi: string;
  steps: EquationStep[];
  is_multi_step: boolean;
}

export interface VerificationResult {
  tier_passed: number;
  valid_syntax: boolean;
  valid_symbolic: boolean | null;
  structural_valid: boolean;
  confidence: ConfidenceLevel;
  warnings_en: string[];
  warnings_hi: string[];
}

export interface PageBlock {
  block_id: string;
  page_number: number;
  order_index: number;
  block_type: BlockType;
  source_crop: RegionCrop | null;
  text_en: string | null;
  text_hi: string | null;
  diagram: DiagramData | null;
  table: TableData | null;
  equation: EquationData | null;
  verification: VerificationResult | null;
}

export interface PageResult {
  page_number: number;
  width_px: number;
  height_px: number;
  clean_page_image_path: string;
  clean_page_url?: string | null;
  crops: RegionCrop[];
  blocks: PageBlock[];
}

export interface DocumentAnalysisResponse {
  session_id: string;
  filename: string;
  page_count: number;
  pages: PageResult[];
  processing_ms: number;
  warnings: string[];
}

export interface NcertSampleInfo {
  sample_id: string;
  title: string;
  subject: string;
  grade: string;
  language: string;
  page_number: number;
  highlight: string;
  collection?: "openstax" | "ncert" | string;
  feature_tags?: string[];
}

export interface TtsVoiceInfo {
  id: string;
  label: string;
  short_label?: string;
  lang: StudyLanguageCode;
  gender: "female" | "male";
  provider?: string;
  default?: boolean;
}

export interface TtsWordTiming {
  word: string;
  start_ms: number;
  end_ms: number;
  sentence_index: number;
  token_index?: number | null;
  display_token_index?: number | null;
  display_word?: string | null;
}

export interface TtsSentenceTiming {
  index: number;
  text: string;
  display_text?: string;
  start_ms: number;
  end_ms: number;
  pause_after_ms: number;
}

export interface TtsResponse {
  cache_key: string;
  audio_url: string;
  duration_ms: number;
  voice: string;
  spoken_text: string;
  sentences: TtsSentenceTiming[];
  word_timings: TtsWordTiming[];
}

export type LanguageCode = "en" | "hi";
export type ThemeMode = "paper" | "contrast" | "cb-safe";
export type ReaderViewMode = "reading" | "original";
export type NarrationMode = "teach" | "verbatim";
export type TextScale = 100 | 115 | 130;
export type SpeechRate = 0.75 | 1.0 | 1.25 | 1.5 | 1.75 | 2.0;

export interface TutorGlossaryItem {
  term: string;
  simple_meaning: string;
}

export interface TutorTourStep {
  title: string;
  narration: string;
}

export interface TutorNarrationResponse {
  cache_key: string;
  narration: string;
  key_concept: string;
  glossary: TutorGlossaryItem[];
  tour_steps?: TutorTourStep[];
  model: string;
  lang: StudyLanguageCode;
  style: "teach" | "brief" | "deep";
  cached: boolean;
  fallback: boolean;
  skipped?: boolean;
}
