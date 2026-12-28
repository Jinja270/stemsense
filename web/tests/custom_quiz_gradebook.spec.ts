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

test.describe("STEMSense Phase 2 Custom Quiz, Gradebook & Timed Runner (E2E + WCAG 2.2 AA)", () => {
  test("Teacher builds timed 2-question quiz, student completes it, teacher grades & exports CSV, zero WCAG violations", async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const teacherContext = await browser.newContext();
    const studentContext = await browser.newContext();
    const testClassName = `PW Phase2 Physics ${Date.now()}`;
    const testQuizTitle = `Optics Timed ${Date.now()}`;
    let classCode = "";

    try {
      const teacher = await teacherContext.newPage();
      const student = await studentContext.newPage();
      await teacher.setViewportSize({ width: 1280, height: 800 });
      await student.setViewportSize({ width: 1280, height: 800 });

      // 1. Teacher creates a class
      await teacher.goto("/?edition=teacher", { waitUntil: "domcontentloaded" });
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible();
      await teacher.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
      await teacher.locator("#new-class-name").fill(testClassName);
      await teacher.locator("#new-class-subject").fill("Physics");
      await teacher.locator("#new-class-teacher").fill("Ms. Phase2");
      await teacher.getByRole("button", { name: /Save Class/i }).click();

      const card = teacher.locator("article", { hasText: testClassName });
      await expect(card).toBeVisible();
      const cardText = (await card.textContent()) || "";
      const codeMatch = cardText.match(/Class Code([A-Z0-9]{6})/i);
      expect(codeMatch, `Missing 6-char code in: ${cardText}`).not.toBeNull();
      classCode = codeMatch![1];

      // 2. Teacher opens Assignments & Quizzes -> builds a 2-question timed quiz (1 min = 60s)
      await teacher.getByRole("button", { name: /Assignments & Quizzes/i }).click();
      await expect(teacher.getByRole("heading", { name: /^Assignments & Quizzes$/i })).toBeVisible();
      await teacher.locator("#quiz-class-select").selectOption({ label: `${testClassName} (${classCode})` });

      await teacher.locator("#custom-quiz-title").fill(testQuizTitle);
      await teacher.getByLabel(/Time Limit/i).check();
      await teacher.getByLabel(/Time limit in minutes/i).fill("1");

      // Question 1
      await teacher.getByLabel("Question 1 prompt").fill("SI unit of wavelength?");
      await teacher.locator('input[placeholder="Option A"]').nth(0).fill("Meter");
      await teacher.locator('input[placeholder="Option B"]').nth(0).fill("Hertz");

      // Question 2
      await teacher.getByRole("button", { name: /^Add Question$/i }).click();
      await teacher.getByLabel("Question 2 prompt").fill("SI unit of frequency?");
      await teacher.locator('input[placeholder="Option A"]').nth(1).fill("Joule");
      await teacher.locator('input[placeholder="Option B"]').nth(1).fill("Hertz");
      await teacher.getByLabel("Mark Option B as correct answer").nth(1).check();

      // Axe check on Quiz Builder (Standard paper) + screenshot
      const builderPaperViolations = await runAxe(teacher);
      expect(
        builderPaperViolations,
        `Quiz Builder (paper):\n${summarizeViolations(builderPaperViolations).join("\n")}`,
      ).toEqual([]);
      await teacher.screenshot({
        path: path.join(ARTIFACT_DIR, "quiz_builder.png"),
        fullPage: true,
      });

      // Dark Anti-Glare axe check on Quiz Builder
      await teacher.locator("#teacher-vision-profile").selectOption("antiglare");
      await teacher.waitForTimeout(150);
      const builderDarkViolations = await runAxe(teacher);
      expect(
        builderDarkViolations,
        `Quiz Builder (dark):\n${summarizeViolations(builderDarkViolations).join("\n")}`,
      ).toEqual([]);
      await teacher.locator("#teacher-vision-profile").selectOption("standard");

      // Save Quiz & Assign to Class
      await teacher.getByRole("button", { name: /^Save Quiz$/i }).click();
      const quizCard = teacher.locator("article", { hasText: testQuizTitle });
      await expect(quizCard).toBeVisible();
      await quizCard.getByRole("button", { name: /^Assign$/i }).click();

      // 3. Student joins the class and takes the timed quiz
      await student.goto("/?edition=student", { waitUntil: "domcontentloaded" });
      await student.locator("#student-class-code").fill(classCode);
      await student.locator("#student-display-name").fill("Asha Test");
      await Promise.all([
        student.waitForResponse(
          (res) => res.url().includes("/classes/by-code/") && res.url().includes("/join") && res.status() === 200,
        ),
        student.getByRole("button", { name: /^Join Class$/i }).click(),
      ]);

      // Reload student home to ensure StudentAssignmentsPanel loads enrolled work
      await student.goto("/?edition=student", { waitUntil: "domcontentloaded" });
      const workItem = student.locator("li", { hasText: testQuizTitle }).first();
      await expect(workItem).toBeVisible();
      await workItem.getByRole("button", { name: /Start Quiz/i }).click();

      // Timed QuizDialog opens with MM:SS countdown
      const dialog = student.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(/0[01]:\d{2}/);

      // Axe check on Timed QuizDialog (paper) + screenshot
      const quizPaperViolations = await runAxe(student);
      expect(
        quizPaperViolations,
        `Timed QuizDialog (paper):\n${summarizeViolations(quizPaperViolations).join("\n")}`,
      ).toEqual([]);
      await student.screenshot({
        path: path.join(ARTIFACT_DIR, "timed_quiz_dialog.png"),
        fullPage: true,
      });

      // Check 320x568 reflow on Timed QuizDialog
      await student.setViewportSize({ width: 320, height: 568 });
      await student.waitForTimeout(150);
      const quizOverflow = await student.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(quizOverflow.scrollWidth).toBeLessThanOrEqual(quizOverflow.clientWidth + 1);
      await student.setViewportSize({ width: 1280, height: 800 });

      // Answer Question 1 correctly ("Meter") -> Next Question -> Answer Question 2 correctly ("Hertz") -> See Score -> Close
      await dialog.getByRole("button", { name: /Meter/i }).click();
      await dialog.getByRole("button", { name: /Next Question/i }).click();
      await dialog.getByRole("button", { name: /Hertz/i }).click();
      await dialog.getByRole("button", { name: /See Score/i }).click();
      await expect(dialog.getByText(/Score saved to teacher gradebook/i)).toBeVisible({ timeout: 10_000 });
      await dialog.getByRole("button", { name: /Close/i }).first().click();

      // 4. Teacher opens Gradebook & Attendance, reviews score, overrides feedback, checks CSV
      await teacher.getByRole("button", { name: /Gradebook & Attendance/i }).click();
      await expect(teacher.getByRole("heading", { name: /^Gradebook & Attendance$/i })).toBeVisible();
      await teacher.locator("#gb-class-select").selectOption({ label: `${testClassName} (${classCode})` });

      const studentRow = teacher.locator("tr", { hasText: "Asha Test" });
      await expect(studentRow).toBeVisible();
      const scoreBtn = studentRow.getByRole("button").first();
      await expect(scoreBtn).toBeVisible();
      await scoreBtn.click();

      await teacher.locator("#override-feedback").fill("Excellent optics work!");
      await teacher.getByRole("button", { name: /^Save Grade$/i }).click();
      await expect(teacher.locator("#reader-main").getByText(/Grade override saved/i)).toBeVisible();

      // Axe check on Gradebook (paper) + screenshot
      const gbPaperViolations = await runAxe(teacher);
      expect(
        gbPaperViolations,
        `Gradebook Panel (paper):\n${summarizeViolations(gbPaperViolations).join("\n")}`,
      ).toEqual([]);
      await teacher.screenshot({
        path: path.join(ARTIFACT_DIR, "gradebook_panel.png"),
        fullPage: true,
      });

      // Verify CSV download link returns valid CSV with student name
      const csvHref = await teacher.getByRole("link", { name: /Export Gradebook/i }).getAttribute("href");
      expect(csvHref).toBeTruthy();
      const csvRes = await teacher.request.get(csvHref!);
      expect(csvRes.status()).toBe(200);
      const csvText = await csvRes.text();
      expect(csvText).toContain("Asha Test");

      // 5. Clean up test class
      await teacher.getByRole("button", { name: /My Classes/i }).click();
      const cleanupCard = teacher.locator("article", { hasText: testClassName });
      await cleanupCard.getByRole("button", { name: new RegExp(`Delete ${testClassName}`) }).click();
      await expect(cleanupCard).toBeHidden();
    } finally {
      await teacherContext.close().catch(() => {});
      await studentContext.close().catch(() => {});
    }
  });
});
