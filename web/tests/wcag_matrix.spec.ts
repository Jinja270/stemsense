import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const WCAG22_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

const VISION_STORAGE_KEY = "stemsense.vision_settings.v1";

interface ProfileMatrixCase {
  id: string;
  label: string;
  settings: {
    profile: string;
    theme: "paper" | "contrast" | "cb-safe";
    fontScale: number;
    invertDiagrams: boolean;
    singleColumn: boolean;
    lensStyle: "glass" | "band" | "off";
    reducedMotion: boolean;
    wideSpacing: boolean;
    steadyAnchors: boolean;
    screenReaderMode: boolean;
  };
  coreModalSweep?: boolean;
  reflowCheck?: boolean;
}

const PROFILES: ProfileMatrixCase[] = [
  {
    id: "standard",
    label: "Standard (Paper)",
    settings: {
      profile: "standard",
      theme: "paper",
      fontScale: 100,
      invertDiagrams: false,
      singleColumn: false,
      lensStyle: "glass",
      reducedMotion: false,
      wideSpacing: false,
      steadyAnchors: false,
      screenReaderMode: false,
    },
    coreModalSweep: true,
    reflowCheck: true,
  },
  {
    id: "antiglare",
    label: "Dark Anti-Glare",
    settings: {
      profile: "antiglare",
      theme: "contrast",
      fontScale: 112.5,
      invertDiagrams: true,
      singleColumn: false,
      lensStyle: "band",
      reducedMotion: false,
      wideSpacing: false,
      steadyAnchors: true,
      screenReaderMode: false,
    },
    coreModalSweep: true,
    reflowCheck: true,
  },
  {
    id: "tunnel",
    label: "Focus Column (High Contrast)",
    settings: {
      profile: "tunnel",
      theme: "contrast",
      fontScale: 125,
      invertDiagrams: true,
      singleColumn: true,
      lensStyle: "band",
      reducedMotion: true,
      wideSpacing: true,
      steadyAnchors: true,
      screenReaderMode: false,
    },
  },
  {
    id: "steady",
    label: "Steady Reader (High Contrast)",
    settings: {
      profile: "steady",
      theme: "contrast",
      fontScale: 125,
      invertDiagrams: true,
      singleColumn: false,
      lensStyle: "band",
      reducedMotion: true,
      wideSpacing: true,
      steadyAnchors: true,
      screenReaderMode: false,
    },
  },
  {
    id: "maxprint",
    label: "Low-Acuity Max Print (High Contrast)",
    settings: {
      profile: "maxprint",
      theme: "contrast",
      fontScale: 137.5,
      invertDiagrams: true,
      singleColumn: true,
      lensStyle: "band",
      reducedMotion: false,
      wideSpacing: true,
      steadyAnchors: true,
      screenReaderMode: false,
    },
    coreModalSweep: true,
    reflowCheck: true,
  },
  {
    id: "cbsafe",
    label: "Color-Blind Safe & Open",
    settings: {
      profile: "cbsafe",
      theme: "cb-safe",
      fontScale: 112.5,
      invertDiagrams: true,
      singleColumn: false,
      lensStyle: "band",
      reducedMotion: false,
      wideSpacing: true,
      steadyAnchors: true,
      screenReaderMode: false,
    },
    coreModalSweep: true,
    reflowCheck: true,
  },
  {
    id: "dyslexia",
    label: "Dyslexia & ADHD Focus",
    settings: {
      profile: "dyslexia",
      theme: "paper",
      fontScale: 112.5,
      invertDiagrams: false,
      singleColumn: true,
      lensStyle: "band",
      reducedMotion: true,
      wideSpacing: true,
      steadyAnchors: true,
      screenReaderMode: false,
    },
    coreModalSweep: true,
    reflowCheck: true,
  },
  {
    id: "sr-first",
    label: "Screen-Reader First (NVDA / JAWS)",
    settings: {
      profile: "standard",
      theme: "paper",
      fontScale: 100,
      invertDiagrams: false,
      singleColumn: false,
      lensStyle: "off",
      reducedMotion: true,
      wideSpacing: false,
      steadyAnchors: false,
      screenReaderMode: true,
    },
    coreModalSweep: true,
    reflowCheck: true,
  },
];

const MATRIX_DOC = {
  session_id: "test-wcag-matrix",
  filename: "NCERT Class 12 Physics · Ch 10 Wave Optics",
  page_count: 1,
  processing_ms: 8,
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
          block_id: "wm_b1_text",
          page_number: 1,
          order_index: 0,
          block_type: "text",
          source_crop: null,
          text_en:
            "10.1 Huygens Principle and Wave Interference across coherent sources producing stable bright and dark fringes.",
          text_hi: "10.1 हाइगेंस सिद्धांत और तरंग व्यतिकरण।",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
        {
          block_id: "wm_b2_eq",
          page_number: 1,
          order_index: 1,
          block_type: "equation",
          source_crop: null,
          text_en: null,
          text_hi: null,
          diagram: null,
          table: null,
          equation: {
            latex: "\\sum I_{in} = \\sum I_{out}",
            domain: "physics_units",
            spoken_en: "sum of I in equals sum of I out",
            spoken_hi: "अंदर आने वाली धाराओं का योग बाहर जाने वाली धाराओं के योग के बराबर है",
            steps: [],
            is_multi_step: false,
          },
          verification: {
            tier_passed: 2,
            valid_syntax: true,
            valid_symbolic: true,
            structural_valid: true,
            confidence: "high",
            warnings_en: [],
            warnings_hi: [],
          },
        },
        {
          block_id: "wm_b3_diag",
          page_number: 1,
          order_index: 2,
          block_type: "diagram",
          source_crop: {
            region_id: "r3_diag",
            page_number: 1,
            block_type: "diagram",
            bbox: { x1: 100, y1: 320, x2: 700, y2: 720 },
            image_path: "",
            image_width: 600,
            image_height: 400,
            caption_text: "Fig 10.1 Single-Slit Diffraction Intensity Curve",
            image_base64: null,
            crop_url: "/demo/jesc111_p5_fig11_2.png",
            order_index: 2,
          },
          text_en: null,
          text_hi: null,
          diagram: {
            diagram_type: "plot",
            title: "Wave Intensity Curve",
            nodes: [
              {
                id: "n1",
                label: "Central Peak",
                role: "peak",
                description: "Maximum intensity at theta equals zero",
              },
              {
                id: "n2",
                label: "First Minimum",
                role: "minimum",
                description: "Destructive interference dip",
              },
            ],
            edges: [
              { from_id: "n1", to_id: "n2", label: "falls sharply" },
            ],
            components: [],
            connections: [],
            axes: [
              {
                name: "x",
                label: "Position",
                unit: "mm",
                range_min: -5,
                range_max: 5,
                ticks: ["-5", "0", "5"],
              },
            ],
            curves: [
              {
                label: "I(x)",
                description: "Single-slit diffraction envelope",
                trend: "peaks at center then decays",
                key_points: ["0,1", "2,0.2"],
              },
            ],
            key_trends: ["Symmetric central maximum with decaying side lobes"],
            labels: ["Central Peak", "First Minimum"],
            summary_en:
              "Intensity peaks sharply at the center and decays symmetrically outward.",
            summary_hi: "तीव्रता केंद्र में अधिकतम है और दोनों ओर घटती है।",
          },
          table: null,
          equation: null,
          verification: {
            tier_passed: 2,
            valid_syntax: true,
            valid_symbolic: null,
            structural_valid: true,
            confidence: "high",
            warnings_en: [],
            warnings_hi: [],
          },
        },
      ],
    },
  ],
};

async function runAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  return results.violations;
}

function formatViolations(context: string, violations: Awaited<ReturnType<typeof runAxe>>) {
  if (violations.length === 0) return "";
  return (
    `${context} (${violations.length} rule(s)):\n` +
    violations
      .map((v) => {
        const nodes = v.nodes
          .slice(0, 3)
          .map(
            (n) =>
              `    target=${JSON.stringify(n.target)} summary=${(n.failureSummary || "").replace(/\s+/g, " ").slice(0, 180)}`,
          )
          .join("\n");
        return `  [${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))\n${nodes}`;
      })
      .join("\n")
  );
}

async function stubApiRoutes(page: Page) {
  await page.route("**/demo/**/*.json", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MATRIX_DOC),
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
    if (url.includes("/api/v1/tts/synthesize")) {
      await route.fulfill({ status: 503, body: "" });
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
    if (url.includes("/api/v1/sessions/demo/leph202")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MATRIX_DOC),
      });
      return;
    }
    if (url.includes("/api/v1/accessibility/math/convert")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          latex: "\\sum I_{in} = \\sum I_{out}",
          mathml: "<math><mrow><mo>∑</mo><msub><mi>I</mi><mi>in</mi></msub><mo>=</mo><mo>∑</mo><msub><mi>I</mi><mi>out</mi></msub></mrow></math>",
          nemeth_unicode: "⠨⠎⠠⠊⠰⠊⠝⠀⠨⠅⠀⠨⠎⠠⠊⠰⠕⠥⠞",
          nemeth_brf: ".s,i;in .k .s,i;out",
          ueb_unicode: "⠐⠎⠠⠊⠰⠊⠝⠀⠐⠶⠀⠐⠎⠠⠊⠰⠕⠥⠞",
          ueb_brf: "\"s,i;in \"7 \"s,i;out",
          speech: "sum of I in equals sum of I out",
          nav_tree: {
            id: "root",
            kind: "equation",
            speech: "sum of I in equals sum of I out",
            nemeth: "⠨⠎⠠⠊⠰⠊⠝⠀⠨⠅⠀⠨⠎⠠⠊⠰⠕⠥⠞",
            children: [
              {
                id: "lhs",
                kind: "expression",
                speech: "sum of I in",
                nemeth: "⠨⠎⠠⠊⠰⠊⠝",
                children: [],
              },
              {
                id: "rhs",
                kind: "expression",
                speech: "sum of I out",
                nemeth: "⠨⠎⠠⠊⠰⠕⠥⠞",
                children: [],
              },
            ],
          },
        }),
      });
      return;
    }
    if (url.includes("/api/v1/accessibility/braille-display/status")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          connected: false,
          liblouis: { available: false, tables: [] },
          cell_width: 40,
          lines_per_page: 25,
        }),
      });
      return;
    }
    if (url.includes("/api/v1/accessibility/braille-display/send")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          sent: false,
          preview_unicode: "⠓⠑⠇⠇⠕⠀⠺⠕⠗⠇⠙",
          preview_brf: "hello world",
          cells: 40,
          pages: [{ page_number: 1, brf: "hello world" }],
        }),
      });
      return;
    }
    if (url.includes("/api/v1/accessibility/tactile-svg")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" role="img" aria-label="Tactile Wave Curve"><title>Wave Curve</title><path d="M10 80 Q100 10 190 80" stroke="#000" fill="none"/></svg>',
          warnings: [],
        }),
      });
      return;
    }
    if (url.includes("/api/v1/tutor/quiz")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          questions: [
            {
              question: "Where does single-slit diffraction intensity peak?",
              options: ["At the center", "At the edges", "At infinity", "Nowhere"],
              correct_index: 0,
              explanation: "Constructive interference produces a central peak.",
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

async function seedVisionProfile(page: Page, profile: ProfileMatrixCase) {
  await page.addInitScript(
    ({ key, settings }) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(settings));
      } catch {
        // ignore storage restrictions
      }
    },
    { key: VISION_STORAGE_KEY, settings: profile.settings },
  );
}

async function openReaderFromLibrary(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(250);
  await page.getByRole("button", { name: /Continue Reading/i }).first().click();
  await page.waitForSelector("#reader-main");
  await page.waitForTimeout(350);
}

async function assertZeroOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body;
    const offenders: string[] = [];
    const maxRight = html.clientWidth + 2;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("header *, nav *, main *, footer *"))) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed") continue;
      if (el.classList.contains("sr-only") || el.classList.contains("skip-link")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right > maxRight) {
        // skip elements inside intentionally scrollable containers (e.g. katex-display, pre)
        const scrollParent = el.closest(".overflow-x-auto, .katex-display, pre");
        if (!scrollParent || scrollParent === el) {
          offenders.push(`${el.tagName}.${(el.className || "").toString().slice(0, 40)} right=${Math.round(rect.right)}/${html.clientWidth} "${(el.textContent || "").trim().slice(0, 24)}"`);
        }
      }
    }
    return {
      scrollWidth: html.scrollWidth,
      bodyScrollWidth: body.scrollWidth,
      clientWidth: html.clientWidth,
      offenders: offenders.slice(0, 10),
    };
  });

  expect(
    dims.scrollWidth,
    `${label}: horizontal overflow scrollWidth=${dims.scrollWidth} clientWidth=${dims.clientWidth}\nOffenders:\n${dims.offenders.join("\n")}`,
  ).toBeLessThanOrEqual(dims.clientWidth + 2);
}

interface ControlRect {
  label: string;
  x: number;
  y: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

function rectsOverlap(a: ControlRect, b: ControlRect): boolean {
  const pad = 1;
  return (
    a.x + pad < b.right &&
    a.right - pad > b.x &&
    a.y + pad < b.bottom &&
    a.bottom - pad > b.y
  );
}

async function assertPrimaryReaderControlsReachable(
  page: Page,
  label: string,
  singleColumn = false,
) {
  // Check skip link becomes visible and inside viewport on focus
  const skipLink = page.locator("a.skip-link").first();
  await expect(skipLink, `${label}: skip link must exist`).toBeAttached();
  await skipLink.focus();
  await page.waitForTimeout(50);
  const skipRect = await skipLink.boundingBox();
  expect(skipRect, `${label}: skip link must be visible when focused`).not.toBeNull();
  expect(skipRect!.x, `${label}: skip link x clipped`).toBeGreaterThanOrEqual(-1);
  expect(skipRect!.x + skipRect!.width, `${label}: skip link right clipped`).toBeLessThanOrEqual(322);

  // Move focus away so skip link hides again
  await page.evaluate(() => (document.querySelector("#reader-main") as HTMLElement | null)?.focus());
  await page.waitForTimeout(50);

  const controls = [
    { name: "Read/Pause", locator: page.locator("footer").getByRole("button", { name: /Read Page|Pause|Resume|Continue/i }).first() },
    { name: "Reading View", locator: page.getByRole("button", { name: /Reading View/i }).first() },
    {
      name: "Diagram/Tour",
      locator: singleColumn
        ? page.locator("nav").getByRole("button", { name: /Wave Intensity|Fig 10\.1|Fig 1|Diagram/i }).first()
        : page.locator("aside").first(),
    },
    { name: "Menu", locator: page.locator("header").getByRole("button", { name: /menu|spoken key guide/i }).first() },
  ];

  const rects: ControlRect[] = [];
  const vpWidth = 320;
  for (const ctrl of controls) {
    await expect(ctrl.locator, `${label}: ${ctrl.name} must be attached & visible`).toBeVisible();
    await ctrl.locator.scrollIntoViewIfNeeded();
    const box = await ctrl.locator.boundingBox();
    expect(box, `${label}: ${ctrl.name} must have bounding box`).not.toBeNull();
    expect(box!.width, `${label}: ${ctrl.name} width > 0`).toBeGreaterThan(8);
    expect(box!.height, `${label}: ${ctrl.name} height > 0`).toBeGreaterThan(8);
    expect(box!.x, `${label}: ${ctrl.name} left edge clipped (x=${box!.x})`).toBeGreaterThanOrEqual(-2);
    expect(
      box!.x + box!.width,
      `${label}: ${ctrl.name} right edge clipped (right=${box!.x + box!.width} > ${vpWidth})`,
    ).toBeLessThanOrEqual(vpWidth + 2);

    if (ctrl.name !== "Diagram/Tour") {
      // Check non-overlapping among interactive button controls
      // Note: scrollIntoViewIfNeeded shifts viewport, so compare viewport-relative positions after reset only for same-parent controls
      rects.push({
        label: ctrl.name,
        x: box!.x,
        y: box!.y,
        right: box!.x + box!.width,
        bottom: box!.y + box!.height,
        width: box!.width,
        height: box!.height,
      });
    }
  }

  // Check header controls don't overlap each other & footer controls don't overlap each other at 320px
  const overlapReport = await page.evaluate(() => {
    const issues: string[] = [];
    for (const containerSel of ["header", "nav", "footer"]) {
      const container = document.querySelector(containerSel);
      if (!container) continue;
      const buttons = Array.from(container.querySelectorAll<HTMLElement>("button, select, input"))
        .filter((el) => {
          const s = window.getComputedStyle(el);
          if (s.display === "none" || s.visibility === "hidden") return false;
          if (el.classList.contains("sr-only")) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map((el) => ({
          label: `${el.tagName}:${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}`,
          r: el.getBoundingClientRect(),
        }));
      for (let i = 0; i < buttons.length; i += 1) {
        for (let j = i + 1; j < buttons.length; j += 1) {
          const a = buttons[i].r;
          const b = buttons[j].r;
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 2 && oy > 2) {
            issues.push(`${containerSel}: "${buttons[i].label}" overlaps "${buttons[j].label}" (${Math.round(ox)}x${Math.round(oy)}px)`);
          }
        }
      }
    }
    return issues;
  });

  expect(overlapReport, `${label}: overlapping controls\n${overlapReport.join("\n")}`).toEqual([]);
  expect(rects.length).toBeGreaterThanOrEqual(3);
  void rectsOverlap;
}

test.describe("STEMSense Full WCAG 2.2 AA Theme & Modal Matrix", () => {
  test.beforeEach(async ({ page }) => {
    await stubApiRoutes(page);
  });

  for (const profile of PROFILES) {
    test(`[${profile.id}] ${profile.label}: Library Hub + Reader + Open Modals`, async ({
      page,
    }) => {
      await seedVisionProfile(page, profile);
      const failures: string[] = [];

      // 1. Library Hub
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(300);
      const domProfile = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        profile: document.documentElement.dataset.profile,
      }));
      expect(domProfile.theme).toBe(profile.settings.theme);

      const libViolations = await runAxe(page);
      if (libViolations.length > 0) failures.push(formatViolations(`${profile.id}/library`, libViolations));

      // 2. Reader (default open state with equation + diagram Guided Tour visible)
      await page.getByRole("button", { name: /Continue Reading/i }).first().click();
      await page.waitForSelector("#reader-main");
      await page.waitForTimeout(350);

      const readerViolations = await runAxe(page);
      if (readerViolations.length > 0) failures.push(formatViolations(`${profile.id}/reader`, readerViolations));

      if (profile.coreModalSweep) {
        const dialogShortcut = (digit: string) =>
          profile.settings.screenReaderMode ? `Alt+Shift+${digit}` : digit;

        // 3. Guided Tour open / active state (switch to Diagram tab in DiagramInspectorPanel)
        const diagJump = page.getByRole("button", { name: /Wave Intensity|Fig 10\.1|Fig 1|Diagram/i }).first();
        if (await diagJump.isVisible().catch(() => false)) {
          await diagJump.click();
          await page.waitForTimeout(200);
        }
        const tourViolations = await runAxe(page);
        if (tourViolations.length > 0) failures.push(formatViolations(`${profile.id}/guided-tour`, tourViolations));

        // 4. MathTreeExplorer open
        const exploreMathBtn = page.getByRole("button", { name: /Explore Math/i }).first();
        await expect(exploreMathBtn).toBeVisible();
        await exploreMathBtn.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.waitForTimeout(150);
        const mathTreeViolations = await runAxe(page);
        if (mathTreeViolations.length > 0) failures.push(formatViolations(`${profile.id}/math-tree`, mathTreeViolations));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);

        // 5. Ask This Page dialog open
        await page.evaluate(() => (document.querySelector("#reader-main") as HTMLElement | null)?.focus());
        await page.keyboard.press(dialogShortcut("4"));
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.waitForTimeout(150);
        const askViolations = await runAxe(page);
        if (askViolations.length > 0) failures.push(formatViolations(`${profile.id}/ask`, askViolations));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);

        // 6. Quick Check Quiz dialog open
        await page.evaluate(() => (document.querySelector("#reader-main") as HTMLElement | null)?.focus());
        await page.keyboard.press(dialogShortcut("6"));
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.waitForTimeout(200);
        const quizViolations = await runAxe(page);
        if (quizViolations.length > 0) failures.push(formatViolations(`${profile.id}/quiz`, quizViolations));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);

        // 7. Braille & Export (ParitySuiteModal) — Math, Braille Display, and Tactile SVG tabs
        const brailleBtn = page.getByRole("button", { name: /Braille & Export/i }).first();
        await brailleBtn.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.waitForTimeout(250);
        const parityMathViolations = await runAxe(page);
        if (parityMathViolations.length > 0) failures.push(formatViolations(`${profile.id}/braille-export-math`, parityMathViolations));

        const brailleTab = page.getByRole("tab", { name: /Braille/i }).first();
        if (await brailleTab.isVisible().catch(() => false)) {
          await brailleTab.click();
          await page.waitForTimeout(250);
          const parityBrailleViolations = await runAxe(page);
          if (parityBrailleViolations.length > 0) failures.push(formatViolations(`${profile.id}/braille-export-braille`, parityBrailleViolations));
        }

        const tactileTab = page.getByRole("tab", { name: /Tactile/i }).first();
        if (await tactileTab.isVisible().catch(() => false)) {
          await tactileTab.click();
          await page.waitForTimeout(250);
          const parityTactileViolations = await runAxe(page);
          if (parityTactileViolations.length > 0) failures.push(formatViolations(`${profile.id}/braille-export-tactile`, parityTactileViolations));
        }

        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
      }

      expect(failures, failures.join("\n\n")).toEqual([]);
    });
  }
});

test.describe("WCAG 1.4.10 Reflow (400% zoom — 320x640 CSS viewport)", () => {
  test.beforeEach(async ({ page }) => {
    await stubApiRoutes(page);
    await page.setViewportSize({ width: 320, height: 640 });
  });

  for (const profile of PROFILES.filter((p) => p.reflowCheck)) {
    test(`[${profile.id}] ${profile.label}: 320x640 zero overflow & reachable non-overlapping controls`, async ({
      page,
    }) => {
      await seedVisionProfile(page, profile);

      // Library Hub reflow check (single navigation so mocked demo doc isn't raced by a second reload)
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(350);
      await assertZeroOverflow(page, `${profile.id}/library-320`);

      // Skip link reachable on Library Hub
      const libSkip = page.locator("a.skip-link").first();
      await expect(libSkip).toBeAttached();
      await libSkip.focus();
      const libSkipBox = await libSkip.boundingBox();
      expect(libSkipBox, `${profile.id}/library-320: skip link visible`).not.toBeNull();
      expect(libSkipBox!.x + libSkipBox!.width).toBeLessThanOrEqual(322);

      // Reader reflow check (open Reader directly from current Library Hub)
      await page.getByRole("button", { name: /Continue Reading/i }).first().click();
      await page.waitForSelector("#reader-main");
      await page.waitForTimeout(450);
      await assertZeroOverflow(page, `${profile.id}/reader-320`);
      await assertPrimaryReaderControlsReachable(
        page,
        `${profile.id}/reader-320`,
        profile.settings.singleColumn,
      );

      if (profile.id === "antiglare" || profile.id === "maxprint") {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: `C:\\Users\\Anandu\\.gemini\\antigravity\\brain\\d8b11276-a6a7-43cd-b8d6-7054aad055f2\\reflow_${profile.id}_320.png`,
          fullPage: false,
        });
      }

      // Zero overflow inside open MathTreeExplorer and Braille & Export at 320x640
      if (profile.id === "standard" || profile.id === "maxprint") {
        const exploreBtn = page.getByRole("button", { name: /Explore Math/i }).first();
        await expect(exploreBtn, `${profile.id}/reader-320: Explore Math button`).toBeVisible();
        await exploreBtn.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.waitForTimeout(150);
        await assertZeroOverflow(page, `${profile.id}/math-tree-320`);
        await page.keyboard.press("Escape");

        await page.getByRole("button", { name: /Braille & Export/i }).first().click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.waitForTimeout(200);
        await assertZeroOverflow(page, `${profile.id}/braille-export-320`);
        await page.keyboard.press("Escape");
      }
    });
  }
});
