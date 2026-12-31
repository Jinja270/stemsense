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

test.describe("STEMSense Phase 4 Bidirectional Async Doubts", () => {
  test("async doubt -> teacher reply -> student Read Aloud, 0 WCAG 2.2 AA violations", async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const teacherContext = await browser.newContext();
    const studentContext = await browser.newContext();
    const testClassName = `PW Phase4 Doubts ${Date.now()}`;
    const testDoubtText = `Why do secondary wavelets interfere ${Date.now()}?`;
    const testReplyText = "Because coherent sources keep a constant phase difference.";
    let classId = "";

    try {
      const teacher = await teacherContext.newPage();
      const student = await studentContext.newPage();

      // Stub speechSynthesis so Read Aloud invocations are observable deterministically
      await student.addInitScript(() => {
        (window as unknown as { __spoken: string[] }).__spoken = [];
        Object.defineProperty(window, "speechSynthesis", {
          configurable: true,
          value: {
            cancel() {},
            speak(u: { text?: string }) {
              (window as unknown as { __spoken: string[] }).__spoken.push(u?.text || "");
            },
          },
        });
      });
      await student.route("**/api/v1/tts", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ audio_url: null, word_timings: [], provider: "browser" }),
        });
      });

      await teacher.setViewportSize({ width: 1280, height: 800 });
      await student.setViewportSize({ width: 1280, height: 800 });

      // 1. Teacher creates a class
      await teacher.goto("/?edition=teacher", { waitUntil: "domcontentloaded" });
      await teacher.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
      await teacher.locator("#new-class-name").fill(testClassName);
      await teacher.locator("#new-class-subject").fill("Physics");
      await teacher.locator("#new-class-teacher").fill("Ms. Notes");
      const [clsRes] = await Promise.all([
        teacher.waitForResponse((r) => r.url().endsWith("/api/v1/classes") && r.request().method() === "POST"),
        teacher.getByRole("button", { name: /Save Class/i }).click(),
      ]);
      const clsData = (await clsRes.json()) as { id: string; code: string };
      classId = clsData.id;
      const studentUuid = `stu-notes-${Date.now()}`;
      await student.addInitScript((sid) => {
        window.localStorage.setItem("stemsense.client_uuid.v1", sid);
      }, studentUuid);
      const joinRes = await student.request.post(
        `http://127.0.0.1:8000/api/v1/classes/by-code/${clsData.code}/join`,
        {
          data: { student_id: studentUuid, student_name: "Notes Student" },
        },
      );
      expect(joinRes.status()).toBe(200);

      // 2. Student opens Student Home -> My Doubts -> Ask Teacher (AsyncDoubtDialog) -> submits doubt
      await student.goto("/?edition=student", { waitUntil: "domcontentloaded" });
      await student.getByRole("button", { name: /My Doubts/i }).click();
      await student.getByRole("button", { name: /Ask Teacher/i }).click();
      const doubtDialog = student.getByRole("dialog", { name: /Send Doubt to Teacher/i });
      await expect(doubtDialog).toBeVisible();

      // Axe check on AsyncDoubtDialog
      const dialogViolations = await runAxe(student);
      expect(dialogViolations, `AsyncDoubtDialog:\n${summarizeViolations(dialogViolations).join("\n")}`).toEqual([]);

      await doubtDialog.locator("#doubt-class-select").selectOption(classId);
      await doubtDialog.locator("#async-doubt-text").fill(testDoubtText);
      await Promise.all([
        student.waitForResponse((r) => r.url().includes("/api/v1/doubts/audio") && r.status() === 201),
        doubtDialog.getByRole("button", { name: /^Send Doubt(\s*\(Ctrl\+Enter\))?$/i }).click(),
      ]);
      await expect(doubtDialog).toBeHidden();

      // 5. Teacher opens Doubt Inbox -> sees student's doubt -> replies with text
      await teacher.getByRole("button", { name: /Doubt Inbox/i }).click();
      const doubtCard = teacher.locator("li", { hasText: testDoubtText });
      await expect(doubtCard).toBeVisible();

      // Axe check on TeacherDoubtInbox (paper + dark + 320px) + screenshot
      const inboxPaper = await runAxe(teacher);
      expect(inboxPaper, `TeacherDoubtInbox (paper):\n${summarizeViolations(inboxPaper).join("\n")}`).toEqual([]);
      await teacher.screenshot({
        path: path.join(ARTIFACT_DIR, "teacher_doubt_inbox.png"),
        fullPage: true,
      });

      await teacher.locator("#teacher-vision-profile").selectOption("antiglare");
      await teacher.waitForTimeout(150);
      const inboxDark = await runAxe(teacher);
      expect(inboxDark, `TeacherDoubtInbox (dark):\n${summarizeViolations(inboxDark).join("\n")}`).toEqual([]);
      await teacher.locator("#teacher-vision-profile").selectOption("standard");

      await teacher.setViewportSize({ width: 320, height: 568 });
      await teacher.waitForTimeout(150);
      const inboxOverflow = await teacher.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(inboxOverflow.scrollWidth).toBeLessThanOrEqual(inboxOverflow.clientWidth + 1);
      await teacher.setViewportSize({ width: 1280, height: 800 });

      await doubtCard.locator("textarea").fill(testReplyText);
      await Promise.all([
        teacher.waitForResponse((r) => r.url().includes("/reply") && r.status() === 200),
        doubtCard.getByRole("button", { name: /Send Reply/i }).click(),
      ]);
      await expect(doubtCard.getByText(/Answered/i).first()).toBeVisible();

      // 6. Student reloads My Doubts -> sees Teacher Reply -> clicks Read Aloud
      await student.goto("/?edition=student", { waitUntil: "domcontentloaded" });
      await student.getByRole("button", { name: /My Doubts/i }).click();
      const studentDoubtCard = student.locator("li", { hasText: testDoubtText });
      await expect(studentDoubtCard).toBeVisible();
      await expect(studentDoubtCard.getByText(testReplyText)).toBeVisible();

      // Axe check on StudentDoubtsPanel + screenshot
      const doubtsPaper = await runAxe(student);
      expect(doubtsPaper, `StudentDoubtsPanel (paper):\n${summarizeViolations(doubtsPaper).join("\n")}`).toEqual([]);
      await student.screenshot({
        path: path.join(ARTIFACT_DIR, "student_doubts_panel.png"),
        fullPage: true,
      });

      const [replyTtsRes] = await Promise.all([
        student
          .waitForResponse((r) => r.url().includes("/api/v1/tts") && r.request().method() === "POST", {
            timeout: 15_000,
          })
          .catch(() => null),
        studentDoubtCard.getByRole("button", { name: /Read Aloud/i }).click(),
      ]);
      const replyTtsPayload = replyTtsRes?.request().postData() ?? "";
      const spokenReplies = await student.evaluate(
        () => (window as unknown as { __spoken: string[] }).__spoken,
      );
      expect(
        (replyTtsRes?.status() === 200 && replyTtsPayload.includes(testReplyText)) ||
          spokenReplies.some((t) => t.includes(testReplyText)),
      ).toBe(true);

      // 5. Clean up created class (cascades doubts)
      if (classId) {
        await teacher.request.delete(`http://127.0.0.1:8000/api/v1/classes/${classId}`);
      }
    } finally {
      await teacherContext.close().catch(() => {});
      await studentContext.close().catch(() => {});
    }
  });
});
