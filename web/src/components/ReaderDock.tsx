"use client";

import {
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  LanguageCode,
  NarrationMode,
  SpeechRate,
  StudyLanguageCode,
  TtsVoiceInfo,
} from "@/types/stemsense";

const STUDY_LANG_OPTIONS: { code: StudyLanguageCode; label: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "ta", label: "தமிழ் (Tamil)" },
  { code: "te", label: "తెలుగు (Telugu)" },
  { code: "ml", label: "മലയാളം (Malayalam)" },
  { code: "bn", label: "বাংলা (Bengali)" },
  { code: "mr", label: "मराठी (Marathi)" },
  { code: "kn", label: "ಕನ್ನಡ (Kannada)" },
];

interface ReaderDockProps {
  lang: LanguageCode;
  studyLang?: StudyLanguageCode;
  onStudyLangChange?: (next: StudyLanguageCode) => void;
  isPlaying: boolean;
  isPaused: boolean;
  isSynthesizing: boolean;
  isGeneratingTutor: boolean;
  audioMode: "idle" | "neural" | "browser";
  narrationMode: NarrationMode;
  statusMessage: string;
  currentBlockIndex: number;
  totalBlocks: number;
  canPrev?: boolean;
  canNext?: boolean;
  voices: TtsVoiceInfo[];
  selectedVoice: string;
  rate: SpeechRate;
  autoPauseDiagrams: boolean;
  pausedAtDiagram: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onPrevBlock: () => void;
  onNextBlock: () => void;
  onRepeatBlock: () => void;
  onSeekBlock: (index: number) => void;
  onVoiceChange: (voiceId: string) => void;
  onRateChange: (rate: SpeechRate) => void;
  onToggleNarrationMode: () => void;
  onToggleAutoPause: () => void;
  onContinueAfterDiagram: () => void;
}

const SPEED_OPTIONS: SpeechRate[] = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

const FOCUS_RING_CLS =
  "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[var(--footer-focus-ring)] focus-visible:outline-offset-2";

export function ReaderDock({
  lang,
  studyLang,
  onStudyLangChange,
  isPlaying,
  isPaused,
  isSynthesizing,
  isGeneratingTutor,
  audioMode,
  narrationMode,
  statusMessage,
  currentBlockIndex,
  totalBlocks,
  canPrev,
  canNext,
  voices,
  selectedVoice,
  rate,
  autoPauseDiagrams,
  pausedAtDiagram,
  onTogglePlay,
  onStop,
  onPrevBlock,
  onNextBlock,
  onRepeatBlock,
  onSeekBlock,
  onVoiceChange,
  onRateChange,
  onToggleNarrationMode,
  onToggleAutoPause,
  onContinueAfterDiagram,
}: ReaderDockProps) {
  const effectiveStudyLang: StudyLanguageCode = studyLang ?? lang;
  const langVoices = voices.filter((v) => v.lang === effectiveStudyLang);
  const safeMax = Math.max(0, totalBlocks - 1);
  const displayIndex = totalBlocks > 0 ? currentBlockIndex + 1 : 0;

  const isPrevDisabled = canPrev !== undefined ? !canPrev : totalBlocks === 0 || currentBlockIndex <= 0;
  const isNextDisabled =
    canNext !== undefined ? !canNext : totalBlocks === 0 || currentBlockIndex >= totalBlocks - 1;

  const playLabel = pausedAtDiagram
    ? lang === "hi"
      ? "जारी रखें (3)"
      : "Continue (3)"
    : isPlaying && !isPaused
      ? lang === "hi"
        ? "रोकें (5)"
        : "Pause (5)"
      : isPaused
        ? lang === "hi"
          ? "फिर चलाएँ (5)"
          : "Resume (5)"
        : lang === "hi"
          ? "पृष्ठ पढ़ें (5)"
          : "Read Page (5)";

  const playLabelCompact = pausedAtDiagram
    ? lang === "hi"
      ? "जारी"
      : "Continue"
    : isPlaying && !isPaused
      ? lang === "hi"
        ? "रोकें"
        : "Pause"
      : isPaused
        ? lang === "hi"
          ? "चलाएँ"
          : "Resume"
        : lang === "hi"
          ? "पढ़ें"
          : "Read";

  const modeFullLabel =
    narrationMode === "teach"
      ? lang === "hi"
        ? "AI ट्यूटर: चालू"
        : "AI Tutor: ON"
      : lang === "hi"
        ? "मूल पाठ"
        : "Verbatim";

  const modeCompactLabel =
    narrationMode === "teach"
      ? lang === "hi"
        ? "AI ट्यूटर"
        : "AI Tutor"
      : lang === "hi"
        ? "मूल पाठ"
        : "Verbatim";

  return (
    <footer
      aria-label={lang === "hi" ? "वाचन नियंत्रण" : "Read-aloud playback controls"}
      className="relative sm:sticky sm:bottom-0 lg:relative lg:bottom-auto z-40 shrink-0 w-full border-t-2 border-[var(--border-strong)] bg-[var(--footer-bg)] text-[var(--footer-ink)] px-2.5 sm:px-3 xl:px-5 py-2"
    >
      <div className="max-w-[1600px] mx-auto flex flex-col gap-2">
        {/* Main controls row — stays on 1 single row down to 640px/680px split-screen */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 xl:gap-2.5">
          {/* Transport controls */}
          <div className="flex flex-nowrap items-center gap-1 xl:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onPrevBlock}
              disabled={isPrevDisabled}
              className={`inline-flex items-center justify-center min-w-8 min-h-9 w-8 xl:w-9 h-9 border-[1.5px] border-[var(--footer-border)] bg-transparent text-[var(--footer-ink)] hover:bg-[var(--footer-border)] disabled:opacity-40 transition-colors ${FOCUS_RING_CLS}`}
              aria-label={lang === "hi" ? "पिछला (1)" : "Previous (1)"}
              aria-keyshortcuts="1"
              title={lang === "hi" ? "पिछला (1)" : "Previous (1)"}
            >
              <SkipBack className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={pausedAtDiagram ? onContinueAfterDiagram : onTogglePlay}
              disabled={totalBlocks === 0}
              className={`inline-flex items-center gap-1 xl:gap-1.5 min-h-9 h-9 px-2 xl:px-3.5 border-[1.5px] border-[var(--footer-ink)] bg-[var(--footer-btn-bg)] text-[var(--footer-btn-ink)] font-bold text-xs mono-data hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0 ${FOCUS_RING_CLS}`}
              aria-keyshortcuts={pausedAtDiagram ? "3" : "5 Space"}
              aria-label={
                isGeneratingTutor
                  ? lang === "hi"
                    ? "सोच…"
                    : "Thinking…"
                  : isSynthesizing
                    ? lang === "hi"
                      ? "लोड…"
                      : "Loading…"
                    : playLabel
              }
            >
              {isPlaying && !isPaused && !pausedAtDiagram ? (
                <Pause className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              {isGeneratingTutor ? (
                <span>{lang === "hi" ? "सोच…" : "Thinking…"}</span>
              ) : isSynthesizing ? (
                <span>{lang === "hi" ? "लोड…" : "Loading…"}</span>
              ) : (
                <>
                  <span className="hidden xl:inline">{playLabel}</span>
                  <span className="xl:hidden">{playLabelCompact}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onNextBlock}
              disabled={isNextDisabled}
              className={`inline-flex items-center justify-center min-w-8 min-h-9 w-8 xl:w-9 h-9 border-[1.5px] border-[var(--footer-border)] bg-transparent text-[var(--footer-ink)] hover:bg-[var(--footer-border)] disabled:opacity-40 transition-colors ${FOCUS_RING_CLS}`}
              aria-label={lang === "hi" ? "अगला (3)" : "Next (3)"}
              aria-keyshortcuts="3"
              title={lang === "hi" ? "अगला (3)" : "Next (3)"}
            >
              <SkipForward className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onRepeatBlock}
              disabled={totalBlocks === 0}
              className={`inline-flex items-center justify-center min-w-8 min-h-9 w-8 xl:w-9 h-9 border-[1.5px] border-[var(--footer-border)] bg-transparent text-[var(--footer-ink)] hover:bg-[var(--footer-border)] disabled:opacity-40 transition-colors ${FOCUS_RING_CLS}`}
              aria-label={lang === "hi" ? "दोहराएँ (2)" : "Repeat (2)"}
              aria-keyshortcuts="2"
              title={lang === "hi" ? "दोहराएँ (2)" : "Repeat (2)"}
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>

            {(isPlaying || isPaused) && (
              <button
                type="button"
                onClick={onStop}
                className={`inline-flex items-center justify-center min-w-8 min-h-9 w-8 xl:w-9 h-9 border-[1.5px] border-[var(--footer-border)] bg-transparent text-[var(--footer-ink)] hover:bg-[var(--footer-border)] transition-colors ${FOCUS_RING_CLS}`}
                aria-label={lang === "hi" ? "वाचन बंद करें" : "Stop reading"}
                aria-keyshortcuts="Escape"
                title={lang === "hi" ? "वाचन बंद करें" : "Stop reading"}
              >
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Progress scrubber */}
          <div className="flex-1 min-w-0 basis-[72px] xl:basis-[140px] flex items-center gap-1.5 xl:gap-2.5 px-0.5 xl:px-1">
            <span className="mono-data text-xs font-bold whitespace-nowrap text-[var(--footer-ink)]">
              {displayIndex}/{totalBlocks}
            </span>
            <input
              type="range"
              min={0}
              max={safeMax}
              step={1}
              value={Math.min(currentBlockIndex, safeMax)}
              disabled={totalBlocks === 0}
              onChange={(e) => {
                onSeekBlock(Number(e.target.value));
              }}
              aria-label={lang === "hi" ? "पृष्ठ अनुभाग प्रगति" : "Reading block progress"}
              aria-valuetext={
                totalBlocks > 0
                  ? lang === "hi"
                    ? `अनुभाग ${displayIndex} / ${totalBlocks}`
                    : `Section ${displayIndex} of ${totalBlocks}`
                  : lang === "hi"
                    ? "कोई अनुभाग लोड नहीं"
                    : "No sections loaded"
              }
              className={`reader-progress flex-1 min-w-[44px] xl:min-w-[90px] ${FOCUS_RING_CLS}`}
            />
          </div>

          {/* Voice, speed & AI tutor controls */}
          <div className="flex flex-nowrap items-center gap-1 xl:gap-1.5 w-full sm:w-auto min-w-0 shrink-0">
            <label htmlFor="reader-voice-select" className="inline-flex items-center gap-1 text-xs mono-data text-[var(--footer-muted)] min-w-0 flex-1 sm:flex-none">
              <Volume2 className="w-3.5 h-3.5 shrink-0 hidden xl:block" aria-hidden="true" />
              <span className="sr-only">{lang === "hi" ? "आवाज़ चुनें" : "Select voice"}</span>
              <select
                id="reader-voice-select"
                aria-label={lang === "hi" ? "आवाज़ चुनें" : "Select voice"}
                value={langVoices.length > 0 ? selectedVoice : ""}
                onChange={(e) => {
                  if (e.target.value) onVoiceChange(e.target.value);
                }}
                disabled={langVoices.length === 0}
                className={`w-full min-w-0 max-w-full sm:w-auto sm:max-w-[96px] xl:max-w-[200px] min-h-8 h-8 px-1.5 xl:px-2 border-[1.5px] border-[var(--footer-border)] bg-[var(--footer-bg)] text-[var(--footer-ink)] text-xs mono-data font-bold truncate disabled:opacity-60 ${FOCUS_RING_CLS}`}
              >
                {langVoices.length === 0 ? (
                  <option value="">{lang === "hi" ? "डिफ़ॉल्ट आवाज़" : "Default voice"}</option>
                ) : (
                  langVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.short_label || v.label}
                    </option>
                  ))
                )}
              </select>
            </label>

            <label htmlFor="reader-rate-select" className="inline-flex items-center gap-1 text-xs mono-data text-[var(--footer-muted)] shrink-0">
              <span className="sr-only">{lang === "hi" ? "वाचन गति" : "Speech rate"}</span>
              <select
                id="reader-rate-select"
                aria-label={lang === "hi" ? "वाचन गति" : "Speech rate"}
                value={String(rate)}
                onChange={(e) => {
                  onRateChange(Number(e.target.value) as SpeechRate);
                }}
                className={`min-h-8 h-8 px-1 xl:px-2 border-[1.5px] border-[var(--footer-border)] bg-[var(--footer-bg)] text-[var(--footer-ink)] text-xs mono-data font-bold ${FOCUS_RING_CLS}`}
              >
                {SPEED_OPTIONS.map((sp) => (
                  <option key={sp} value={String(sp)}>
                    {sp.toFixed(sp % 1 === 0 ? 1 : sp * 10 % 1 === 0 ? 1 : 2)}×
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={onToggleNarrationMode}
              aria-pressed={narrationMode === "teach"}
              aria-label={modeFullLabel}
              className={`inline-flex items-center gap-1 min-h-8 h-8 px-1.5 xl:px-2.5 border-[1.5px] text-xs mono-data font-bold transition-colors whitespace-nowrap shrink-0 ${FOCUS_RING_CLS} ${
                narrationMode === "teach"
                  ? "border-[var(--footer-ink)] bg-[var(--footer-btn-bg)] text-[var(--footer-btn-ink)]"
                  : "border-[var(--footer-border)] bg-transparent text-[var(--footer-muted)] hover:bg-[var(--footer-border)]"
              }`}
              title={
                lang === "hi"
                  ? "AI शिक्षक मोड: पाठ्यपुस्तक को सरल, समझाने योग्य वाक्यों में बोलें"
                  : "AI Teach mode: explain whatever is on the page in simplified, teachable sentences instead of raw text-to-speech"
              }
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">{modeFullLabel}</span>
              <span className="xl:hidden">{modeCompactLabel}</span>
            </button>
          </div>
        </div>

        {/* Status readout is announced through the persistent global SrAnnouncer */}
        {statusMessage ? <span className="sr-only" data-status-snapshot="true" aria-hidden="true">{statusMessage}</span> : null}
      </div>
    </footer>
  );
}
