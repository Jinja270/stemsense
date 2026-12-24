export type ThemeMode = "paper" | "contrast" | "cb-safe";
export type LensStyle = "glass" | "band" | "off";
export type VisionProfileId =
  | "standard"
  | "antiglare"
  | "tunnel"
  | "steady"
  | "maxprint"
  | "cbsafe"
  | "dyslexia";

export interface VisionSettings {
  profile: VisionProfileId;
  theme: ThemeMode;
  fontScale: number;
  invertDiagrams: boolean;
  singleColumn: boolean;
  lensStyle: LensStyle;
  reducedMotion: boolean;
  wideSpacing: boolean;
  steadyAnchors: boolean;
  screenReaderMode: boolean;
}

export interface VisionProfileDefinition {
  id: VisionProfileId;
  labelEn: string;
  labelHi: string;
  conditionEn: string;
  conditionHi: string;
  settings: Omit<VisionSettings, "profile" | "screenReaderMode">;
  autoRuler?: boolean;
  preferredFont?: "default" | "hyperlegible" | "dyslexic";
}

export const VISION_PROFILES: VisionProfileDefinition[] = [
  {
    id: "standard",
    labelEn: "Standard (Paper)",
    labelHi: "मानक (पेपर)",
    conditionEn: "Balanced warm paper reading view",
    conditionHi: "संतुलित हल्का पेपर पठन दृश्य",
    settings: {
      theme: "paper",
      fontScale: 100,
      invertDiagrams: false,
      singleColumn: false,
      lensStyle: "glass",
      reducedMotion: false,
      wideSpacing: false,
      steadyAnchors: false,
    },
  },
  {
    id: "antiglare",
    labelEn: "Dark Anti-Glare",
    labelHi: "डार्क एंटी-ग्लेयर",
    conditionEn: "Photophobia, cataracts & glare sensitivity — auto-inverts diagrams",
    conditionHi: "चकाचौंध व मोतियाबिंद — सभी आरेख अपने-आप उलट देता है",
    settings: {
      theme: "contrast",
      fontScale: 112.5,
      invertDiagrams: true,
      singleColumn: false,
      lensStyle: "band",
      reducedMotion: false,
      wideSpacing: false,
      steadyAnchors: true,
    },
  },
  {
    id: "tunnel",
    labelEn: "Focus Column",
    labelHi: "फ़ोकस कॉलम",
    conditionEn: "Tunnel vision, RP & glaucoma — narrow centered single column",
    conditionHi: "टनल विज़न व ग्लूकोमा — एक संकीर्ण केंद्रीय कॉलम",
    settings: {
      theme: "contrast",
      fontScale: 125,
      invertDiagrams: true,
      singleColumn: true,
      lensStyle: "band",
      reducedMotion: true,
      wideSpacing: true,
      steadyAnchors: true,
    },
  },
  {
    id: "steady",
    labelEn: "Steady Reader",
    labelHi: "स्थिर रीडर",
    conditionEn: "Macular degeneration & nystagmus — stationary line band, zero jumping",
    conditionHi: "मैक्युलर डिजनरेशन व निस्टैग्मस — स्थिर पट्टी, बिना हिले",
    settings: {
      theme: "contrast",
      fontScale: 125,
      invertDiagrams: true,
      singleColumn: false,
      lensStyle: "band",
      reducedMotion: true,
      wideSpacing: true,
      steadyAnchors: true,
    },
  },
  {
    id: "maxprint",
    labelEn: "Low-Acuity Max Print",
    labelHi: "अधिकतम बड़ा प्रिंट",
    conditionEn: "Severe blur — 137.5% print, bold borders & wide spacing",
    conditionHi: "गंभीर धुंधलापन — 137.5% फ़ॉन्ट, मोटी सीमाएँ और खुला अंतर",
    settings: {
      theme: "contrast",
      fontScale: 137.5,
      invertDiagrams: true,
      singleColumn: true,
      lensStyle: "band",
      reducedMotion: false,
      wideSpacing: true,
      steadyAnchors: true,
    },
  },
  {
    id: "cbsafe",
    labelEn: "Color-Blind Safe & Open",
    labelHi: "कलर-ब्लाइंड सुरक्षित",
    conditionEn: "Deuteranopia, protanopia & crowding — blue/amber + underline cues",
    conditionHi: "कलर-ब्लाइंडनेस व डिसलेक्सिया — नीला/एम्बर और अंडरलाइन संकेत",
    settings: {
      theme: "cb-safe",
      fontScale: 112.5,
      invertDiagrams: true,
      singleColumn: false,
      lensStyle: "band",
      reducedMotion: false,
      wideSpacing: true,
      steadyAnchors: true,
    },
  },
  {
    id: "dyslexia",
    labelEn: "Dyslexia & ADHD Focus",
    labelHi: "डिसलेक्सिया व फोकस",
    conditionEn: "Warm cream paper, wide letter spacing, reading ruler & chunked pacing",
    conditionHi: "गर्म क्रीम पेपर, खुला अक्षर अंतर, रीडिंग रूलर व खंडित गति",
    autoRuler: true,
    preferredFont: "dyslexic",
    settings: {
      theme: "paper",
      fontScale: 112.5,
      invertDiagrams: false,
      singleColumn: true,
      lensStyle: "band",
      reducedMotion: true,
      wideSpacing: true,
      steadyAnchors: true,
    },
  },
];

export const DEFAULT_VISION_SETTINGS: VisionSettings = {
  profile: "standard",
  ...VISION_PROFILES[0].settings,
  screenReaderMode: false,
};

export const VISION_STORAGE_KEY = "stemsense.vision_settings.v1";

export function loadVisionSettings(): VisionSettings {
  if (typeof window === "undefined") return DEFAULT_VISION_SETTINGS;
  try {
    const raw = window.localStorage.getItem(VISION_STORAGE_KEY);
    if (!raw) return DEFAULT_VISION_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VisionSettings>;
    return {
      ...DEFAULT_VISION_SETTINGS,
      ...parsed,
    };
  } catch {
    return DEFAULT_VISION_SETTINGS;
  }
}

export function saveVisionSettings(settings: VisionSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VISION_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Non-fatal storage failure
  }
}

export function applyVisionSettingsToDom(settings: VisionSettings): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.profile = settings.profile;
  root.style.fontSize = `${settings.fontScale}%`;

  if (settings.invertDiagrams) root.dataset.invertDiagrams = "true";
  else delete root.dataset.invertDiagrams;

  if (settings.singleColumn) root.dataset.singleColumn = "true";
  else delete root.dataset.singleColumn;

  if (settings.reducedMotion) root.dataset.reducedMotion = "true";
  else delete root.dataset.reducedMotion;

  if (settings.wideSpacing) root.dataset.spacing = "wide";
  else delete root.dataset.spacing;

  if (settings.steadyAnchors) root.dataset.steadyAnchors = "true";
  else delete root.dataset.steadyAnchors;
}
