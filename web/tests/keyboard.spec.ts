import { expect, test, type Page } from "@playwright/test";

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

test.describe("STEMSense Full Keyboard-Only E2E (zero mouse clicks)", () => {
  test.beforeEach(async ({ page }) => {
    await stubApiRoutes(page);
  });

  test("Library Hub skip link, search (/), Reader F6 landmarks, range scrubber, modals, and 40x Tab traversal", async ({
    page,
  }) => {
    // 1. Library Hub: verify skip link exists as first DOM link & initial focus is on a real control
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(300);
    const skipLinkCheck = await page.evaluate(() => {
      const firstFocusable = document.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled])'
      );
      return {
        tag: firstFocusable?.tagName,
        cls: firstFocusable?.className || "",
      };
    });
    expect(skipLinkCheck.tag).toBe("A");
    expect(skipLinkCheck.cls).toContain("skip-link");

    // Search via / shortcut, type query, Escape restores focus cleanly
    await page.keyboard.press("/");
    const searchActive = await page.evaluate(() => document.activeElement?.tagName);
    expect(searchActive).toBe("INPUT");
    await page.keyboard.type("wave");
    await page.keyboard.press("Escape");
    const afterEscTag = await page.evaluate(() => document.activeElement?.tagName);
    expect(afterEscTag).toBe("BUTTON");

    // Tab / Shift+Tab to Continue Reading button and open Reader via Enter
    let foundContinue = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return Boolean(el && el.tagName === "BUTTON" && /Continue Reading/i.test(el.textContent || ""));
    });
    if (!foundContinue) {
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.press("Tab");
        const text = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return el ? `${el.tagName}:${(el.textContent || "").trim()}` : "";
        });
        if (/^BUTTON:.*Continue Reading/i.test(text)) {
          foundContinue = true;
          break;
        }
      }
    }
    expect(foundContinue, "Should reach Continue Reading button via keyboard").toBe(true);
    await page.keyboard.press("Enter");
    await page.waitForSelector("#reader-main");
    await page.waitForTimeout(300);

    // 2. Reader: F6 cycles landmarks (Header -> Reading Pane -> Diagram/Tour -> Audio Bar)
    await page.evaluate(() => {
      (document.querySelector("#reader-main") as HTMLElement | null)?.focus();
    });
    const regionsSeen = new Set<string>();
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("F6");
      const region = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return "none";
        if (el.closest("footer")) return "footer";
        if (el.closest("aside")) return "aside";
        if (el.closest("header")) return "header";
        if (el.closest("#reader-main")) return "main";
        return el.tagName;
      });
      regionsSeen.add(region);
    }
    expect(regionsSeen.size).toBeGreaterThanOrEqual(3);

    // Range scrubber keeps focus while adjusting with ArrowRight/ArrowLeft
    const rangeFocused = await page.evaluate(() => {
      const slider = document.querySelector('input[type="range"]') as HTMLInputElement | null;
      if (!slider || slider.disabled) return false;
      slider.focus();
      return document.activeElement === slider;
    });
    if (rangeFocused) {
      await page.keyboard.press("ArrowRight");
      const stillFocused = await page.evaluate(
        () => document.activeElement?.getAttribute("type") === "range"
      );
      expect(stillFocused, "Range scrubber must keep focus during arrow scrubbing").toBe(true);
      await page.keyboard.press("ArrowLeft");
    }

    // 3. Modals: Menu (0), Ask (4) typing safety, Quiz (6)
    await page.evaluate(() => {
      (document.querySelector("#reader-main") as HTMLElement | null)?.focus();
    });

    // Menu (0)
    await page.keyboard.press("0");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Ask (4): typing digits/spaces inside Ask input must NOT hijack or close dialog
    await page.keyboard.press("4");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.type("123456 ");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Quiz (6)
    await page.keyboard.press("6");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 4. Zero keyboard traps: 40x Tab traversal across Reader
    const visited = new Set<string>();
    let consecutiveSame = 0;
    let prev = "";
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      const cur = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return "null";
        return `${el.tagName}:${el.getAttribute("aria-label") || (el.textContent || "").trim().slice(0, 28)}`;
      });
      if (cur === prev) consecutiveSame += 1;
      else consecutiveSame = 0;
      expect(consecutiveSame, `Focus stuck on ${cur}`).toBeLessThan(4);
      prev = cur;
      visited.add(cur);
    }
    expect(visited.size).toBeGreaterThanOrEqual(8);
  });
});
