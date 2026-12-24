"use client";

import { useEffect, useMemo, useRef } from "react";
import { tokenizeForHighlight } from "@/lib/readingOrder";

interface WordHighlightTextProps {
  text: string;
  isActiveBlock: boolean;
  activeWordIndex: number; // -1 when none
  activeSentenceIndex: number; // -1 when none
  onWordClick?: (wordIndex: number, sentenceIndex: number) => void;
  className?: string;
}

export function WordHighlightText({
  text,
  isActiveBlock,
  activeWordIndex,
  activeSentenceIndex,
  onWordClick,
  className = "",
}: WordHighlightTextProps) {
  const tokens = useMemo(() => tokenizeForHighlight(text), [text]);
  const activeWordRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isActiveBlock || activeWordIndex < 0) return;
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.magnifierOpen === "true"
    ) {
      return;
    }
    const el = activeWordRef.current;
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [isActiveBlock, activeWordIndex]);

  return (
    <span className={className}>
      {tokens.map((tok, i) => {
        if (tok.wordIndex < 0) {
          if (tok.text.includes("\n")) {
            return <br key={`br-${i}`} />;
          }
          return <span key={`ws-${i}`}>{tok.text}</span>;
        }

        const isActiveWord = isActiveBlock && tok.wordIndex === activeWordIndex;
        const isActiveSentence =
          isActiveBlock &&
          activeSentenceIndex >= 0 &&
          tok.sentenceIndex === activeSentenceIndex;

        return (
          <button
            key={`w-${tok.wordIndex}`}
            type="button"
            tabIndex={-1}
            ref={isActiveWord ? activeWordRef : undefined}
            className="word-token inline p-0 m-0 border-0 bg-transparent font-inherit text-inherit text-left cursor-pointer align-baseline"
            data-word-index={tok.wordIndex}
            data-active-word={isActiveWord ? "true" : undefined}
            data-active-sentence={isActiveSentence ? "true" : undefined}
            onClick={(e) => {
              if (!onWordClick) return;
              e.stopPropagation();
              onWordClick(tok.wordIndex, tok.sentenceIndex);
            }}
          >
            {tok.text}
          </button>
        );
      })}
    </span>
  );
}
