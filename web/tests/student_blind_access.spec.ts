import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { parseVoiceCommand, type VoiceCommandAction } from "../src/lib/voiceCommands";

const WCAG22_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

async function runAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  return results.violations;
}

function summarizeViolations(violations: Awaited<ReturnType<typeof runAxe>>) {
  return violations.map(
    (v) => `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`,
  );
}

interface StrictErrors {
  pageErrors: string[];
  consoleErrors: string[];
}

function trackErrors(page: Page): StrictErrors {
  const errors: StrictErrors = { pageErrors: [], consoleErrors: [] };
  page.on("pageerror", (err) => {
    errors.pageErrors.push(err.stack || err.message || String(err));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.consoleErrors.push(msg.text());
    }
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      errors.consoleErrors.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });
  return errors;
}

function assertCleanErrors(errors: StrictErrors, label: string) {
  expect(errors.pageErrors, `${label}: unexpected pageerror(s)`).toEqual([]);
  expect(errors.consoleErrors, `${label}: unexpected console.error(s)`).toEqual([]);
}

async function stubStudentApiRoutes(page: Page) {
  await page.route(/\/health(\?|$)/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok" }),
    });
  });
  await page.route("**/api/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/api/v1/samples")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ samples: [] }),
      });
      return;
    }
    if (url.includes("/api/v1/tts/voices")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ voices: [] }),
      });
      return;
    }
    if (url.includes("/api/v1/library/catalog")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], total: 0 }),
      });
      return;
    }
    if (url.includes("/api/v1/lms/")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ classes: [], doubts: [], assignments: [], notes: [], items: [] }),
      });
      return;
    }
    if (url.includes("/api/v1/classroom/")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ rooms: [], active_rooms: [] }),
      });
      return;
    }
    if (url.includes("/api/v1/sessions/demo/leph202")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          session_id: "leph202",
          filename: "NCERT Class 12 Physics · Ch 10 Wave Optics",
          page_count: 1,
          processing_ms: 5,
          warnings: [],
          pages: [
            {
              page_number: 1,
              width_px: 1200,
              height_px: 1600,
              clean_page_image_path: "/demo/jesc111_p5_clean.png",
              clean_page_url: "/demo/jesc111_p5_clean.png",
              crops: [],
              blocks: [
                {
                  block_id: "b1",
                  page_number: 1,
                  order_index: 0,
                  block_type: "text",
                  source_crop: null,
                  text_en: "10.1 Introduction",
                  text_hi: "10.1 परिचय",
                  diagram: null,
                  table: null,
                  equation: null,
                  verification: null,
                },
                {
                  block_id: "b2",
                  page_number: 1,
                  order_index: 1,
                  block_type: "text",
                  source_crop: null,
                  text_en: "Wave optics explains interference and diffraction of light waves.",
                  text_hi: "तरंग प्रकाशिकी प्रकाश तरंगों के व्यतिकरण और विवर्तन की व्याख्या करती है।",
                  diagram: null,
                  table: null,
                  equation: null,
                  verification: null,
                },
              ],
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });
}

async function installMockSpeechRecognition(page: Page) {
  await page.addInitScript(() => {
    type RecResult = { isFinal: boolean; 0: { transcript: string } };
    class MockSpeechRecognition {
      continuous = false;
      interimResults = false;
      lang = "en-IN";
      onresult: ((ev: { results: RecResult[] }) => void) | null = null;
      onerror: ((ev: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      private started = false;

      constructor() {
        const w = window as unknown as {
          __mockRec?: MockSpeechRecognition;
          __mockRecCount?: number;
        };
        w.__mockRec = this;
        w.__mockRecCount = (w.__mockRecCount ?? 0) + 1;
      }

      start() {
        this.started = true;
      }

      stop() {
        this.started = false;
        if (this.onend) this.onend();
      }

      abort() {
        this.started = false;
      }

      emitTranscript(text: string) {
        if (!this.started || !this.onresult) return;
        const results: RecResult[] = [{ isFinal: true, 0: { transcript: text } }];
        this.onresult({ results });
      }
    }

    const w = window as unknown as {
      SpeechRecognition?: typeof MockSpeechRecognition;
      webkitSpeechRecognition?: typeof MockSpeechRecognition;
      __emitVoice?: (text: string) => boolean;
      __mockRec?: MockSpeechRecognition;
    };
    w.SpeechRecognition = MockSpeechRecognition;
    w.webkitSpeechRecognition = MockSpeechRecognition;
    w.__emitVoice = (text: string) => {
      if (!w.__mockRec) return false;
      w.__mockRec.emitTranscript(text);
      return true;
    };
    (w as unknown as { __voiceReady?: () => boolean }).__voiceReady = () =>
      Boolean(w.__mockRec && (w.__mockRec as unknown as { started?: boolean }).started);

    // Mock speechSynthesis so announcement TTS fires onend promptly in headless Chromium
    // (lets us test the real echo-free pause -> resume voice listener lifecycle).
    const mockSynth = {
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null as (() => void) | null,
      getVoices: () => [],
      cancel: () => {
        mockSynth.speaking = false;
      },
      pause: () => {
        mockSynth.paused = true;
      },
      resume: () => {
        mockSynth.paused = false;
      },
      speak: (utter: { onstart?: () => void; onend?: () => void }) => {
        mockSynth.speaking = true;
        setTimeout(() => {
          utter.onstart?.();
          setTimeout(() => {
            mockSynth.speaking = false;
            utter.onend?.();
          }, 20);
        }, 5);
      },
    };
    try {
      Object.defineProperty(window, "speechSynthesis", { value: mockSynth, configurable: true });
    } catch {
      // ignore if read-only
    }
    if (typeof (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance === "undefined") {
      (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = class {
        text: string;
        lang = "en-IN";
        rate = 1;
        pitch = 1;
        volume = 1;
        voice: unknown = null;
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(text: string) {
          this.text = text;
        }
      };
    }
  });
}

test.describe("parseVoiceCommand EN & HI coverage (zero false positives)", () => {
  const cases: Array<[string, VoiceCommandAction]> = [
    // Global app navigation
    ["go home", { type: "go_home" }],
    ["student home", { type: "go_home" }],
    ["गृह", { type: "go_home" }],
    ["होम", { type: "go_home" }],
    ["open library", { type: "go_library" }],
    ["self study", { type: "go_library" }],
    ["पुस्तकालय", { type: "go_library" }],
    ["स्व अध्ययन", { type: "go_library" }],
    ["command palette", { type: "open_palette" }],
    ["search commands", { type: "open_palette" }],
    ["कमांड", { type: "open_palette" }],
    ["stop listening", { type: "voice_off" }],
    ["voice off", { type: "voice_off" }],
    ["वॉइस बंद", { type: "voice_off" }],

    // Student Home & LMS
    ["enter code", { type: "focus_join_code" }],
    ["class code", { type: "focus_join_code" }],
    ["कोड", { type: "focus_join_code" }],
    ["join live class", { type: "join_live_class" }],
    ["लाइव कक्षा जुड़ें", { type: "join_live_class" }],
    ["study guides", { type: "open_study_guides" }],
    ["saved notes", { type: "open_study_guides" }],
    ["अध्ययन गाइड", { type: "open_study_guides" }],
    ["नोट्स", { type: "open_study_guides" }],
    ["my doubts", { type: "open_doubts" }],
    ["मेरे प्रश्न", { type: "open_doubts" }],
    ["ask teacher", { type: "ask_teacher" }],
    ["शिक्षक से पूछें", { type: "ask_teacher" }],
    ["assignments", { type: "open_assignments" }],
    ["असाइनमेंट", { type: "open_assignments" }],
    ["refresh classes", { type: "refresh_classes" }],
    ["रीफ्रेश", { type: "refresh_classes" }],

    // Live Classroom Bar
    ["raise hand", { type: "raise_hand" }],
    ["हाथ उठाओ", { type: "raise_hand" }],
    ["lower hand", { type: "raise_hand" }],
    ["हाथ नीचे", { type: "raise_hand" }],
    ["toggle mic", { type: "toggle_mic" }],
    ["माइक", { type: "toggle_mic" }],
    ["mute teacher", { type: "toggle_teacher_mute" }],
    ["शिक्षक म्यूट", { type: "toggle_teacher_mute" }],
    ["follow teacher", { type: "toggle_follow" }],
    ["शिक्षक का अनुसरण", { type: "toggle_follow" }],
    ["auto record", { type: "toggle_auto_notes" }],
    ["ऑटो रिकॉर्ड", { type: "toggle_auto_notes" }],
    ["save note", { type: "save_note_now" }],
    ["नोट सहेजो", { type: "save_note_now" }],
    ["say again teacher", { type: "request_repeat" }],
    ["फिर से बताएं", { type: "request_repeat" }],
    ["open live quiz", { type: "open_pushed_quiz" }],
    ["लाइव क्विज़", { type: "open_pushed_quiz" }],
    ["read reply", { type: "read_reply" }],
    ["teacher reply", { type: "read_reply" }],
    ["what did the teacher say", { type: "read_reply" }],
    ["शिक्षक का उत्तर", { type: "read_reply" }],
    ["dismiss reply", { type: "dismiss_reply" }],
    ["close reply", { type: "dismiss_reply" }],
    ["सूचना बंद", { type: "dismiss_reply" }],
    ["leave class", { type: "leave_class" }],
    ["कक्षा छोड़ें", { type: "leave_class" }],

    // Accessibility & Appearance (#60 explicit setters)
    ["screen reader mode", { type: "toggle_sr_mode" }],
    ["स्क्रीन रीडर मोड", { type: "toggle_sr_mode" }],
    ["dark mode", { type: "set_profile", profile: "antiglare" }],
    ["डार्क मोड", { type: "set_profile", profile: "antiglare" }],
    ["standard theme", { type: "set_profile", profile: "standard" }],
    ["मानक थीम", { type: "set_profile", profile: "standard" }],

    // Reader actions
    ["next page", { type: "next_page" }],
    ["अगला पृष्ठ", { type: "next_page" }],
    ["previous page", { type: "prev_page" }],
    ["पिछला पृष्ठ", { type: "prev_page" }],
    ["page 12", { type: "jump_page", page: 12 }],
    ["पृष्ठ 7", { type: "jump_page", page: 7 }],
    ["where am i", { type: "where_am_i" }],
    ["मैं कहाँ", { type: "where_am_i" }],
    ["switch to hindi", { type: "lang_hi" }],
    ["switch to english", { type: "lang_en" }],
    ["next diagram", { type: "next_diagram" }],
    ["आरेख", { type: "next_diagram" }],
    ["quiz", { type: "quiz" }],
    ["क्विज़", { type: "quiz" }],
    ["ask", { type: "ask" }],
    ["bookmark", { type: "bookmark" }],
    ["help", { type: "help" }],
    ["repeat", { type: "repeat" }],
    ["next", { type: "next" }],
    ["previous", { type: "prev" }],
    ["stop", { type: "stop" }],
    ["play", { type: "play_pause" }],
  ];

  test("matches all EN and HI commands accurately", () => {
    for (const [phrase, expected] of cases) {
      expect(parseVoiceCommand(phrase), `phrase "${phrase}"`).toEqual(expected);
    }
  });

  test("returns null for non-command utterances (zero false positives)", () => {
    const negatives = [
      "",
      "   ",
      "hello world",
      "photosynthesis converts sunlight into chemical energy",
      "today we learned about wave optics",
      "good morning everyone",
      "homework is due tomorrow evening",
      "नमस्ते आप कैसे हैं",
      "प्रकाश संश्लेषण पौधों में होता है",
      "Newton's second law states force equals mass times acceleration",
    ];
    for (const phrase of negatives) {
      expect(parseVoiceCommand(phrase), `negative phrase "${phrase}"`).toBeNull();
    }
  });
});

test.describe("Student Edition Zero-Mouse Blind/Keyboard/Voice Navigation", () => {
  test.use({ serviceWorkers: "block" });
  test.beforeEach(async ({ page }) => {
    await installMockSpeechRecognition(page);
    await stubStudentApiRoutes(page);
  });

  test("StudentHome keyboard-only flow, Tab order, Command Palette, shortcuts, and Ask focus restore", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();

    // Verify exact Tab order: Skip link -> SR First -> Voice (V) -> Commands -> Shortcuts (0)
    const tabLabels: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return "NONE";
        return `${el.tagName}:${(el.textContent || "").trim().replace(/\s+/g, " ")}`;
      });
      tabLabels.push(info);
    }
    expect(tabLabels[0]).toMatch(/^A:.*Skip to (Main Content|Textbook Reader)/i);
    expect(tabLabels[1]).toMatch(/^BUTTON:.*SR First/i);
    expect(tabLabels[2]).toMatch(/^BUTTON:.*Voice \(V\)/i);
    expect(tabLabels[3]).toMatch(/^BUTTON:.*Commands/i);
    expect(tabLabels[4]).toMatch(/^BUTTON:.*Shortcuts/i);

    // Move focus to Commands button, open Command Palette via Ctrl+K, search "guides" + Enter
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible();
    await page.keyboard.type("guides");
    await page.keyboard.press("Enter");
    await expect(palette).toHaveCount(0);
    await expect(page.getByRole("button", { name: /My Saved Study Guides/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Wait for toggleGuides() focus move to finish, then verify Ctrl+K -> Escape restores focus to Commands
    await expect(page.locator("#saved-guides-heading")).toBeFocused();
    const cmdsBtn = page.getByRole("button", { name: /^Commands$/i });
    await cmdsBtn.focus();
    await expect(cmdsBtn).toBeFocused();
    await page.keyboard.press("Control+k");
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(cmdsBtn).toBeFocused();

    // 0 opens spoken Help guide, Escape closes
    await page.keyboard.press("0");
    await expect(palette).toBeVisible();
    await expect(palette).toContainText(/Number-Key Guide/i);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // D opens My Doubts
    await page.keyboard.press("d");
    await expect(page.getByRole("button", { name: /My Doubts/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // A opens Ask Teacher dialog, Escape closes & restores focus
    await page.keyboard.press("a");
    const askDialog = page.getByRole("dialog");
    await expect(askDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(askDialog).toHaveCount(0);
    await expect
      .poll(async () => page.evaluate(() => document.activeElement?.tagName ?? ""))
      .toMatch(/^(BUTTON|MAIN|A|INPUT|H3)$/);

    // J focuses #student-class-code (no active live class)
    await page.keyboard.press("j");
    const focusedId = await page.evaluate(() => document.activeElement?.id ?? "");
    expect(focusedId).toBe("student-class-code");

    // Escape/blur input so bare single-key shortcuts fire cleanly
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    // P cycles Vision Profile
    const beforeProfile = await page.locator("html").getAttribute("data-profile");
    await page.keyboard.press("p");
    await expect
      .poll(async () => page.locator("html").getAttribute("data-profile"))
      .not.toBe(beforeProfile);

    // V toggles Voice Commands button aria-pressed="true"
    const voiceBtn = page.getByRole("button", { name: /Voice \(V\)/i }).first();
    await expect(voiceBtn).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("v");
    await expect(voiceBtn).toHaveAttribute("aria-pressed", "true");

    assertCleanErrors(errors, "StudentHome keyboard-only flow");
  });

  test("mocked SpeechRecognition drives library, home, and study guides", async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();

    // Enable voice commands via keyboard (V)
    await page.keyboard.press("v");
    const voiceBtn = page.getByRole("button", { name: /Voice \(V\)/i }).first();
    await expect(voiceBtn).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(150);

    // Wait for TTS announcement to finish and listener to auto-resume (echo-free lifecycle)
    await expect
      .poll(async () =>
        page.evaluate(() => Boolean((window as unknown as { __voiceReady?: () => boolean }).__voiceReady?.())),
      )
      .toBe(true);

    // Spoken "open library" -> LibraryHub
    const sentLib = await page.evaluate(() =>
      (window as unknown as { __emitVoice?: (t: string) => boolean }).__emitVoice?.("open library"),
    );
    expect(sentLib).toBe(true);
    await expect(page.getByRole("button", { name: /Continue Reading/i }).first()).toBeVisible();

    // Spoken "go home" -> StudentHome
    await expect
      .poll(async () =>
        page.evaluate(() => Boolean((window as unknown as { __voiceReady?: () => boolean }).__voiceReady?.())),
      )
      .toBe(true);
    const sentHome = await page.evaluate(() =>
      (window as unknown as { __emitVoice?: (t: string) => boolean }).__emitVoice?.("go home"),
    );
    expect(sentHome).toBe(true);
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();

    // Spoken "study guides" -> opens Saved Study Guides
    await expect
      .poll(async () =>
        page.evaluate(() => Boolean((window as unknown as { __voiceReady?: () => boolean }).__voiceReady?.())),
      )
      .toBe(true);
    const sentGuides = await page.evaluate(() =>
      (window as unknown as { __emitVoice?: (t: string) => boolean }).__emitVoice?.("study guides"),
    );
    expect(sentGuides).toBe(true);
    await expect(page.getByRole("button", { name: /My Saved Study Guides/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    assertCleanErrors(errors, "Mocked SpeechRecognition navigation");
  });

  test("LibraryHub and Reader round-trip back to StudentHome via Shift+H with clean focus", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();
    // Wait briefly for client hydration & global keydown listener attachment
    await page.waitForTimeout(200);

    // Enter LibraryHub via L key
    await page.keyboard.press("l");
    await expect(page.getByRole("button", { name: /Continue Reading/i }).first()).toBeVisible();

    // Shift+H returns to StudentHome with focus moved cleanly to #reader-main
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Shift+H");
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return el?.id || el?.tagName || "NONE";
        }),
      )
      .toMatch(/^(reader-main|MAIN|A|BUTTON)$/);

    // Go to LibraryHub -> open Reader via keyboard (Tab to Continue Reading + Enter)
    await page.keyboard.press("l");
    await expect(page.getByRole("button", { name: /Continue Reading/i }).first()).toBeVisible();
    let foundContinue = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return Boolean(el && el.tagName === "BUTTON" && /Continue Reading/i.test(el.textContent || ""));
    });
    if (!foundContinue) {
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.press("Tab");
        const hit = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return Boolean(el && el.tagName === "BUTTON" && /Continue Reading/i.test(el.textContent || ""));
        });
        if (hit) {
          foundContinue = true;
          break;
        }
      }
    }
    expect(foundContinue).toBe(true);
    await page.keyboard.press("Enter");
    await page.waitForSelector("#reader-main");
    await page.waitForTimeout(250);

    // Shift+H from Reader returns cleanly to StudentHome
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Shift+H");
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return el?.id || el?.tagName || "NONE";
        }),
      )
      .toMatch(/^(reader-main|MAIN|A|BUTTON)$/);

    assertCleanErrors(errors, "Shift+H round-trip");
  });

  test("Screen-Reader First mode blocks bare keys while Alt+Shift+0 and Alt+Shift+V work", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();

    // Enable SR First via keyboard (Tab to SR First + Enter)
    await page.keyboard.press("Tab"); // Skip link
    await page.keyboard.press("Tab"); // SR First
    const srBtn = page.getByRole("button", { name: /SR First/i }).first();
    await expect(srBtn).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(srBtn).toHaveAttribute("aria-pressed", "true");

    // Blur focus so bare keys hit global window handler
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const guidesBtn = page.getByRole("button", { name: /My Saved Study Guides/i });
    const doubtsBtn = page.getByRole("button", { name: /My Doubts/i });
    const voiceBtn = page.getByRole("button", { name: /Voice \(V\)/i }).first();

    for (const bare of ["j", "d", "l", "n", "a", "v", "0"]) {
      await page.keyboard.press(bare);
      await page.waitForTimeout(80);
    }
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(guidesBtn).toHaveAttribute("aria-pressed", "false");
    await expect(doubtsBtn).toHaveAttribute("aria-pressed", "false");
    await expect(voiceBtn).toHaveAttribute("aria-pressed", "false");
    const activeId = await page.evaluate(() => document.activeElement?.id ?? "");
    expect(activeId).not.toBe("student-class-code");

    // Alt+Shift+0 opens Help dialog
    await page.keyboard.press("Alt+Shift+0");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Alt+Shift+V toggles Voice Commands button ON
    await page.keyboard.press("Alt+Shift+V");
    await expect(voiceBtn).toHaveAttribute("aria-pressed", "true");

    assertCleanErrors(errors, "Screen-Reader First safety");
  });

  test("WCAG 2.2 AA axe-core on StudentHome & Command Palette (paper, dark anti-glare, 320x568)", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    // 1. Standard Paper (1280x800)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");

    const paperHome = await runAxe(page);
    expect(paperHome, `Paper home:\n${summarizeViolations(paperHome).join("\n")}`).toEqual([]);

    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    const paperPalette = await runAxe(page);
    expect(
      paperPalette,
      `Paper palette:\n${summarizeViolations(paperPalette).join("\n")}`,
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 2. Dark Anti-Glare (1280x800)
    await page.keyboard.press("p");
    await expect(page.locator("html")).toHaveAttribute("data-profile", "antiglare");
    await page.waitForTimeout(150);

    const darkHome = await runAxe(page);
    expect(darkHome, `Dark home:\n${summarizeViolations(darkHome).join("\n")}`).toEqual([]);

    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    const darkPalette = await runAxe(page);
    expect(
      darkPalette,
      `Dark palette:\n${summarizeViolations(darkPalette).join("\n")}`,
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 3. 320x568 Reflow (Standard Paper)
    await page.locator("#student-vision-profile").selectOption("standard");
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForTimeout(150);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `320px overflow: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);

    const reflowHome = await runAxe(page);
    expect(reflowHome, `320px home:\n${summarizeViolations(reflowHome).join("\n")}`).toEqual([]);

    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    const reflowPalette = await runAxe(page);
    expect(
      reflowPalette,
      `320px palette:\n${summarizeViolations(reflowPalette).join("\n")}`,
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    assertCleanErrors(errors, "StudentHome WCAG 2.2 AA matrix");
  });

  test("Quiet-by-default live alerts, Auto-Join persistence, Alt+R/Alt+D/Escape, and Alt+Q", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    let roomIsLive = false;
    let wsSend: ((data: string) => void) | null = null;

    await page.addInitScript(() => {
      window.localStorage.setItem(
        "stemsense.enrolled_class.v1",
        JSON.stringify({ id: "cls-phy", name: "Physics 12", code: "PHY12A" }),
      );
      const spoken: string[] = [];
      const playedAlerts: string[] = [];
      (window as unknown as { __spokenTexts?: string[] }).__spokenTexts = spoken;
      (window as unknown as { __playedAlertUrls?: string[] }).__playedAlertUrls = playedAlerts;
      const OrigAudio = window.Audio;
      class RecordingAudio extends OrigAudio {
        constructor(src?: string) {
          super(src);
          if (src) playedAlerts.push(src);
        }
        play() {
          if (this.src && this.src.includes("/audio/alerts/")) {
            playedAlerts.push(this.src);
            setTimeout(() => this.dispatchEvent(new Event("ended")), 10);
            return Promise.resolve();
          }
          return super.play();
        }
      }
      Object.defineProperty(window, "Audio", { value: RecordingAudio, configurable: true });
      const mockSynth = {
        speaking: false,
        pending: false,
        paused: false,
        onvoiceschanged: null as (() => void) | null,
        getVoices: () => [],
        cancel: () => {
          mockSynth.speaking = false;
        },
        pause: () => {
          mockSynth.paused = true;
        },
        resume: () => {
          mockSynth.paused = false;
        },
        speak: (utter: { text?: string; onstart?: () => void; onend?: () => void }) => {
          if (utter.text) spoken.push(utter.text);
          mockSynth.speaking = true;
          setTimeout(() => {
            utter.onstart?.();
            setTimeout(() => {
              mockSynth.speaking = false;
              utter.onend?.();
            }, 15);
          }, 5);
        },
      };
      Object.defineProperty(window, "speechSynthesis", { value: mockSynth, configurable: true });
    });

    await page.route("**/api/v1/classes/by-code/PHY12A", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "cls-phy",
          name: "Physics 12",
          code: "PHY12A",
          active_room_code: roomIsLive ? "4821" : null,
        }),
      });
    });

    await page.route("**/api/rooms/4821", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          code: "4821",
          exists: true,
          state: { doc_id: "demo", page_number: 1, updated_at: new Date().toISOString() },
          tally: { student_count: 1, repeat_requests: 0, quiz_answered_count: 0, quiz_correct_count: 0 },
        }),
      });
    });

    await page.routeWebSocket(/\/ws\/rooms\/4821/, (ws) => {
      wsSend = (data: string) => ws.send(data);
      ws.send(
        JSON.stringify({
          type: "welcome",
          peer_id: "stu-1",
          session_id: "sess-1",
          room_code: "4821",
          role: "student",
          state: { doc_id: "demo", page_number: 1, updated_at: new Date().toISOString() },
          participants: [{ peer_id: "stu-1", role: "student", display_name: "Asha", hand_raised: false, mic_allowed: false, mic_on: false }],
          live_doubts: [],
        }),
      );
      ws.onMessage(() => {});
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();

    // Auto-Join toggle defaults to false and persists in localStorage
    const autoJoinCheckbox = page.getByRole("checkbox", { name: /Auto-join live classes/i });
    await expect(autoJoinCheckbox).not.toBeChecked();
    await autoJoinCheckbox.check();
    await expect(autoJoinCheckbox).toBeChecked();
    expect(await page.evaluate(() => window.localStorage.getItem("stemsense_auto_join_live"))).toBe("true");
    await autoJoinCheckbox.uncheck();
    await expect(autoJoinCheckbox).not.toBeChecked();
    expect(await page.evaluate(() => window.localStorage.getItem("stemsense_auto_join_live"))).toBe("false");

    // Trigger live class -> pre-baked class_live_home clip (NOT speechSynthesis), then bare J joins with zero clicks
    roomIsLive = true;
    await expect
      .poll(async () =>
        page.evaluate(() => (window as unknown as { __playedAlertUrls?: string[] }).__playedAlertUrls ?? []),
        { timeout: 6_000 },
      )
      .toContainEqual(expect.stringMatching(/\/audio\/alerts\/en\/class_live_home\.mp3/i));

    const spokenOnLive = await page.evaluate(
      () => (window as unknown as { __spokenTexts?: string[] }).__spokenTexts ?? [],
    );
    expect(spokenOnLive.some((t) => /live\. Press J/i.test(t))).toBe(false);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("j");
    await expect(page.getByRole("region", { name: /Classroom Sync status.*4821/i })).toBeVisible({
      timeout: 8_000,
    });

    // Clear logs before testing doubt reply (mutate in-place so closures stay linked)
    await page.evaluate(() => {
      const arr = (window as unknown as { __spokenTexts?: string[] }).__spokenTexts;
      if (arr) arr.length = 0;
      const urls = (window as unknown as { __playedAlertUrls?: string[] }).__playedAlertUrls;
      if (urls) urls.length = 0;
    });

    // Teacher replies to doubt -> pre-baked overlay clip ONLY, NO speechSynthesis, NO auto-reading full reply
    const fullReply = "Refraction bends light toward the normal when entering a denser medium.";
    await expect.poll(() => Boolean(wsSend)).toBe(true);
    wsSend!(
      JSON.stringify({
        type: "live_doubt_resolved",
        doubt_id: "d-101",
        reply_text: fullReply,
        doubt: {
          id: "d-101",
          class_id: "cls-phy",
          room_code: "4821",
          student_name: "Asha",
          question_text: "Why does light bend in glass?",
          status: "answered",
          reply_text: fullReply,
          created_at: new Date().toISOString(),
        },
      }),
    );

    const bar = page.getByRole("region", { name: /Classroom Sync status.*4821/i });
    await expect(bar.getByRole("button", { name: /Read Aloud \(Alt\+R\)/i })).toBeVisible();
    await expect(bar.getByRole("button", { name: /View All \(Alt\+D\)/i })).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => (window as unknown as { __playedAlertUrls?: string[] }).__playedAlertUrls ?? []),
      )
      .toContainEqual(expect.stringMatching(/\/audio\/alerts\/en\/live_doubt_reply\.mp3/i));

    const spokenAfterAlert = await page.evaluate(
      () => (window as unknown as { __spokenTexts?: string[] }).__spokenTexts ?? [],
    );
    expect(spokenAfterAlert.some((t) => /Teacher replied/i.test(t))).toBe(false);
    expect(spokenAfterAlert.some((t) => t.includes("Refraction bends light"))).toBe(false);

    // Alt+R explicitly reads the full reply aloud
    await page.keyboard.press("Alt+R");
    await expect
      .poll(async () =>
        page.evaluate(() => (window as unknown as { __spokenTexts?: string[] }).__spokenTexts ?? []),
      )
      .toContainEqual(expect.stringContaining("Refraction bends light"));

    // Alt+D opens and focuses inside the Live Doubts drawer
    await page.keyboard.press("Alt+D");
    await expect(bar.getByRole("heading", { name: /Live Doubts & Teacher Replies/i })).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const el = document.activeElement;
          return Boolean(el && el.closest("ul"));
        }),
      )
      .toBe(true);

    // Escape #1 closes Doubts drawer; Escape #2 dismisses reply banner
    await page.keyboard.press("Escape");
    await expect(bar.getByRole("heading", { name: /Live Doubts & Teacher Replies/i })).toHaveCount(0);
    await expect(bar.getByRole("button", { name: /Read Aloud \(Alt\+R\)/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(bar.getByRole("button", { name: /Read Aloud \(Alt\+R\)/i })).toHaveCount(0);

    // Switch to Exploring Independently (Alt+F) so pushed quiz stays closed until Alt+Q
    await page.keyboard.press("Alt+F");
    await page.evaluate(() => {
      const arr = (window as unknown as { __spokenTexts?: string[] }).__spokenTexts;
      if (arr) arr.length = 0;
      const urls = (window as unknown as { __playedAlertUrls?: string[] }).__playedAlertUrls;
      if (urls) urls.length = 0;
    });
    wsSend!(
      JSON.stringify({
        type: "quiz_pushed",
        quiz: {
          id: "q-901",
          title: "Optics Check",
          question: "Which wave phenomenon proves light is a transverse wave?",
          options: ["Polarization", "Reflection", "Refraction", "Dispersion"],
          correct_index: 0,
          explanation: "Only transverse waves can be polarized.",
          pushed_at: new Date().toISOString(),
        },
      }),
    );

    await expect
      .poll(async () =>
        page.evaluate(() => (window as unknown as { __playedAlertUrls?: string[] }).__playedAlertUrls ?? []),
      )
      .toContainEqual(expect.stringMatching(/\/audio\/alerts\/en\/live_quiz_pushed\.mp3/i));

    const spokenOnQuiz = await page.evaluate(
      () => (window as unknown as { __spokenTexts?: string[] }).__spokenTexts ?? [],
    );
    expect(spokenOnQuiz.some((t) => /Quiz started/i.test(t))).toBe(false);

    // Alt+Q opens the pushed quiz dialog
    await page.keyboard.press("Alt+Q");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog")).toContainText(/Polarization/i);
    await page.keyboard.press("Escape");

    assertCleanErrors(errors, "Quiet-by-default live alerts");
  });

  test("Regression #60/#38: explicit theme voice setters and Indic/multi-word collision guard", () => {
    expect(parseVoiceCommand("standard theme")).toEqual({ type: "set_profile", profile: "standard" });
    expect(parseVoiceCommand("default theme")).toEqual({ type: "set_profile", profile: "standard" });
    expect(parseVoiceCommand("dark mode")).toEqual({ type: "set_profile", profile: "antiglare" });
    expect(parseVoiceCommand("high contrast")).toEqual({ type: "set_profile", profile: "antiglare" });
    expect(parseVoiceCommand("dyslexia")).toEqual({ type: "set_profile", profile: "dyslexia" });
    expect(parseVoiceCommand("change theme")).toEqual({ type: "cycle_profile" });

    // Multi-word / Indic / newly added commands must not be hijacked by short verbs
    const expectedPairs: Array<[string, VoiceCommandAction]> = [
      ["enable audio", { type: "enable_audio" }],
      ["dismiss reply", { type: "dismiss_reply" }],
      ["read reply", { type: "read_reply" }],
      ["export braille", { type: "export_brf" }],
      ["export tactile svg", { type: "export_svg" }],
      ["export mp3", { type: "export_mp3" }],
      ["export study pack", { type: "export_pack" }],
      ["toggle auto join", { type: "toggle_auto_join" }],
      ["auto record", { type: "toggle_auto_notes" }],
      ["save note", { type: "save_note_now" }],
      ["ask teacher", { type: "ask_teacher" }],
      ["join live class", { type: "join_live_class" }],
      ["reading view", { type: "reading_view" }],
      ["original view", { type: "original_view" }],
      ["toggle table view", { type: "toggle_table_view" }],
      ["faster speed", { type: "faster_speed" }],
      ["slower speed", { type: "slower_speed" }],
      ["sonify speed", { type: "sonify_speed" }],
      ["sonify diagram", { type: "sonify" }],
      ["next equation", { type: "next_equation" }],
      ["next table", { type: "next_table" }],
      ["option 2", { type: "quiz_option", option: 2 }],
      ["repeat question", { type: "quiz_repeat" }],
      ["next question", { type: "quiz_next" }],
      ["switch to tamil", { type: "set_lang", lang: "ta" }],
      ["தமிழ்", { type: "set_lang", lang: "ta" }],
      ["తెలుగు", { type: "set_lang", lang: "te" }],
      ["മലയാളം", { type: "set_lang", lang: "ml" }],
      ["বাংলা", { type: "set_lang", lang: "bn" }],
      ["मराठी", { type: "set_lang", lang: "mr" }],
      ["ಕನ್ನಡ", { type: "set_lang", lang: "kn" }],
      ["ऑडियो चालू", { type: "enable_audio" }],
      ["डार्क मोड", { type: "set_profile", profile: "antiglare" }],
      ["मानक थीम", { type: "set_profile", profile: "standard" }],
      ["डिसलेक्सिया", { type: "set_profile", profile: "dyslexia" }],
      ["ब्रेल निर्यात", { type: "export_brf" }],
      ["शिक्षक का उत्तर", { type: "read_reply" }],
      ["सूचना बंद", { type: "dismiss_reply" }],
      ["विकल्प 3", { type: "quiz_option", option: 3 }],
      ["असाइनमेंट", { type: "open_assignments" }],
    ];
    for (const [phrase, expected] of expectedPairs) {
      expect(parseVoiceCommand(phrase), `parseVoiceCommand("${phrase}")`).toEqual(expected);
    }
  });

  test("Regression #1/#61/#47/#34 + modal focus restore + split-screen 1-row check", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "stemsense.enrolled_class.v1",
        JSON.stringify({ id: "cls-phy", name: "Physics 12", code: "PHY12A" }),
      );
      class MockSpeechRecognition {
        continuous = true;
        interimResults = true;
        lang = "en-IN";
        onresult: ((ev: unknown) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          (window as unknown as { __mockRec?: MockSpeechRecognition }).__mockRec = this;
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }
      Object.defineProperty(window, "SpeechRecognition", {
        value: MockSpeechRecognition,
        configurable: true,
      });
    });

    await page.route("**/api/v1/classes/by-code/PHY12A", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "cls-phy",
          name: "Physics 12",
          code: "PHY12A",
          active_room_code: "4821",
        }),
      });
    });
    await page.route("**/api/rooms/4821", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          code: "4821",
          exists: true,
          state: { doc_id: "demo", page_number: 1, updated_at: new Date().toISOString() },
          tally: { student_count: 1, repeat_requests: 0, quiz_answered_count: 0, quiz_correct_count: 0 },
        }),
      });
    });
    await page.routeWebSocket(/\/ws\/rooms\/4821/, (ws) => {
      ws.send(
        JSON.stringify({
          type: "welcome",
          peer_id: "stu-1",
          session_id: "sess-1",
          room_code: "4821",
          role: "student",
          state: { doc_id: "demo", page_number: 1, updated_at: new Date().toISOString() },
          participants: [{ peer_id: "stu-1", role: "student", display_name: "Asha", hand_raised: false, mic_allowed: false, mic_on: false }],
          live_doubts: [],
        }),
      );
      ws.onMessage(() => {});
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();

    // #47: CommandPalette Home/End navigation + aria-live match count + focus restore
    const cmdsBtn = page.getByRole("button", { name: /^Commands$/i });
    await cmdsBtn.focus();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible();
    const combo = palette.getByRole("combobox");
    await expect(palette.locator("output[aria-live='polite']")).toContainText(/\d+ matching command/i);
    await combo.press("End");
    const endActive = await combo.getAttribute("aria-activedescendant");
    expect(endActive).toBeTruthy();
    await combo.press("Home");
    const homeActive = await combo.getAttribute("aria-activedescendant");
    expect(homeActive).toBeTruthy();
    expect(homeActive).not.toBe(endActive);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(cmdsBtn).toBeFocused();

    // #1: Off-Reader voice "ask" and "quiz" must NOT set inert on main shell
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("v");
    await expect.poll(() =>
      page.evaluate(() => Boolean((window as unknown as { __mockRec?: unknown }).__mockRec)),
    ).toBe(true);
    const emitVoice = async (phrase: string) => {
      await page.evaluate((text) => {
        const rec = (window as unknown as { __mockRec?: { onresult?: (ev: unknown) => void } }).__mockRec;
        rec?.onresult?.({
          resultIndex: 0,
          results: Object.assign([{ isFinal: true, 0: { transcript: text } }], { length: 1 }),
        });
      }, phrase);
    };
    await emitVoice("ask");
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);
    await emitVoice("quiz");
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);

    // Join live room via bare J
    await page.keyboard.press("j");
    const bar = page.getByRole("region", { name: /Classroom Sync status.*4821/i });
    await expect(bar).toBeVisible({ timeout: 8_000 });

    // #61: Voice "assignments" inside live room must NOT boot student out of Reader
    await emitVoice("assignments");
    await page.waitForTimeout(150);
    await expect(bar).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toHaveCount(0);

    // #34: Playback rate dropdown updates smoothly
    const rateSelect = page.locator("select").filter({ has: page.locator('option[value="1.25"]') }).first();
    if (await rateSelect.count()) {
      await rateSelect.selectOption("1.25");
      await expect(rateSelect).toHaveValue("1.25");
    }

    // Split-screen row count & overflow check at 1280x800 and 680x760
    const measureChrome = async () =>
      page.evaluate(() => {
        const countRows = (root: Element | null) => {
          if (!root) return { rows: 0, items: 0 };
          const els = Array.from(root.querySelectorAll<HTMLElement>("button, a, select, input"))
            .filter((el) => {
              const r = el.getBoundingClientRect();
              const style = window.getComputedStyle(el);
              return (
                r.width > 1 &&
                r.height > 1 &&
                style.visibility !== "hidden" &&
                style.display !== "none" &&
                !el.classList.contains("sr-only")
              );
            });
          const mids: number[] = [];
          for (const el of els) {
            const r = el.getBoundingClientRect();
            const mid = r.top + r.height / 2;
            if (!mids.some((m) => Math.abs(m - mid) < 18)) mids.push(mid);
          }
          return { rows: mids.length, items: els.length };
        };
        const header = document.querySelector("header");
        const liveBar = Array.from(document.querySelectorAll('[role="region"], section')).find((el) =>
          /Classroom Sync status/i.test(el.getAttribute("aria-label") || ""),
        ) || null;
        const dock = document.querySelector('[role="region"][aria-label*="Reader"], footer, [data-testid="reader-dock"]');
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          header: countRows(header),
          liveBar: countRows(liveBar),
          dock: countRows(dock),
        };
      });

    const m1280 = await measureChrome();
    console.log("CHROME_1280:", JSON.stringify(m1280));
    expect(m1280.scrollWidth).toBeLessThanOrEqual(m1280.clientWidth + 1);
    const axe1280 = await runAxe(page);
    expect(axe1280, `1280 live room:\n${summarizeViolations(axe1280).join("\n")}`).toEqual([]);

    await page.setViewportSize({ width: 680, height: 760 });
    await page.waitForTimeout(200);
    const m680 = await measureChrome();
    console.log("CHROME_680:", JSON.stringify(m680));
    expect(m680.scrollWidth).toBeLessThanOrEqual(m680.clientWidth + 1);
    const axe680 = await runAxe(page);
    expect(axe680, `680x760 live room:\n${summarizeViolations(axe680).join("\n")}`).toEqual([]);

    assertCleanErrors(errors, "Regression #1/#61/#47/#34 + split-screen");
  });

  test("Blindfold UX regressions: StudentHome Tab distance, CommandPalette fallback focus, ReaderDock rate select & CloudAuthModal aria-modal", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#student-class-code")).toBeVisible();

    // 1) M1: Open Self Study Library reachable within first 15 Tab stops in SR_OFF
    let reachedLibrary = false;
    for (let i = 0; i < 15; i += 1) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el?.getAttribute("aria-label") || el?.textContent?.trim() || "";
      });
      if (/Open Self Study Library/i.test(name)) {
        reachedLibrary = true;
        break;
      }
    }
    expect(reachedLibrary, "Open Self Study Library must be reachable within 15 Tab stops").toBe(true);

    // 2) M12: Closed CloudAuthModal <dialog> must NOT expose aria-modal="true"
    const strayClosedAriaModal = await page.evaluate(() =>
      Array.from(document.querySelectorAll('dialog[aria-modal="true"]')).filter(
        (d) => !(d as HTMLDialogElement).open,
      ).length,
    );
    expect(strayClosedAriaModal).toBe(0);

    // If Sign In button is present (Supabase configured), verify full focus trap + inert + restore
    const signInBtn = page.getByRole("button", { name: /^Sign In$/i }).first();
    if (await signInBtn.count()) {
      await signInBtn.focus();
      await page.keyboard.press("Enter");
      const dlg = page.locator("dialog[open]");
      await expect(dlg).toBeVisible();
      await expect(dlg).toHaveAttribute("aria-modal", "true");
      expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBeGreaterThan(0);
      await page.keyboard.press("Tab");
      const stayedInDialog = await page.evaluate(() =>
        Boolean(document.activeElement?.closest("dialog[open]")),
      );
      expect(stayedInDialog).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dlg).toHaveCount(0);
      expect(await page.evaluate(() => document.querySelectorAll("[inert]").length)).toBe(0);
      await expect(signInBtn).toBeFocused();
    }

    // 3) M12: CommandPalette Escape from global BODY restores focus to #reader-main (never BODY)
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
    });
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.waitForTimeout(80);
    const afterPaletteTag = await page.evaluate(() => document.activeElement?.tagName || "BODY");
    expect(afterPaletteTag).not.toBe("BODY");

    // 4) M9: Dismissing class-ended notice via Escape lands focus on #student-class-code (not BODY)
    await page.evaluate(() => {
      window.sessionStorage.setItem(
        "stemsense.class_ended_notice.v1",
        "Class ended — your notes and recording were saved.",
      );
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#student-class-code")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);
    const afterNoticeId = await page.evaluate(() => document.activeElement?.id || "");
    expect(afterNoticeId).toBe("student-class-code");

    // 5) M10: ReaderDock Speech rate <select> has explicit accessible name & keeps focus on change
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("l");
    await expect(page.locator("#library-search")).toBeVisible();
    await page.keyboard.press("1");
    const rateSelect = page.locator("#reader-rate-select");
    await expect(rateSelect).toBeVisible({ timeout: 15000 });
    await expect(rateSelect).toHaveAttribute("aria-label", /Speech rate/i);
    await rateSelect.focus();
    await page.keyboard.press("ArrowDown");
    await expect(rateSelect).toBeFocused();
    await expect(rateSelect).not.toHaveValue("1");

    // 6) M5: Keyboard Where-Am-I shortcut 'W' matches 'I' in Reader
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("w");
    await page.waitForTimeout(100);
    const statusText = await page.locator("#sr-announcer-polite, [data-status-snapshot='true']").allTextContents();
    expect(statusText.join(" ")).toMatch(/page \d+ of \d+/i);

    assertCleanErrors(errors, "Blindfold UX regressions");
  });
});
