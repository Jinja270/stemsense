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

test.describe("STEMSense Phase 3 Live Classroom Meet (Audio, Section Sync, Attendance & Live Doubts)", () => {
  test("two-client live class: auto-attendance, section highlight, raise hand/allow mic, AI->teacher doubt, WCAG 2.2 AA", async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const teacherContext = await browser.newContext();
    const studentContext = await browser.newContext();
    const testClassName = `PW Phase3 Meet ${Date.now()}`;
    let classCode = "";

    try {
      const teacher = await teacherContext.newPage();
      const student = await studentContext.newPage();

      // Stub TTS and Ask API so tests stay deterministic and fast without real mic/LLM latency
      for (const p of [teacher, student]) {
        await p.route("**/api/v1/tts", async (route) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ audio_url: null, word_timings: [], provider: "browser" }),
          });
        });
        await p.route("**/api/v1/tutor/ask", async (route) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              answer: "Coherent waves keep a constant phase difference.",
              follow_up_hint: "Check Fig 11.2.",
            }),
          });
        });
        await p.addInitScript(() => {
          // Graceful fake MediaDevices for headless Chromium
          if (navigator.mediaDevices) {
            navigator.mediaDevices.getUserMedia = async () => {
              const ctx = new AudioContext();
              const dest = ctx.createMediaStreamDestination();
              return dest.stream;
            };
          }
        });
      }

      await teacher.setViewportSize({ width: 1280, height: 800 });
      await student.setViewportSize({ width: 1280, height: 800 });

      // 1. Teacher creates a class and launches live class
      await teacher.goto("/?edition=teacher", { waitUntil: "domcontentloaded" });
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible();
      await teacher.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
      await teacher.locator("#new-class-name").fill(testClassName);
      await teacher.locator("#new-class-subject").fill("Physics");
      await teacher.locator("#new-class-teacher").fill("Ms. Meet");
      await teacher.getByRole("button", { name: /Save Class/i }).click();

      const card = teacher.locator("article", { hasText: testClassName });
      await expect(card).toBeVisible();
      const cardText = (await card.textContent()) || "";
      const codeMatch = cardText.match(/Class Code([A-Z0-9]{6})/i);
      expect(codeMatch, `Missing class code in: ${cardText}`).not.toBeNull();
      classCode = codeMatch![1];

      await card.getByRole("button", { name: /Launch Live Class/i }).click();
      const startModal = teacher.getByRole("dialog", { name: /Start Live Class/i });
      if ((await startModal.count()) > 0 && (await startModal.isVisible())) {
        await startModal.getByRole("button", { name: /Start Class & Open Textbook/i }).click();
      }

      // Teacher ClassroomMeetBar appears
      const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');
      await expect(meetBar).toBeVisible();
      const roomText = (await meetBar.textContent()) || "";
      const roomMatch = roomText.match(/Room (\d{4})/);
      expect(roomMatch, `Missing 4-digit room code in: ${roomText}`).not.toBeNull();
      const roomCode = roomMatch![1];

      // 2. Student joins the class / live room from Student Home
      await student.goto("/?edition=student", { waitUntil: "domcontentloaded" });
      await student.locator("#student-class-code").fill(classCode);
      await student.locator("#student-display-name").fill("Rohan Meet");
      await student.getByRole("button", { name: /^Join Class$/i }).click();

      const studentBar = student.locator(`section[aria-label^="Classroom Sync status"]`);
      await expect(studentBar).toBeVisible();
      await expect(studentBar).toContainText(`Room ${roomCode}`);

      // Wait for student reader to render
      await expect(student.locator("#reader-main")).toBeVisible();
      await expect(teacher.locator("#reader-main")).toBeVisible();

      // 3. Teacher clicks "Teach This Section" on a block -> Student highlights it
      const teachBtn = teacher.getByRole("button", { name: /Teach This Section/i }).first();
      await expect(teachBtn).toBeVisible({ timeout: 60_000 });
      await teachBtn.click();
      await expect(student.getByText(/Teacher is explaining this section/i).first()).toBeVisible({
        timeout: 60_000,
      });

      await student.screenshot({
        path: path.join(ARTIFACT_DIR, "student_meet_highlight.png"),
        fullPage: false,
      });

      // 4. Student clicks Raise Hand -> Teacher opens Participants Drawer & clicks Allow Mic
      await studentBar.getByRole("button", { name: /^Raise Hand(\s*\(Alt\+H\))?$/i }).click();
      await expect(studentBar.getByRole("button", { name: /^Lower Hand(\s*\(Alt\+H\))?$/i })).toBeVisible();

      const participantsBtn = meetBar.getByRole("button", { name: /1/ }).first();
      await participantsBtn.click();
      await expect(meetBar.getByText(/Connected Students/i)).toBeVisible();
      await expect(meetBar.getByText(/Hand Raised/i)).toBeVisible();

      // Axe check on Teacher MeetBar + Participants drawer + screenshot
      const meetViolations = await runAxe(teacher);
      expect(
        meetViolations,
        `Teacher MeetBar + Participants:\n${summarizeViolations(meetViolations).join("\n")}`,
      ).toEqual([]);
      await teacher.screenshot({
        path: path.join(ARTIFACT_DIR, "teacher_meet_bar.png"),
        fullPage: false,
      });

      await meetBar.getByRole("button", { name: /^Allow Mic$/i }).click();
      await expect(studentBar.getByRole("button", { name: /^Unmute Mic(rophone)?(\s*\(Alt\+M\))?$/i })).toBeVisible();

      // 5. Student opens Ask This Page -> mocked AI answer -> escalates Doubt to Teacher
      await student.keyboard.press("4");
      const askDialog = student.getByRole("dialog");
      await expect(askDialog).toBeVisible();
      await askDialog.locator("input, textarea").first().fill("Why are these sources coherent?");
      await askDialog.locator("input, textarea").first().press("Enter");
      await expect(askDialog.getByText(/constant phase difference/i)).toBeVisible();

      const escalateBtn = askDialog.getByRole("button", { name: /Still unclear\? Raise Doubt to Teacher/i });
      await expect(escalateBtn).toBeVisible();
      await escalateBtn.click();
      await expect(askDialog.getByText(/Doubt sent to teacher/i)).toBeVisible();
      await askDialog.getByRole("button", { name: /Close/i }).first().click();

      // Teacher opens Doubts drawer -> sees doubt + AI attempt -> Mark Answered
      await meetBar.getByRole("button", { name: /Doubts/i }).click();
      await expect(meetBar.getByText(/Why are these sources coherent\?/i)).toBeVisible();
      await expect(meetBar.getByText(/constant phase difference/i)).toBeVisible();
      const doubtsViolations = await runAxe(teacher);
      expect(
        doubtsViolations,
        `Teacher MeetBar + Doubts drawer:\n${summarizeViolations(doubtsViolations).join("\n")}`,
      ).toEqual([]);
      await meetBar.getByRole("button", { name: /Mark Answered/i }).first().click();
      await expect(meetBar.getByText(/Answered/i).first()).toBeVisible();

      // End live class cleanly so attendance leave & duration finalize
      await meetBar.getByRole("button", { name: /End Class/i }).click();
      await expect(studentBar).toBeHidden();

      // 6. Verify AttendancePanel in TeacherDashboard -> Gradebook & Attendance -> Attendance sub-tab
      await teacher.goto("/?edition=teacher", { waitUntil: "domcontentloaded" });
      await teacher.getByRole("button", { name: /Gradebook & Attendance/i }).click();
      await teacher.getByRole("tab", { name: /^Attendance$/i }).click();
      await teacher.locator("#att-class-select").selectOption({ label: `${testClassName} (${classCode})` });
      await expect(teacher.getByText("Rohan Meet")).toBeVisible();

      // Axe check on AttendancePanel (paper + dark + 320px reflow) + screenshot
      const attPaperViolations = await runAxe(teacher);
      expect(
        attPaperViolations,
        `AttendancePanel (paper):\n${summarizeViolations(attPaperViolations).join("\n")}`,
      ).toEqual([]);
      await teacher.screenshot({
        path: path.join(ARTIFACT_DIR, "attendance_panel.png"),
        fullPage: true,
      });

      await teacher.locator("#teacher-vision-profile").selectOption("antiglare");
      await teacher.waitForTimeout(150);
      const attDarkViolations = await runAxe(teacher);
      expect(
        attDarkViolations,
        `AttendancePanel (dark):\n${summarizeViolations(attDarkViolations).join("\n")}`,
      ).toEqual([]);
      await teacher.locator("#teacher-vision-profile").selectOption("standard");

      await teacher.setViewportSize({ width: 320, height: 568 });
      await teacher.waitForTimeout(150);
      const attOverflow = await teacher.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(attOverflow.scrollWidth).toBeLessThanOrEqual(attOverflow.clientWidth + 1);
      await teacher.setViewportSize({ width: 1280, height: 800 });

      // 7. Clean up test class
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
