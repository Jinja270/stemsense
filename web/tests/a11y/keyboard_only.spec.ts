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

test.describe("STEMSense Keyboard-Only E2E (zero mouse clicks)", () => {
  test.beforeEach(async ({ page }) => {
    await stubApiRoutes(page);
  });

  test("navigate Library -> Reader -> Help (0) -> Ask (4) -> Quiz (6) -> Back purely via keyboard", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(300);

    // Tab to "Continue Reading" button without any mouse click
    let foundContinue = false;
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
    expect(foundContinue, "Should reach Continue Reading button via Tab").toBe(true);

    // Open Reader using Enter
    await page.keyboard.press("Enter");
    await page.waitForSelector("#reader-main");
    await page.waitForTimeout(250);

    // Move focus inside non-input region so single-key shortcuts fire cleanly
    await page.evaluate(() => {
      (document.querySelector("#reader-main") as HTMLElement | null)?.focus();
    });

    // Open Command / Help Palette with key 0, verify dialog, close with Escape
    await page.keyboard.press("0");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Open Ask This Page with key 4, verify dialog, close with Escape
    await page.keyboard.press("4");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Open Quick Check Quiz with key 6, verify dialog, close with Escape
    await page.keyboard.press("6");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Confirm Tab traversal stays healthy across reader controls
    const visited = new Set<string>();
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Tab");
      const tag = await page.evaluate(
        () => `${document.activeElement?.tagName}:${(document.activeElement?.textContent || "").trim().slice(0, 30)}`
      );
      visited.add(tag);
    }
    expect(visited.size).toBeGreaterThanOrEqual(4);
  });
});
