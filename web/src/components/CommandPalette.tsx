"use client";

import { Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { LanguageCode } from "@/types/stemsense";

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut: string;
  description: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  mode: "commands" | "help";
  lang: LanguageCode;
  commands: PaletteCommand[];
  onClose: () => void;
  onAnnounce?: (msg: string) => void;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "textarea:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    return el.getClientRects().length > 0;
  });
}

function trapTabKey(e: React.KeyboardEvent, container: HTMLElement | null): void {
  if (e.key !== "Tab" || !container) return;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) {
    e.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement as HTMLElement | null;

  if (e.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else {
    if (!active || active === last || !container.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }
}

export function CommandPalette({
  open,
  mode,
  lang,
  commands,
  onClose,
  onAnnounce,
}: CommandPaletteProps) {
  const titleId = useId();
  const [helpTab, setHelpTab] = useState<"shortcuts" | "settings">("shortcuts");
  const settingsBadges = new Set(["Menu", "Profile", "Toggle", "Tools", "Export"]);
  const helpTabsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.shortcut.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    if (mode === "commands") {
      inputRef.current?.focus();
    } else {
      closeRef.current?.focus();
    }
    const t = window.setTimeout(() => {
      if (mode === "commands") {
        inputRef.current?.focus();
      } else {
        closeRef.current?.focus();
      }
    }, 30);
    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onWinEscape, true);
    };
  }, [open, mode, onClose]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open || mode !== "commands" || filtered.length === 0) return;
    const el = optionRefs.current.get(activeIndex);
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      block: "nearest",
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [open, mode, activeIndex, filtered.length]);

  if (!open) return null;

  const moveSelection = (delta: number) => {
    if (filtered.length === 0) return;
    const next = (activeIndex + delta + filtered.length) % filtered.length;
    setActiveIndex(next);
    const item = filtered[next];
    if (item && onAnnounce) {
      onAnnounce(
        lang === "hi"
          ? `${item.label}. शॉर्टकट ${item.shortcut}.`
          : `${item.label}. Shortcut ${item.shortcut}.`
      );
    }
  };

  const activeOptionId =
    mode === "commands" && filtered[activeIndex]
      ? `${listboxId}-opt-${filtered[activeIndex].id}`
      : undefined;

  return (
    <div
      className="fixed inset-0 z-[100] bg-[var(--backdrop)] flex items-start justify-center pt-[10vh] px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <dialog
        open
        ref={dialogRef as unknown as React.RefObject<HTMLDialogElement>}
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") {
            trapTabKey(e, dialogRef.current);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            return;
          }
          if (mode === "commands") {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              moveSelection(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              moveSelection(-1);
            } else if (e.key === "Enter" && filtered[activeIndex]) {
              e.preventDefault();
              const cmd = filtered[activeIndex];
              onClose();
              cmd.run();
            }
          }
        }}
        className="w-full max-w-[600px] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] max-h-[78vh] flex flex-col"
      >
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-base font-bold">
            {mode === "help"
              ? lang === "hi"
                ? "नंबर की गाइड (0–9, Space, Esc)"
                : "Number-Key Guide (0–9, Space, Esc)"
              : lang === "hi"
                ? "मेनू व सहायता (0)"
                : "Menu & Help (0)"}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={lang === "hi" ? "बंद करें" : "Close dialog"}
            className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {mode === "help" && (
          <div
            role="tablist"
            aria-label={lang === "hi" ? "गाइड श्रेणियाँ" : "Guide categories"}
            className="flex border-b border-[var(--border-muted)] bg-[var(--bg-canvas)] px-3 pt-2 gap-1"
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const next = helpTab === "shortcuts" ? "settings" : "shortcuts";
                setHelpTab(next);
                helpTabsRef.current[next === "shortcuts" ? 0 : 1]?.focus();
              }
            }}
          >
            <button
              ref={(el) => {
                helpTabsRef.current[0] = el;
              }}
              type="button"
              role="tab"
              aria-selected={helpTab === "shortcuts"}
              tabIndex={helpTab === "shortcuts" ? 0 : -1}
              onClick={() => setHelpTab("shortcuts")}
              className={`px-3 py-1.5 text-xs font-bold mono-data border-t border-l border-r transition-colors ${
                helpTab === "shortcuts"
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] -mb-px"
                  : "border-transparent bg-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {lang === "hi" ? "शॉर्टकट (0–9)" : "Shortcuts (0–9)"}
            </button>
            <button
              ref={(el) => {
                helpTabsRef.current[1] = el;
              }}
              type="button"
              role="tab"
              aria-selected={helpTab === "settings"}
              tabIndex={helpTab === "settings" ? 0 : -1}
              onClick={() => setHelpTab("settings")}
              className={`px-3 py-1.5 text-xs font-bold mono-data border-t border-l border-r transition-colors ${
                helpTab === "settings"
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] -mb-px"
                  : "border-transparent bg-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {lang === "hi" ? "सेटिंग्स और प्रोफ़ाइल" : "Settings & Profiles"}
            </button>
          </div>
        )}

        {mode === "commands" && (
          <div className="p-3 border-b border-[var(--border-muted)] flex items-center gap-2 bg-[var(--bg-plate)] ring-inset focus-within:ring-[3px] focus-within:ring-[var(--focus-ring)]">
            <Search className="w-4 h-4 text-[var(--ink-secondary)] shrink-0" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={filtered.length > 0}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              placeholder={
                lang === "hi"
                  ? "कमांड खोजें (जैसे Quiz, Ask, Next, Hindi)…"
                  : "Type a command (e.g. ask, quiz, diagram, next, hindi)…"
              }
              aria-label={lang === "hi" ? "कमांड खोजें" : "Search commands"}
              className="w-full bg-transparent text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] outline-none"
            />
          </div>
        )}

        {filtered.length === 0 ? (
          <p
            aria-live="polite"
            className="px-4 py-6 text-sm text-[var(--ink-secondary)] text-center"
          >
            {lang === "hi" ? "कोई कमांड नहीं मिला।" : "No matching commands."}
          </p>
        ) : mode === "commands" ? (
          // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
          <ul
            id={listboxId}
            role="listbox"
            aria-label={lang === "hi" ? "उपलब्ध कमांड" : "Available commands"}
            className="overflow-y-auto divide-y divide-[var(--border-muted)]"
          >
            {filtered.map((cmd, idx) => {
              const selected = idx === activeIndex;
              return (
                // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
                <li
                  key={cmd.id}
                  id={`${listboxId}-opt-${cmd.id}`}
                  ref={(el) => {
                    if (el) optionRefs.current.set(idx, el);
                    else optionRefs.current.delete(idx);
                  }}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onClose();
                    cmd.run();
                  }}
                  className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    selected
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold break-words">{cmd.label}</p>
                    <p
                      className={`text-xs break-words leading-snug mt-0.5 ${
                        selected ? "text-[var(--accent-ink)]" : "text-[var(--ink-secondary)]"
                      }`}
                    >
                      {cmd.description}
                    </p>
                  </div>
                  <kbd
                    className={`mono-data text-xs font-bold px-2 py-0.5 border shrink-0 ${
                      selected
                        ? "border-[var(--accent-ink)] text-[var(--accent-ink)]"
                        : "border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)]"
                    }`}
                  >
                    {cmd.shortcut}
                  </kbd>
                </li>
              );
            })}
          </ul>
        ) : (
          <div
            role="tabpanel"
            aria-label={
              helpTab === "shortcuts"
                ? lang === "hi"
                  ? "शॉर्टकट (0–9)"
                  : "Shortcuts (0–9)"
                : lang === "hi"
                  ? "सेटिंग्स और प्रोफ़ाइल"
                  : "Settings & Profiles"
            }
            className="overflow-y-auto"
          >
          <p className="px-4 py-2 text-xs border-b border-[var(--border-muted)] bg-[var(--bg-plate)] text-[var(--ink-secondary)]">
            {lang === "hi"
              ? "NVDA उपयोगकर्ता: सेल्फ़-वॉइसिंग के लिए NVDA+Shift+S (Sleep Mode) दबाएँ, या Settings & Profiles में Screen-Reader First Mode चालू करें।"
              : "NVDA tip: press NVDA+Shift+S (Sleep Mode) for dedicated self-voicing, or enable Screen-Reader First Mode under Settings & Profiles."}
          </p>
          <ul className="divide-y divide-[var(--border-muted)]">
            {filtered
              .filter((cmd) =>
                helpTab === "settings"
                  ? settingsBadges.has(cmd.shortcut)
                  : !settingsBadges.has(cmd.shortcut),
              )
              .map((cmd) => (
              <li key={cmd.id}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    cmd.run();
                  }}
                  className="w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 transition-colors hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold break-words">{cmd.label}</p>
                    <p className="text-xs break-words leading-snug mt-0.5 text-[var(--ink-secondary)]">
                      {cmd.description}
                    </p>
                  </div>
                  <kbd className="mono-data text-xs font-bold px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)] shrink-0">
                    {cmd.shortcut}
                  </kbd>
                </button>
              </li>
            ))}
          </ul>
          </div>
        )}
      </dialog>
    </div>
  );
}
