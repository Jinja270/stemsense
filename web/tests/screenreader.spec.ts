import { expect, test, type Page } from "@playwright/test";

const TEST_EQ_DOC = {
  session_id: "test-sr-contract",
  filename: "Screen Reader Contract Test Doc",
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
          block_id: "sr_b1",
          page_number: 1,
          order_index: 0,
          block_type: "text",
          source_crop: null,
          text_en: "1.1 Wave Interference",
          text_hi: "1.1 तरंग व्यतिकरण",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
        {
          block_id: "sr_b2",
          page_number: 1,
          order_index: 1,
          block_type: "equation",
          source_crop: null,
          text_en: null,
          text_hi: null,
          diagram: null,
          table: null,
          equation: {
            latex: "\\frac{1}{f} = \\frac{1}{v} - \\frac{1}{u}",
            domain: "physics_units",
            spoken_en: "one over f equals one over v minus one over u",
            spoken_hi: "एक बटे f बराबर एक बटे v घटा एक बटे u",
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
          block_id: "sr_b3",
          page_number: 1,
          order_index: 2,
          block_type: "text",
          source_crop: null,
          text_en: "Superposition yields constructive and destructive fringes.",
          text_hi: "अध्यारोपण से संपोषी और विनाशी फ्रिंज बनती हैं।",
          diagram: null,
          table: null,
          equation: null,
          verification: null,
        },
      ],
    },
  ],
};

async function stubRoutes(page: Page) {
  await page.route("**/demo/**/*.json", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(TEST_EQ_DOC),
    });
  });
  await page.route("**/api/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/api/v1/samples")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ samples: [] }) });
      return;
    }
    if (url.includes("/api/v1/tts/voices")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ voices: [] }) });
      return;
    }
    if (url.includes("/api/v1/library/catalog")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [], total: 0 }) });
      return;
    }
    if (url.includes("/api/v1/sessions/demo/leph202")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(TEST_EQ_DOC) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
  });
}

async function checkHeadingAndLandmarkContract(page: Page, viewLabel: string) {
  const report = await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6"))
      .filter((el) => {
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      })
      .map((el) => ({ level: Number(el.tagName[1]), text: (el.textContent || "").trim().slice(0, 60) }));

    const h1Count = headings.filter((h) => h.level === 1).length;
    const skipped: string[] = [];
    for (let i = 1; i < headings.length; i += 1) {
      if (headings[i].level > headings[i - 1].level + 1) {
        skipped.push(`h${headings[i - 1].level} ("${headings[i - 1].text}") -> h${headings[i].level} ("${headings[i].text}")`);
      }
    }

    const duplicateLandmarks: string[] = [];
    for (const selector of ["nav", "main", "aside", 'section[role="region"]']) {
      const els = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((el) => {
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      if (els.length > 1) {
        const names = els.map((el) => (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || "").trim());
        const seen = new Set<string>();
        for (const n of names) {
          if (!n) duplicateLandmarks.push(`${selector} missing accessible name`);
          else if (seen.has(n)) duplicateLandmarks.push(`${selector} duplicate accessible name "${n}"`);
          seen.add(n);
        }
      }
    }

    return { h1Count, skipped, duplicateLandmarks };
  });

  expect(report.h1Count, `${viewLabel}: expected exactly 1 visible <h1>`).toBe(1);
  expect(report.skipped, `${viewLabel}: skipped heading levels`).toEqual([]);
  expect(report.duplicateLandmarks, `${viewLabel}: duplicate/unnamed landmarks`).toEqual([]);
}

test.describe("NVDA & JAWS Screen-Reader Contract Suite", () => {
  test.beforeEach(async ({ page }) => {
    await stubRoutes(page);
  });

  test("persistent live regions, heading/landmark hierarchy, modal inert containment, SR-First Alt+Shift shortcuts, MathML, and scrubber aria-valuetext", async ({
    page,
  }) => {
    // 1. Library Hub initial load
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(300);

    // Persistent polite + assertive live regions exist immediately
    const politeRegion = page.locator('output[aria-live="polite"][aria-atomic="true"]').first();
    const assertiveRegion = page.locator('[role="alert"][aria-live="assertive"][aria-atomic="true"]').first();
    await expect(politeRegion).toBeAttached();
    await expect(assertiveRegion).toBeAttached();

    await checkHeadingAndLandmarkContract(page, "Library Hub");

    // 2. Open Reader
    const resumeBtn = page.getByRole("button", { name: /Continue Reading/i }).first();
    await resumeBtn.click();
    await page.waitForSelector("#reader-main");
    await page.waitForTimeout(350);

    await expect(politeRegion).toBeAttached();
    await expect(assertiveRegion).toBeAttached();
    await checkHeadingAndLandmarkContract(page, "Reader");

    // 3. Equation exposes unhidden native <math> MathML
    const mathInfo = await page.evaluate(() => {
      const mathEl = document.querySelector(".katex-mathml math, math");
      if (!mathEl) return { found: false, hidden: true };
      const hiddenAncestor = mathEl.closest('[aria-hidden="true"]');
      return { found: true, hidden: Boolean(hiddenAncestor) };
    });
    expect(mathInfo.found, "Rendered equation must expose native <math> MathML").toBe(true);
    expect(mathInfo.hidden, "<math> MathML must NOT sit inside aria-hidden='true'").toBe(false);

    // 4. Audio scrubber exposes human-readable aria-valuetext ("Section X of Y")
    const scrubber = page.locator('input[type="range"][aria-valuetext]').first();
    await expect(scrubber).toBeAttached();
    const valueText = await scrubber.getAttribute("aria-valuetext");
    expect(valueText || "").toMatch(/Section \d+ of \d+/i);

    // 5. Opening Ask (4), Quiz (6), and Menu (0) applies inert + aria-hidden on background shell and restores on Escape
    for (const key of ["4", "6", "0"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(150);
      const dialog = page.getByRole("dialog").first();
      await expect(dialog, `Dialog for key "${key}" should open`).toBeVisible();

      const bgState = await page.evaluate(() => {
        const header = document.querySelector("header");
        const main = document.querySelector("main");
        return {
          headerInert: header?.hasAttribute("inert") ?? false,
          headerHidden: header?.getAttribute("aria-hidden") === "true",
          mainInert: main?.hasAttribute("inert") ?? false,
          mainHidden: main?.getAttribute("aria-hidden") === "true",
        };
      });
      expect(bgState.headerInert && bgState.headerHidden, `Key "${key}": header must be inert+aria-hidden`).toBe(true);
      expect(bgState.mainInert && bgState.mainHidden, `Key "${key}": main must be inert+aria-hidden`).toBe(true);

      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      await expect(dialog, `Dialog for key "${key}" should close on Escape`).toBeHidden();

      const restoredState = await page.evaluate(() => {
        const header = document.querySelector("header");
        const main = document.querySelector("main");
        return {
          headerInert: header?.hasAttribute("inert") ?? false,
          headerHidden: header?.getAttribute("aria-hidden") === "true",
          mainInert: main?.hasAttribute("inert") ?? false,
          mainHidden: main?.getAttribute("aria-hidden") === "true",
        };
      });
      expect(restoredState.headerInert || restoredState.headerHidden, `Key "${key}": header must restore after Escape`).toBe(false);
      expect(restoredState.mainInert || restoredState.mainHidden, `Key "${key}": main must restore after Escape`).toBe(false);
    }

    // 6. Screen-Reader First toggle blocks bare single-key shortcuts while Alt+Shift equivalents still work
    const srToggle = page.getByRole("button", { name: /Screen-Reader First/i }).first();
    // SR First: OFF uses sr-only focus:not-sr-only on Student UI; focus reveals it cleanly
    await srToggle.focus();
    await expect(srToggle).toBeVisible();
    if ((await srToggle.getAttribute("aria-pressed")) !== "true") {
      await page.keyboard.press("Enter");
    }
    await expect(srToggle).toHaveAttribute("aria-pressed", "true");

    // Blur focus onto body so no inner button consumes keypresses
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    for (const bareKey of ["4", "6", "0"]) {
      await page.keyboard.press(bareKey);
      await page.waitForTimeout(100);
      await expect(page.getByRole("dialog"), `Bare key "${bareKey}" must NOT open dialog in SR-First mode`).toHaveCount(0);
    }

    // Alt+Shift+4, Alt+Shift+6, Alt+Shift+0 MUST still open dialogs in SR-First mode
    for (const shortcut of ["Alt+Shift+4", "Alt+Shift+6", "Alt+Shift+0"]) {
      await page.keyboard.press(shortcut);
      await page.waitForTimeout(150);
      await expect(page.getByRole("dialog").first(), `${shortcut} must open dialog in SR-First mode`).toBeVisible();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });
});
