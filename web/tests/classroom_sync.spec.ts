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

const TEACHER_SETTINGS = {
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
};

const STUDENT_SETTINGS = {
  profile: "antiglare",
  theme: "contrast",
  fontScale: 112.5,
  invertDiagrams: true,
  singleColumn: false,
  lensStyle: "band",
  reducedMotion: true,
  wideSpacing: false,
  steadyAnchors: true,
  screenReaderMode: true,
};

async function runAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  return results.violations;
}

function summarizeViolations(violations: Awaited<ReturnType<typeof runAxe>>) {
  return violations.map(
    (v) => `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`,
  );
}

test.describe("STEMSense Classroom Sync (live Teacher <-> Student + WCAG 2.2 AA)", () => {
  test("syncs Guided Tour live, preserves student accessibility profile, supports Explore/Re-Sync and Repeat Pings", async ({
    browser,
  }) => {
    test.setTimeout(60_000);

    const teacherContext = await browser.newContext();
    const studentContext = await browser.newContext();

    try {
      await teacherContext.addInitScript(
        ({ key, value }) => {
          window.localStorage.setItem(key, JSON.stringify(value));
        },
        { key: VISION_STORAGE_KEY, value: TEACHER_SETTINGS },
      );

      await studentContext.addInitScript(
        ({ key, value }) => {
          window.localStorage.setItem(key, JSON.stringify(value));
        },
        { key: VISION_STORAGE_KEY, value: STUDENT_SETTINGS },
      );

      const teacher = await teacherContext.newPage();
      const student = await studentContext.newPage();
      // Keep Classroom HTTP + WebSocket 100% live; stub slow audio synthesis so TTS doesn't stall headless Chromium.
      for (const p of [teacher, student]) {
        await p.route("**/api/v1/tts", async (route) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ audio_url: null, word_timings: [], provider: "browser" }),
          });
        });
      }

      // 1. Teacher opens Reader via Continue Reading (built-in NCERT Fig 11.2 / Wave Optics page).
      await teacher.goto("/?edition=both", { waitUntil: "networkidle" });
      await teacher.getByRole("button", { name: /Continue Reading/i }).first().click();
      await expect(teacher.locator('ol[aria-label="Guided tour steps"] button').first()).toBeVisible({ timeout: 15_000 });
      const teacherTourSteps = teacher.locator('ol[aria-label="Guided tour steps"] button');
      await expect(teacherTourSteps.first()).toBeVisible();
      const tourStepCount = await teacherTourSteps.count();
      expect(tourStepCount).toBeGreaterThanOrEqual(2);

      // Verify Teacher is in standard paper mode.
      await expect(teacher.locator("html")).toHaveAttribute("data-theme", "paper");

      // 2. Teacher opens Classroom modal -> axe-core check on landing modal.
      await teacher.getByRole("button", { name: /Open Classroom Sync/i }).click();
      const teacherDialog = teacher.getByRole("dialog", { name: /Classroom Sync/i });
      await expect(teacherDialog).toBeVisible();
      const modalLandingViolations = await runAxe(teacher);
      expect(
        modalLandingViolations,
        `Classroom modal (landing):\n${summarizeViolations(modalLandingViolations).join("\n")}`,
      ).toEqual([]);

      // Teacher creates a room -> assert 4-digit code displayed.
      await teacherDialog.getByRole("button", { name: /Start Classroom Room/i }).click();
      const roomCodeEl = teacherDialog.locator('[aria-label^="Room code "]');
      await expect(roomCodeEl).toBeVisible();
      const roomCode = ((await roomCodeEl.textContent()) || "").trim();
      expect(roomCode).toMatch(/^[1-9][0-9]{3}$/);

      // Axe-core check on Classroom modal (Teacher host view).
      const modalHostViolations = await runAxe(teacher);
      expect(
        modalHostViolations,
        `Classroom modal (teacher host):\n${summarizeViolations(modalHostViolations).join("\n")}`,
      ).toEqual([]);

      await teacherDialog.getByRole("button", { name: /Close Classroom Sync/i }).click();
      await expect(teacherDialog).toBeHidden();

      // 3. Student opens app in second context with DIFFERENT vision profile (high-contrast dark + SR-first).
      await student.goto("/", { waitUntil: "domcontentloaded" });
      await expect(student.locator("html")).toHaveAttribute("data-theme", "contrast");
      await expect(student.locator("html")).toHaveAttribute("data-profile", "antiglare");

      await student.getByRole("button", { name: /Open Classroom Sync/i }).click();
      const studentDialog = student.getByRole("dialog", { name: /Classroom Sync/i });
      await expect(studentDialog).toBeVisible();
      await studentDialog.locator('input[inputmode="numeric"]').fill(roomCode);
      await studentDialog.getByRole("button", { name: /^Join Room$/i }).click();

      // Joining automatically closes the modal and reveals the synced Student bar.
      await expect(studentDialog).toBeHidden();
      const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');
      await expect(studentBar).toBeVisible();
      await expect(studentBar).toContainText(`Room ${roomCode} · Following Teacher`);

      // Wait for Student reader hydration, then run axe-core on synced Student bar view.
      await expect(student.locator("#reader-main")).toBeVisible();
      const studentBarViolations = await runAxe(student);
      expect(
        studentBarViolations,
        `Synced Student bar (contrast + SR-first):\n${summarizeViolations(studentBarViolations).join("\n")}`,
      ).toEqual([]);

      // 4. Teacher clicks Guided Tour step 1 -> Student syncs automatically while keeping own profile!
      await teacherTourSteps.nth(0).click();
      await expect(teacher.getByText(/Guided Tour · Step 1 of \d+/)).toBeVisible();
      await expect(student.getByText(/Guided Tour · Step 1 of \d+/)).toBeVisible();
      await expect(
        student.locator('ol[aria-label="Guided tour steps"] button').nth(0),
      ).toHaveAttribute("aria-current", "step");

      // Verify Student KEPT their own vision profile & Screen-Reader First mode.
      await expect(student.locator("html")).toHaveAttribute("data-theme", "contrast");
      await expect(student.locator("html")).toHaveAttribute("data-profile", "antiglare");
      const savedStudentVision = await student.evaluate(
        (key) => JSON.parse(window.localStorage.getItem(key) || "{}"),
        VISION_STORAGE_KEY,
      );
      expect(savedStudentVision.theme).toBe("contrast");
      expect(savedStudentVision.screenReaderMode).toBe(true);

      // Teacher advances Guided Tour step to step 2 -> Student follows.
      await teacherTourSteps.nth(1).click();
      await expect(teacher.getByText(/Guided Tour · Step 2 of \d+/)).toBeVisible();
      await expect(student.getByText(/Guided Tour · Step 2 of \d+/)).toBeVisible();
      await expect(
        student.locator('ol[aria-label="Guided tour steps"] button').nth(1),
      ).toHaveAttribute("aria-current", "step");

      // 5. Student toggles Explore Independently -> Teacher advances -> Student stays put & sees "Teacher moved — Re-Sync".
      await studentBar.getByRole("button", { name: /Explore Independently/i }).click();
      await expect(studentBar).toContainText(`Room ${roomCode} · Exploring Independently`);

      const currentStepCount = await teacherTourSteps.count();
      const nextStepIdx = currentStepCount >= 3 ? 2 : 0;
      const nextStepNum = nextStepIdx + 1;
      await teacherTourSteps.nth(nextStepIdx).click();
      await expect(
        teacher.getByText(new RegExp(`Guided Tour · Step ${nextStepNum} of \\d+`)),
      ).toBeVisible();

      const resyncBtn = studentBar.getByRole("button", { name: /Teacher moved — Re-Sync/i });
      await expect(resyncBtn).toBeVisible();
      // Student MUST stay on step 2 until explicitly re-syncing.
      await expect(student.getByText(/Guided Tour · Step 2 of \d+/)).toBeVisible();

      // Click Re-Sync -> snaps to Teacher's current step and returns to Following Teacher.
      await resyncBtn.click();
      await expect(studentBar).toContainText(`Room ${roomCode} · Following Teacher`);
      await expect(
        student.getByText(new RegExp(`Guided Tour · Step ${nextStepNum} of \\d+`)),
      ).toBeVisible();
      await expect(
        student.locator('ol[aria-label="Guided tour steps"] button').nth(nextStepIdx),
      ).toHaveAttribute("aria-current", "step");

      // Student profile still preserved after Re-Sync.
      await expect(student.locator("html")).toHaveAttribute("data-theme", "contrast");

      // 6. Student clicks Request Repeat -> Teacher modal shows Repeat Requests: 1, Clear resets it.
      await teacher.getByRole("button", { name: new RegExp(`Classroom Sync — Room ${roomCode}`) }).click();
      await expect(teacherDialog).toBeVisible();

      await studentBar.getByRole("button", { name: /Request Repeat from teacher/i }).click();
      const repeatBanner = teacherDialog.getByText(/Repeat Requests:\s*1/i);
      await expect(repeatBanner).toBeVisible();

      await teacherDialog.getByRole("button", { name: /^Clear$/i }).click();
      await expect(teacherDialog.getByText(/Repeat Requests:/i)).toBeHidden();

      // Cleanly end room from Teacher modal.
      await teacherDialog.getByRole("button", { name: /End Room/i }).click();
      await expect(studentBar).toBeHidden();
    } finally {
      await teacherContext.close().catch(() => {});
      await studentContext.close().catch(() => {});
    }
  });
});
