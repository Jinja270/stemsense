import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

const WCAG22_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

const ARTIFACT_DIR =
  "C:\\Users\\Anandu\\.gemini\\antigravity\\brain\\7288dd38-d47c-42a2-9725-dd5b2d55f4bc";

async function runAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  return results.violations;
}

function summarizeViolations(violations: Awaited<ReturnType<typeof runAxe>>) {
  return violations.map(
    (v) => `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`,
  );
}

test.describe("STEMSense Editions Home (Student 2-Door & Teacher Console + WCAG 2.2 AA)", () => {
  test("Student Home renders Join a Class & Self Study, passes WCAG 2.2 AA in paper/dark/320px, and opens Library Hub", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=student", { waitUntil: "domcontentloaded" });

    // Both doors visible
    await expect(page.getByRole("heading", { name: /^Join a Class$/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Self Study$/i })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");

    // Axe check in Standard (paper) theme + screenshot
    const paperViolations = await runAxe(page);
    expect(
      paperViolations,
      `Student Home (paper):\n${summarizeViolations(paperViolations).join("\n")}`,
    ).toEqual([]);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "student_home_paper.png"),
      fullPage: true,
    });

    // Switch to Dark Anti-Glare via UI dropdown, verify axe + screenshot
    await page.locator("#student-vision-profile").selectOption("antiglare");
    await expect(page.locator("html")).toHaveAttribute("data-profile", "antiglare");
    await page.waitForTimeout(150);

    const darkViolations = await runAxe(page);
    expect(
      darkViolations,
      `Student Home (dark anti-glare):\n${summarizeViolations(darkViolations).join("\n")}`,
    ).toEqual([]);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "student_home_dark.png"),
      fullPage: true,
    });

    // Switch back to Standard for 320x568 reflow (400% zoom) check
    await page.locator("#student-vision-profile").selectOption("standard");
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForTimeout(150);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `Horizontal overflow at 320px: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`,
    ).toBeLessThanOrEqual(overflow.clientWidth + 1);

    const reflowViolations = await runAxe(page);
    expect(
      reflowViolations,
      `Student Home (320px reflow):\n${summarizeViolations(reflowViolations).join("\n")}`,
    ).toEqual([]);

    // Restore desktop viewport and navigate into Self Study Library Hub
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("button", { name: /Open Self Study Library/i }).click();
    await expect(page.getByRole("button", { name: /Continue Reading/i }).first()).toBeVisible();
  });

  test("Teacher Console creates a class, persists across reload, passes WCAG 2.2 AA, and cleans up", async ({
    page,
  }) => {
    const testClassName = `PW Test Physics ${Date.now()}`;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?edition=teacher", { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: /^My Classes$/i })).toBeVisible();

    // Open Create Class form
    await page.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
    await page.locator("#new-class-name").fill(testClassName);
    await page.locator("#new-class-subject").fill("Physics");
    await page.locator("#new-class-teacher").fill("Ms. Playwright");
    await page.getByRole("button", { name: /Save Class/i }).click();

    // Class card appears with 6-character code
    const card = page.locator("article", { hasText: testClassName });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/[A-Z0-9]{6}/);

    // Reload to prove SQLite persistence
    await page.reload({ waitUntil: "domcontentloaded" });
    const persistedCard = page.locator("article", { hasText: testClassName });
    await expect(persistedCard).toBeVisible();

    // Extract 6-char class code from card text
    const codeText = (await persistedCard.textContent()) || "";
    const codeMatch = codeText.match(/Class Code([A-Z0-9]{6})/i);
    expect(codeMatch, `Expected 6-char Class Code in card text: ${codeText}`).not.toBeNull();

    // Axe check on Teacher Console with active class card + screenshot
    const teacherViolations = await runAxe(page);
    expect(
      teacherViolations,
      `Teacher Console:\n${summarizeViolations(teacherViolations).join("\n")}`,
    ).toEqual([]);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "teacher_dashboard.png"),
      fullPage: true,
    });

    // Clean up test class
    await persistedCard.getByRole("button", { name: new RegExp(`Delete ${testClassName}`) }).click();
    await expect(persistedCard).toBeHidden();
  });
});
