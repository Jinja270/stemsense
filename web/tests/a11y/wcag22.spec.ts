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

async function runAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  return results.violations;
}

function summarizeViolations(violations: Awaited<ReturnType<typeof runAxe>>) {
  return violations.map(
    (v) => `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`,
  );
}

async function stubApiRoutes(page: Page) {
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
    if (url.includes("/api/v1/sessions/demo/leph202")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          doc_id: "leph202",
          title: "NCERT Class 12 Physics · Ch 10 Wave Optics",
          page_count: 1,
          pages: [
            {
              page_index: 0,
              blocks: [
                {
                  id: "b1",
                  type: "heading",
                  text: "10.1 Introduction",
                  alt_text: "Section 10.1 Introduction",
                },
                {
                  id: "b2",
                  type: "paragraph",
                  text: "Wave optics explains interference and diffraction of light waves.",
                  alt_text: "Wave optics explains interference and diffraction of light waves.",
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

async function openReaderFromLibrary(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const resumeBtn = page.getByRole("button", { name: /Continue Reading/i }).first();
  await resumeBtn.click();
  await page.waitForSelector("#reader-main");
  await page.waitForTimeout(300);
}

test.describe("STEMSense WCAG 2.2 AA Accessibility", () => {
  test.beforeEach(async ({ page }) => {
    await stubApiRoutes(page);
  });

  test("Library Hub has zero axe-core WCAG 2.2 AA violations", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(300);
    const violations = await runAxe(page);
    expect(violations, summarizeViolations(violations).join("\n")).toEqual([]);
  });

  test("Reader workspace (default + 4 vision profiles) has zero WCAG 2.2 AA violations", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(300);

    // Check default reader
    await page.getByRole("button", { name: /Continue Reading/i }).first().click();
    await page.waitForSelector("#reader-main");
    await page.waitForTimeout(300);
    const defaultViolations = await runAxe(page);
    expect(defaultViolations, `default:\n${summarizeViolations(defaultViolations).join("\n")}`).toEqual([]);

    // Check 4 vision profiles from Library quick-strip + Dyslexia & ADHD Focus
    const profiles = [
      /Dark Anti-Glare/i,
      /Focus Column/i,
      /Steady Reader/i,
      /Low-Acuity Max Print/i,
      /Dyslexia & ADHD Focus/i,
    ];
    for (const profileRe of profiles) {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(200);
      const btn = page.getByRole("button", { name: profileRe }).first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click();
      }
      await page.getByRole("button", { name: /Continue Reading/i }).first().click();
      await page.waitForSelector("#reader-main");
      await page.waitForTimeout(250);
      const violations = await runAxe(page);
      expect(
        violations,
        `profile ${profileRe}:\n${summarizeViolations(violations).join("\n")}`,
      ).toEqual([]);
    }
  });

  test("Split Number-Key Guide, Ask This Page, and Quick Check Quiz modals have zero violations", async ({
    page,
  }) => {
    await openReaderFromLibrary(page);

    // 1. Number-Key Guide (Shortcuts + Settings & Profiles)
    await page.keyboard.press("0");
    await page.waitForSelector('dialog[open], [role="dialog"]');
    const guideShortcutViolations = await runAxe(page);
    expect(
      guideShortcutViolations,
      `guide shortcuts:\n${summarizeViolations(guideShortcutViolations).join("\n")}`,
    ).toEqual([]);

    const settingsTab = page.getByRole("tab", { name: /Settings & Profiles/i });
    if (await settingsTab.isVisible().catch(() => false)) {
      await settingsTab.click();
      const guideSettingsViolations = await runAxe(page);
      expect(
        guideSettingsViolations,
        `guide settings:\n${summarizeViolations(guideSettingsViolations).join("\n")}`,
      ).toEqual([]);
    }
    await page.keyboard.press("Escape");

    // 2. Ask This Page (4)
    await page.keyboard.press("4");
    await page.waitForSelector('[role="dialog"]');
    const askViolations = await runAxe(page);
    expect(askViolations, `ask dialog:\n${summarizeViolations(askViolations).join("\n")}`).toEqual([]);
    await page.keyboard.press("Escape");

    // 3. Quick Check Quiz (6)
    await page.keyboard.press("6");
    await page.waitForSelector('[role="dialog"]');
    const quizViolations = await runAxe(page);
    expect(quizViolations, `quiz dialog:\n${summarizeViolations(quizViolations).join("\n")}`).toEqual([]);
    await page.keyboard.press("Escape");
  });

  test("400% zoom reflow at 320x568 has no horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openReaderFromLibrary(page);
    const dims = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(dims.scrollWidth).toBeLessThanOrEqual(dims.clientWidth);
  });

  test("Tabbing across Reader does NOT get trapped on individual words", async ({ page }) => {
    await openReaderFromLibrary(page);
    // Focus first reader block inside #reader-main
    const firstBlock = page.locator("#reader-main section, #reader-main figure, #reader-main header").first();
    await firstBlock.focus();
    const visitedWordTokens: string[] = [];
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press("Tab");
      const isWord = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return Boolean(el && el.classList.contains("word-token"));
      });
      if (isWord) visitedWordTokens.push(`step-${i}`);
    }
    expect(visitedWordTokens).toEqual([]);
  });
});
