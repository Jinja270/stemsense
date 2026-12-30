import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { buildMathTree, type MathNode } from "../src/lib/mathTree";

const WCAG22_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

function collectNodes(node: MathNode, out: MathNode[] = []): MathNode[] {
  out.push(node);
  for (const child of node.children) {
    collectNodes(child, out);
  }
  return out;
}

test.describe("mathTree.ts deterministic LaTeX-to-Tree parser", () => {
  const OPENSTAX_EQUATIONS = [
    {
      name: "lens formula with fractions",
      latex: "\\frac{1}{f} = \\frac{1}{v} - \\frac{1}{u}",
      expectKinds: ["equation", "fraction"],
      expectSpoken: /over|fraction/i,
    },
    {
      name: "Kirchhoff current law with sums and subscripts",
      latex: "\\sum I_{in} = \\sum I_{out}",
      expectKinds: ["equation", "sum", "subscript"],
      expectSpoken: /sum/i,
    },
    {
      name: "Schrödinger equation with hbar and fractions",
      latex: "-\\frac{\\hbar^2}{2m} \\frac{d^2\\psi}{dx^2} + V\\psi = E\\psi",
      expectKinds: ["equation", "fraction", "power"],
      expectSpoken: /h bar/i,
    },
    {
      name: "definite integral with bounds and fraction",
      latex: "\\int_{0}^{L} \\sin\\left(\\frac{\\pi x}{L}\\right) dx = \\frac{2L}{\\pi}",
      expectKinds: ["equation", "integral", "fraction"],
      expectSpoken: /integral/i,
    },
  ];

  for (const sample of OPENSTAX_EQUATIONS) {
    test(`parses ${sample.name} into multi-level spoken + Nemeth tree`, () => {
      const tree = buildMathTree(sample.latex);
      expect(tree.root.id).toBeTruthy();
      expect(tree.root.children.length).toBeGreaterThanOrEqual(2);

      const allNodes = collectNodes(tree.root);
      const kinds = new Set(allNodes.map((n) => n.kind));
      for (const expectedKind of sample.expectKinds) {
        expect(kinds.has(expectedKind as MathNode["kind"]), `Expected kind "${expectedKind}" in ${sample.latex}`).toBe(true);
      }

      for (const node of allNodes) {
        expect(node.spoken.trim().length, `Empty spoken text for node ${node.id}`).toBeGreaterThan(0);
        expect(node.nemeth.trim().length, `Empty Nemeth text for node ${node.id}`).toBeGreaterThan(0);
        expect(tree.byId[node.id]).toBe(node);
      }

      expect(tree.root.spoken).toMatch(sample.expectSpoken);

      // Verify parent/child/sibling/breadcrumb invariants
      const firstChild = tree.getFirstChild(tree.root.id);
      expect(firstChild).not.toBeNull();
      expect(tree.getParent(firstChild!.id)?.id).toBe(tree.root.id);
      const crumb = tree.getBreadcrumb(firstChild!.id);
      expect(crumb.length).toBe(2);
      expect(crumb[0].id).toBe(tree.root.id);
      expect(crumb[1].id).toBe(firstChild!.id);
    });
  }

  test("handles empty and malformed LaTeX without throwing", () => {
    for (const empty of ["", "   "]) {
      expect(() => buildMathTree(empty)).not.toThrow();
      const tree = buildMathTree(empty);
      expect(tree.root.spoken.trim().length).toBeGreaterThan(0);
    }
    for (const bad of ["\\frac{1}{", "\\sqrt[", "x^{{2}"]) {
      expect(() => buildMathTree(bad)).not.toThrow();
      const tree = buildMathTree(bad);
      expect(tree.root.spoken.trim().length).toBeGreaterThan(0);
      expect(tree.root.nemeth.trim().length).toBeGreaterThan(0);
    }
  });
});

const TEST_DEMO_DOC = {
  session_id: "test-math-sonify",
  filename: "OpenStax Wave Optics · Math & Sonify Test",
  page_count: 1,
  processing_ms: 10,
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
          block_id: "b1_eq",
          page_number: 1,
          order_index: 0,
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
          block_id: "b2_diag",
          page_number: 1,
          order_index: 1,
          block_type: "diagram",
          source_crop: {
            region_id: "r2_diag",
            page_number: 1,
            block_type: "diagram",
            bbox: { x1: 100, y1: 300, x2: 700, y2: 700 },
            image_path: "",
            image_width: 600,
            image_height: 400,
            caption_text: "Fig 1.1 Wave Intensity Curve",
            image_base64: null,
            crop_url: "/demo/jesc111_p5_fig11_2.png",
            order_index: 1,
          },
          text_en: null,
          text_hi: null,
          diagram: {
            diagram_type: "plot",
            title: "Wave Intensity Curve",
            nodes: [
              { id: "n1", label: "Central Peak", role: "peak", description: "Maximum intensity" },
            ],
            edges: [],
            components: [],
            connections: [],
            axes: [{ name: "x", label: "Position", unit: "mm", range_min: -5, range_max: 5, ticks: [] }],
            curves: [{ label: "I(x)", description: "Single-slit diffraction", trend: "peaks at center", key_points: ["0,1", "2,0.2"] }],
            key_trends: ["Symmetric central maximum"],
            labels: ["Central Peak"],
            summary_en: "Intensity peaks at the center and decays outward.",
            summary_hi: "तीव्रता केंद्र में अधिकतम है।",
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

async function stubDemoWithEquationAndDiagram(page: Page) {
  await page.route("**/demo/**/*.json", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(TEST_DEMO_DOC),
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
    if (url.includes("/api/v1/tts/synthesize")) {
      // Abort cleanly so MathTreeExplorer exercises offline fallback without backend latency
      await route.fulfill({ status: 503, body: "" });
      return;
    }
    if (url.includes("/api/v1/sessions/demo/leph202")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(TEST_DEMO_DOC),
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

async function tabUntilFocused(
  page: Page,
  matcher: (el: HTMLElement) => boolean,
  maxTabs = 80,
): Promise<boolean> {
  for (let i = 0; i < maxTabs; i += 1) {
    const matched = await page.evaluate(
      (fnSrc) => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return false;
        const fn = new Function("el", `return (${fnSrc})(el);`);
        return Boolean(fn(el));
      },
      matcher.toString(),
    );
    if (matched) return true;
    await page.keyboard.press("Tab");
  }
  return false;
}

test.describe("Math Tree Explorer & Diagram Sonification Keyboard E2E", () => {
  test.beforeEach(async ({ page }) => {
    await stubDemoWithEquationAndDiagram(page);
  });

  test("keyboard-only Math Tree navigation (ArrowDown/Right/Up/Escape restore) + axe 0 violations + Sonify play/speed/stop", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(300);

    // 1. Open Reader via keyboard only
    const reachedContinue = await tabUntilFocused(
      page,
      (el) => el.tagName === "BUTTON" && /Continue Reading/i.test(el.textContent || ""),
    );
    expect(reachedContinue, "Should reach Continue Reading via Tab").toBe(true);
    await page.keyboard.press("Enter");
    await page.waitForSelector("#reader-main");
    await page.waitForTimeout(400);

    // 2. Tab to "Explore Math (E)" button and press Enter (zero mouse clicks)
    const reachedExplore = await tabUntilFocused(
      page,
      (el) => el.tagName === "BUTTON" && /Explore Math/i.test(el.getAttribute("aria-label") || el.textContent || ""),
      100,
    );
    expect(reachedExplore, "Should reach Explore Math (E) button via Tab").toBe(true);
    await page.keyboard.press("Enter");

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Verify WCAG 2.2 AA on open MathTreeExplorer
    const axeResults = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
    expect(
      axeResults.violations,
      axeResults.violations.map((v) => `${v.id}: ${v.help}`).join("\n"),
    ).toEqual([]);

    // Step deeper (ArrowDown), across sibling (ArrowRight), back up (ArrowUp), then Escape restores focus
    const initialBreadcrumb = await dialog.locator('nav[aria-label]').first().innerText();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(100);
    const afterDownBreadcrumb = await dialog.locator('nav[aria-label]').first().innerText();
    expect(afterDownBreadcrumb.length).toBeGreaterThan(initialBreadcrumb.length);

    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(100);
    const afterRightBreadcrumb = await dialog.locator('nav[aria-label]').first().innerText();
    expect(afterRightBreadcrumb).not.toBe(afterDownBreadcrumb);

    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(100);
    const afterUpBreadcrumb = await dialog.locator('nav[aria-label]').first().innerText();
    expect(afterUpBreadcrumb).toBe(initialBreadcrumb);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Verify focus restored to the Explore Math trigger button
    const restoredLabel = await page.evaluate(
      () => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "",
    );
    expect(restoredLabel).toMatch(/Explore Math/i);

    // 3. Keyboard-only navigate to Sonify button and speed toggle in DiagramInspectorPanel
    const reachedSonify = await tabUntilFocused(
      page,
      (el) => el.tagName === "BUTTON" && /Sonify diagram/i.test(el.getAttribute("aria-label") || ""),
      120,
    );
    expect(reachedSonify, "Should reach Sonify button via Tab").toBe(true);

    const sonifyBtn = page.getByRole("button", { name: /Sonify diagram|Stop diagram sonification/i });
    await expect(sonifyBtn).toHaveAttribute("aria-pressed", "false");

    // Trigger Sonify via Enter
    await page.keyboard.press("Enter");
    await expect(sonifyBtn).toHaveAttribute("aria-pressed", "true");

    // Press Escape to stop playback immediately
    await page.keyboard.press("Escape");
    await expect(sonifyBtn).toHaveAttribute("aria-pressed", "false");

    // Tab to speed toggle and switch Normal -> Slow via Enter
    await page.keyboard.press("Tab");
    const speedBtn = page.getByRole("button", { name: /Sonify sweep speed|sonify sweep to/i });
    await expect(speedBtn).toBeFocused();
    await expect(speedBtn).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Enter");
    await expect(speedBtn).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Space");
    await expect(speedBtn).toHaveAttribute("aria-pressed", "false");

    // Ignore expected aborted TTS request log if any
    const unexpectedConsoleErrors = consoleErrors.filter(
      (msg) => !msg.includes("/api/v1/tts/synthesize") && !msg.includes("503"),
    );
    expect(pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors).toEqual([]);
  });
});
