"use client";

import { Mic, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useBackgroundInert } from "@/components/SrAnnouncer";
import type { LanguageCode } from "@/types/stemsense";

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut: string;
  description: string;
  voicePhrase?: string;
  group?: string;
  isSetting?: boolean;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  mode: "commands" | "help";
  lang: LanguageCode;
  commands: PaletteCommand[];
  screenReaderMode?: boolean;
  onClose: () => void;
  onAnnounce?: (msg: string) => void;
}

function formatShortcutBadge(shortcut: string, screenReaderMode: boolean): string {
  const raw = shortcut.trim();
  if (!screenReaderMode || !raw) return raw;
  return raw
    .split("/")
    .map((part) => {
      const token = part.trim();
      if (!token) return token;
      if (/\b(?:Alt|Ctrl|Cmd|Meta)\+/i.test(token)) return token;
      const shiftMatch = token.match(/^Shift\+(.+)$/i);
      if (shiftMatch) return `Alt+Shift+${shiftMatch[1]}`;
      if (/^(?:Space|Enter|Tab|[0-9]|[A-Z])$/i.test(token)) {
        return `Alt+Shift+${token}`;
      }
      return token;
    })
    .join(" / ");
}

interface CommandGroupBucket {
  key: string;
  heading: string | null;
  items: Array<{ cmd: PaletteCommand; flatIndex: number }>;
}

function buildCommandGroups(
  list: PaletteCommand[],
  fallbackHeading: string
): { hasGroups: boolean; ordered: PaletteCommand[]; buckets: CommandGroupBucket[] } {
  const hasGroups = list.some((c) => Boolean(c.group?.trim()));
  if (!hasGroups) {
    return {
      hasGroups: false,
      ordered: list,
      buckets: [
        {
          key: "__ungrouped__",
          heading: null,
          items: list.map((cmd, flatIndex) => ({ cmd, flatIndex })),
        },
      ],
    };
  }
  const bucketMap = new Map<string, { key: string; heading: string; cmds: PaletteCommand[] }>();
  for (const cmd of list) {
    const rawGroup = cmd.group?.trim() || "";
    const key = rawGroup || "__other__";
    let entry = bucketMap.get(key);
    if (!entry) {
      entry = { key, heading: rawGroup || fallbackHeading, cmds: [] };
      bucketMap.set(key, entry);
    }
    entry.cmds.push(cmd);
  }
  const ordered: PaletteCommand[] = [];
  const buckets: CommandGroupBucket[] = [];
  for (const entry of bucketMap.values()) {
    const items = entry.cmds.map((cmd) => {
      const flatIndex = ordered.length;
      ordered.push(cmd);
      return { cmd, flatIndex };
    });
    buckets.push({ key: entry.key, heading: entry.heading, items });
  }
  return { hasGroups: true, ordered, buckets };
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

const SETTINGS_BADGES = new Set(["Menu", "Profile", "Toggle", "Tools", "Export"]);

function scoreCommandMatch(
  cmd: PaletteCommand,
  q: string,
  screenReaderMode: boolean
): number {
  const label = cmd.label.toLowerCase();
  const voice = cmd.voicePhrase?.toLowerCase() ?? "";
  const group = cmd.group?.toLowerCase() ?? "";
  const shortcut = cmd.shortcut.toLowerCase();
  const displayShortcut = formatShortcutBadge(cmd.shortcut, screenReaderMode).toLowerCase();
  const desc = cmd.description.toLowerCase();

  if (label === q) return 100;
  if (label.startsWith(q)) return 90;
  if (label.includes(q)) return 75;
  if (voice && (voice === q || voice.startsWith(q))) return 65;
  if (voice && voice.includes(q)) return 60;
  if (group && group.includes(q)) return 45;
  if (shortcut.includes(q) || displayShortcut.includes(q)) return 35;
  if (desc.includes(q)) return 20;
  return 0;
}

export function CommandPalette({
  open,
  mode,
  lang,
  commands,
  screenReaderMode = false,
  onClose,
  onAnnounce,
}: CommandPaletteProps) {
  const titleId = useId();
  const helpTabIdPrefix = useId();
  const [helpTab, setHelpTab] = useState<"shortcuts" | "settings">("shortcuts");
  const helpTabsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const groupIdPrefix = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const commandRanRef = useRef(false);
  const optionRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  useBackgroundInert(open);

  const fallbackGroupHeading = lang === "hi" ? "अन्य" : "Other";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands
      .map((cmd, index) => ({
        cmd,
        index,
        score: scoreCommandMatch(cmd, q, screenReaderMode),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.cmd);
  }, [commands, query, screenReaderMode]);

  const groupedCommands = useMemo(
    () => buildCommandGroups(filtered, fallbackGroupHeading),
    [filtered, fallbackGroupHeading]
  );

  const orderedCommands = groupedCommands.ordered;

  const groupedHelp = useMemo(() => {
    const tabItems = filtered.filter((cmd) => {
      const isSettingItem =
        cmd.isSetting !== undefined ? cmd.isSetting : SETTINGS_BADGES.has(cmd.shortcut);
      return helpTab === "settings" ? isSettingItem : !isSettingItem;
    });
    return buildCommandGroups(tabItems, fallbackGroupHeading);
  }, [filtered, helpTab, fallbackGroupHeading]);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    commandRanRef.current = false;
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    setQuery("");
    setActiveIndex(0);
    if (mode === "commands") {
      inputRef.current?.focus();
    } else {
      headingRef.current?.focus();
    }
    const t = window.setTimeout(() => {
      if (mode === "commands") {
        inputRef.current?.focus();
      } else {
        headingRef.current?.focus();
      }
    }, 30);
    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onWinEscape, true);
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      const shouldRestore = !commandRanRef.current;
      commandRanRef.current = false;
      if (shouldRestore) {
        window.setTimeout(() => {
          if (
            prev &&
            typeof prev.focus === "function" &&
            prev !== document.body &&
            document.body.contains(prev)
          ) {
            prev.focus();
            return;
          }
          const fallback =
            (document.getElementById("reader-main") as HTMLElement | null) ??
            (document.querySelector("main") as HTMLElement | null);
          fallback?.focus({ preventScroll: true });
        }, 0);
      }
    };
  }, [open, mode]);

  useEffect(() => {
    if (activeIndex >= orderedCommands.length) {
      setActiveIndex(Math.max(0, orderedCommands.length - 1));
    }
  }, [orderedCommands.length, activeIndex]);

  useEffect(() => {
    if (!open || mode !== "commands" || orderedCommands.length === 0) return;
    const el = optionRefs.current.get(activeIndex);
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      block: "nearest",
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [open, mode, activeIndex, orderedCommands.length]);

  if (!open) return null;

  const selectIndex = (next: number) => {
    if (orderedCommands.length === 0) return;
    const clamped = Math.max(0, Math.min(orderedCommands.length - 1, next));
    setActiveIndex(clamped);
    const item = orderedCommands[clamped];
    if (item && onAnnounce) {
      const displayShortcut = formatShortcutBadge(item.shortcut, screenReaderMode);
      const voicePart = item.voicePhrase
        ? lang === "hi"
          ? ` बोलें: ${item.voicePhrase}.`
          : ` Say: ${item.voicePhrase}.`
        : "";
      onAnnounce(
        lang === "hi"
          ? `${item.label}. शॉर्टकट ${displayShortcut}.${voicePart}`
          : `${item.label}. Shortcut ${displayShortcut}.${voicePart}`
      );
    }
  };

  const moveSelection = (delta: number) => {
    if (orderedCommands.length === 0) return;
    const next = (activeIndex + delta + orderedCommands.length) % orderedCommands.length;
    selectIndex(next);
  };

  const activeOptionId =
    mode === "commands" && orderedCommands[activeIndex]
      ? `${listboxId}-opt-${orderedCommands[activeIndex].id}`
      : undefined;

  const renderCommandOption = (cmd: PaletteCommand, idx: number) => {
    const selected = idx === activeIndex;
    const displayShortcut = formatShortcutBadge(cmd.shortcut, screenReaderMode);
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
          commandRanRef.current = true;
          onClose();
          cmd.run();
        }}
        className={`w-full text-left px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 cursor-pointer transition-colors ${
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
          {cmd.voicePhrase && (
            <p
              className={`mt-1 inline-flex items-center gap-1 text-xs break-words max-w-full ${
                selected ? "text-[var(--accent-ink)]" : "text-[var(--ink-secondary)]"
              }`}
            >
              <Mic className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="sr-only">
                {lang === "hi" ? "आवाज़ कमांड: " : "Say: "}
              </span>
              <span className="font-medium break-words">&ldquo;{cmd.voicePhrase}&rdquo;</span>
            </p>
          )}
        </div>
        <kbd
          className={`mono-data text-xs font-bold px-2 py-0.5 border self-start sm:self-center shrink-0 max-w-full break-words whitespace-normal sm:whitespace-nowrap ${
            selected
              ? "border-[var(--accent-ink)] text-[var(--accent-ink)]"
              : "border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)]"
          }`}
        >
          {displayShortcut}
        </kbd>
      </li>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-[var(--backdrop)] flex items-start justify-center pt-[10vh] px-3 sm:px-4"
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
            } else if (e.key === "Home" && orderedCommands.length > 0) {
              e.preventDefault();
              selectIndex(0);
            } else if (e.key === "End" && orderedCommands.length > 0) {
              e.preventDefault();
              selectIndex(orderedCommands.length - 1);
            } else if (e.key === "Enter" && orderedCommands[activeIndex]) {
              e.preventDefault();
              const cmd = orderedCommands[activeIndex];
              commandRanRef.current = true;
              onClose();
              cmd.run();
            }
          }
        }}
        className="w-full max-w-[600px] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] max-h-[78vh] flex flex-col overflow-hidden"
      >
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-3 sm:px-4 py-3 flex items-center justify-between gap-2">
          <h2
            ref={headingRef}
            tabIndex={-1}
            id={titleId}
            className="text-base font-bold break-words min-w-0 outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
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
            className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {mode === "help" && (
          <div
            role="tablist"
            aria-label={lang === "hi" ? "गाइड श्रेणियाँ" : "Guide categories"}
            className="flex border-b border-[var(--border-muted)] bg-[var(--bg-canvas)] px-3 pt-2 gap-1 overflow-x-auto"
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const next = helpTab === "shortcuts" ? "settings" : "shortcuts";
                setHelpTab(next);
                helpTabsRef.current[next === "shortcuts" ? 0 : 1]?.focus();
                if (!screenReaderMode && onAnnounce) {
                  onAnnounce(
                    next === "shortcuts"
                      ? lang === "hi" ? "शॉर्टकट टैब" : "Shortcuts tab"
                      : lang === "hi" ? "सेटिंग्स और प्रोफ़ाइल टैब" : "Settings and Profiles tab"
                  );
                }
              } else if (e.key === "Home") {
                e.preventDefault();
                setHelpTab("shortcuts");
                helpTabsRef.current[0]?.focus();
                if (!screenReaderMode && onAnnounce) {
                  onAnnounce(lang === "hi" ? "शॉर्टकट टैब" : "Shortcuts tab");
                }
              } else if (e.key === "End") {
                e.preventDefault();
                setHelpTab("settings");
                helpTabsRef.current[1]?.focus();
                if (!screenReaderMode && onAnnounce) {
                  onAnnounce(lang === "hi" ? "सेटिंग्स और प्रोफ़ाइल टैब" : "Settings and Profiles tab");
                }
              }
            }}
          >
            <button
              ref={(el) => {
                helpTabsRef.current[0] = el;
              }}
              id={`${helpTabIdPrefix}-tab-shortcuts`}
              type="button"
              role="tab"
              aria-selected={helpTab === "shortcuts"}
              aria-controls={`${helpTabIdPrefix}-panel-shortcuts`}
              tabIndex={helpTab === "shortcuts" ? 0 : -1}
              onClick={() => {
                setHelpTab("shortcuts");
                if (!screenReaderMode && onAnnounce) {
                  onAnnounce(lang === "hi" ? "शॉर्टकट टैब" : "Shortcuts tab");
                }
              }}
              className={`px-3 py-1.5 text-xs font-bold mono-data border-t border-l border-r transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${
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
              id={`${helpTabIdPrefix}-tab-settings`}
              type="button"
              role="tab"
              aria-selected={helpTab === "settings"}
              aria-controls={`${helpTabIdPrefix}-panel-settings`}
              tabIndex={helpTab === "settings" ? 0 : -1}
              onClick={() => {
                setHelpTab("settings");
                if (!screenReaderMode && onAnnounce) {
                  onAnnounce(lang === "hi" ? "सेटिंग्स और प्रोफ़ाइल टैब" : "Settings and Profiles tab");
                }
              }}
              className={`px-3 py-1.5 text-xs font-bold mono-data border-t border-l border-r transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${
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
          <>
            <div className="p-3 border-b border-[var(--border-muted)] flex items-center gap-2 bg-[var(--bg-plate)] ring-inset focus-within:ring-[3px] focus-within:ring-[var(--focus-ring)]">
              <Search className="w-4 h-4 text-[var(--ink-secondary)] shrink-0" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded={orderedCommands.length > 0}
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
                className="w-full min-w-0 bg-transparent text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] outline-none"
              />
            </div>
            {screenReaderMode && (
              <p className="px-3 sm:px-4 py-1.5 text-xs border-b border-[var(--border-muted)] bg-[var(--bg-chrome)] text-[var(--ink-secondary)]">
                {lang === "hi"
                  ? "स्क्रीन-रीडर फ़र्स्ट मोड चालू — शॉर्टकट Alt+Shift+... का उपयोग करते हैं।"
                  : "Screen-Reader First Mode active — shortcuts use Alt+Shift+..."}
              </p>
            )}
          </>
        )}

        <output aria-live="polite" aria-atomic="true" className="sr-only">
          {mode === "commands"
            ? lang === "hi"
              ? `${orderedCommands.length} कमांड उपलब्ध`
              : `${orderedCommands.length} matching command${orderedCommands.length === 1 ? "" : "s"}`
            : lang === "hi"
              ? `${groupedHelp.ordered.length} आइटम`
              : `${groupedHelp.ordered.length} item${groupedHelp.ordered.length === 1 ? "" : "s"} in ${helpTab === "shortcuts" ? "Shortcuts" : "Settings and Profiles"}`}
        </output>

        {orderedCommands.length === 0 ? (
          <p className="px-4 py-6 text-sm text-[var(--ink-secondary)] text-center">
            {lang === "hi" ? "कोई कमांड नहीं मिला।" : "No matching commands."}
          </p>
        ) : mode === "commands" ? (
          // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
          <ul
            id={listboxId}
            role="listbox"
            aria-label={lang === "hi" ? "उपलब्ध कमांड" : "Available commands"}
            className={`overflow-y-auto ${
              groupedCommands.hasGroups ? "" : "divide-y divide-[var(--border-muted)]"
            }`}
          >
            {groupedCommands.hasGroups
              ? groupedCommands.buckets.map((bucket) => {
                  const headingId = `${groupIdPrefix}-cmd-${bucket.key}`;
                  return (
                    // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
                    <li key={bucket.key} role="presentation">
                      <div
                        id={headingId}
                        aria-hidden="true"
                        className="px-3 sm:px-4 py-1.5 text-xs font-bold bg-[var(--bg-chrome)] text-[var(--ink-primary)] border-y border-[var(--border-muted)]"
                      >
                        {bucket.heading}
                      </div>
                      {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role */}
                      <ul
                        role="group"
                        aria-labelledby={headingId}
                        className="divide-y divide-[var(--border-muted)]"
                      >
                        {bucket.items.map(({ cmd, flatIndex }) =>
                          renderCommandOption(cmd, flatIndex)
                        )}
                      </ul>
                    </li>
                  );
                })
              : orderedCommands.map((cmd, idx) => renderCommandOption(cmd, idx))}
          </ul>
        ) : (
          <div
            id={`${helpTabIdPrefix}-panel-${helpTab}`}
            role="tabpanel"
            aria-labelledby={`${helpTabIdPrefix}-tab-${helpTab}`}
            className="overflow-y-auto"
          >
            <p className="px-3 sm:px-4 py-2 text-xs border-b border-[var(--border-muted)] bg-[var(--bg-plate)] text-[var(--ink-secondary)] break-words">
              {lang === "hi"
                ? "NVDA उपयोगकर्ता: सेल्फ़-वॉइसिंग के लिए NVDA+Shift+S (Sleep Mode) दबाएँ, या Settings & Profiles में Screen-Reader First Mode चालू करें।"
                : "NVDA tip: press NVDA+Shift+S (Sleep Mode) for dedicated self-voicing, or enable Screen-Reader First Mode under Settings & Profiles."}
            </p>
            {groupedHelp.hasGroups ? (
              groupedHelp.buckets.map((bucket) => {
                const headingId = `${groupIdPrefix}-help-${bucket.key}`;
                return (
                  <section key={bucket.key} aria-labelledby={headingId}>
                    <h3
                      id={headingId}
                      className="px-3 sm:px-4 py-1.5 text-xs font-bold bg-[var(--bg-chrome)] text-[var(--ink-primary)] border-y border-[var(--border-muted)]"
                    >
                      {bucket.heading}
                    </h3>
                    <ul className="divide-y divide-[var(--border-muted)]">
                      {bucket.items.map(({ cmd }) => {
                        const displayShortcut = formatShortcutBadge(cmd.shortcut, screenReaderMode);
                        return (
                          <li key={cmd.id}>
                            <button
                              type="button"
                              onClick={() => {
                                commandRanRef.current = true;
                                onClose();
                                cmd.run();
                              }}
                              className="w-full text-left px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 transition-colors hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-bold break-words">{cmd.label}</p>
                                <p className="text-xs break-words leading-snug mt-0.5 text-[var(--ink-secondary)]">
                                  {cmd.description}
                                </p>
                                {cmd.voicePhrase && (
                                  <p className="mt-1 inline-flex items-center gap-1 text-xs break-words max-w-full text-[var(--ink-secondary)]">
                                    <Mic className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span className="sr-only">
                                      {lang === "hi" ? "आवाज़ कमांड: " : "Say: "}
                                    </span>
                                    <span className="font-medium break-words">
                                      &ldquo;{cmd.voicePhrase}&rdquo;
                                    </span>
                                  </p>
                                )}
                              </div>
                              <kbd className="mono-data text-xs font-bold px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)] self-start sm:self-center shrink-0 max-w-full break-words whitespace-normal sm:whitespace-nowrap">
                                {displayShortcut}
                              </kbd>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })
            ) : (
              <ul className="divide-y divide-[var(--border-muted)]">
                {groupedHelp.ordered.map((cmd) => {
                  const displayShortcut = formatShortcutBadge(cmd.shortcut, screenReaderMode);
                  return (
                    <li key={cmd.id}>
                      <button
                        type="button"
                        onClick={() => {
                          commandRanRef.current = true;
                          onClose();
                          cmd.run();
                        }}
                        className="w-full text-left px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 transition-colors hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold break-words">{cmd.label}</p>
                          <p className="text-xs break-words leading-snug mt-0.5 text-[var(--ink-secondary)]">
                            {cmd.description}
                          </p>
                          {cmd.voicePhrase && (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs break-words max-w-full text-[var(--ink-secondary)]">
                              <Mic className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span className="sr-only">
                                {lang === "hi" ? "आवाज़ कमांड: " : "Say: "}
                              </span>
                              <span className="font-medium break-words">
                                &ldquo;{cmd.voicePhrase}&rdquo;
                              </span>
                            </p>
                          )}
                        </div>
                        <kbd className="mono-data text-xs font-bold px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)] self-start sm:self-center shrink-0 max-w-full break-words whitespace-normal sm:whitespace-nowrap">
                          {displayShortcut}
                        </kbd>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
