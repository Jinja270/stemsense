import AxeBuilder from "@axe-core/playwright";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const TEACHER_WEB_URL = (process.env.TEACHER_WEB_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const STUDENT_WEB_URL = (process.env.STUDENT_WEB_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
const TEACHER_API_URL = (process.env.TEACHER_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

const WCAG22_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

async function assertZeroAxe(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  const summary = results.violations.map((v) => `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length})`);
  expect(summary, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

test.describe("Four Fixes E2E: Teach This menu, Record timer & Save feedback, Doubt reset", () => {
  let browser: Browser | null = null;

  test.afterAll(async () => {
    if (browser) {
      await browser.close().catch(() => {});
      browser = null;
    }
  });

  test("right-click Teach This (paragraph + image), recording timer + save feedback, and 2nd doubt escalation reset", async () => {
    test.setTimeout(120_000);

    browser = await chromium.launch({
      headless: true,
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    });

    const teacherCtx: BrowserContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone"],
    });
    const studentCtx: BrowserContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone"],
    });

    const teacher = await teacherCtx.newPage();
    const student = await studentCtx.newPage();
    teacher.setDefaultTimeout(15_000);
    student.setDefaultTimeout(15_000);

    const fatal: string[] = [];
    for (const [role, p] of [
      ["teacher", teacher],
      ["student", student],
    ] as const) {
      p.on("pageerror", (e) => fatal.push(`[${role}/pageerror] ${e.message}`));
      p.on("response", (r) => {
        if (r.status() >= 500) fatal.push(`[${role}/http5xx] ${r.status()} ${r.url()}`);
      });
    }

    try {
      // 1. Teacher creates a class and launches live room
      await teacher.goto(`${TEACHER_WEB_URL}/?edition=teacher`, { waitUntil: "domcontentloaded" });
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible({ timeout: 20_000 });
      await teacher.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
      await teacher.locator("#new-class-name").fill("Optics QA");
      await teacher.locator("#new-class-subject").fill("Physics");
      await teacher.locator("#new-class-teacher").fill("Dr. Menu");
      const [clsRes] = await Promise.all([
        teacher.waitForResponse((r) => r.url().endsWith("/api/v1/classes") && r.request().method() === "POST"),
        teacher.getByRole("button", { name: /Save Class/i }).click(),
      ]);
      expect(clsRes.status()).toBe(201);
      const { code: classCode } = (await clsRes.json()) as { code: string };

      const card = teacher.locator("article", { hasText: classCode }).first();
      await card.getByRole("button", { name: /Launch Live Class/i }).click();
      const startModal = teacher.getByRole("dialog", { name: /Start Live Class/i });
      if ((await startModal.count()) > 0 && (await startModal.isVisible())) {
        await startModal.getByRole("button", { name: /Start Class & Open Textbook/i }).click();
      }

      const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');
      await expect(meetBar).toBeVisible({ timeout: 20_000 });
      const roomCode = ((await meetBar.textContent()) || "").match(/Room (\d{4})/)?.[1];
      expect(roomCode).toBeTruthy();

      // 2. Student joins the live class
      await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
      await expect(student.locator("#student-class-code")).toBeVisible({ timeout: 20_000 });
      const serverToggle = student.getByRole("button", { name: /Teacher Server Address/i });
      if ((await serverToggle.count()) > 0) {
        await serverToggle.click();
        await student.locator("#student-server-url").fill(TEACHER_API_URL);
      }
      await student.locator("#student-class-code").fill(roomCode!);
      await student.locator("#student-display-name").fill("QA Student");
      await student.getByRole("button", { name: /^Join Class$/i }).click();

      const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');
      await expect(studentBar).toBeVisible({ timeout: 20_000 });

      // 3. Teacher right-clicks a paragraph -> selects "Teach this" -> Student jumps/highlights it
      const teacherParagraphs = teacher.locator("article section p");
      await expect(teacherParagraphs.first()).toBeVisible({ timeout: 45_000 });
      const paraCount = await teacherParagraphs.count();
      const targetParaIdx = paraCount > 1 ? 1 : 0;
      await teacherParagraphs.nth(targetParaIdx).click({ button: "right" });
      const menu = teacher.getByRole("menu", { name: /Teaching options/i });
      await expect(menu).toBeVisible({ timeout: 5_000 });
      await assertZeroAxe(teacher, "Teacher right-click Teach this menu");
      await menu.getByRole("menuitem", { name: /^Teach this$/i }).click();
      await expect(menu).toBeHidden({ timeout: 3_000 });

      await expect(student.getByText(/Teacher is explaining this/i).first()).toBeVisible({
        timeout: 10_000,
      });

      // 4. Teacher right-clicks an image (<figure>) -> selects "Teach this image"
      const teacherFigures = teacher.locator("article figure");
      if ((await teacherFigures.count()) > 0) {
        await teacherFigures.first().click({ button: "right" });
        const figMenu = teacher.getByRole("menu", { name: /Teaching options/i });
        await expect(figMenu).toBeVisible({ timeout: 5_000 });
        await figMenu.getByRole("menuitem", { name: /Teach this image/i }).click();
        await expect(student.getByText(/Teacher is explaining this section/i).first()).toBeVisible({
          timeout: 10_000,
        });
      }

      // 5. Student enables mic on Teacher (so WebRTC remote stream exists) -> enables Auto-Record Notes
      //    -> sees elapsed timer -> clicks Save Note -> sees visible save feedback pill!
      const micBtn = meetBar.getByRole("button", { name: /Mic Muted/i });
      if ((await micBtn.count()) > 0) {
        await micBtn.click();
      }
      await studentBar.getByRole("button", { name: /Auto-Record Notes/i }).click();
      await expect(studentBar).toContainText(/REC 0:\d{2}|Recording Armed/i, { timeout: 5_000 });
      // Wait 1.5s so if REC is active the counter ticks cleanly, then click Save Note
      await student.waitForTimeout(1500);
      await studentBar.getByRole("button", { name: /Save Note/i }).click();
      const saveStatus = studentBar.locator("output").filter({ hasText: /Note saved|Nothing to save|Could not save/i });
      await expect(saveStatus.first()).toBeVisible({ timeout: 35_000 });

      // 6. Ask Doubt 2x in a row: verify "Still unclear? Raise Doubt to Teacher" resets cleanly!
      let askCalls = 0;
      await student.route("**/api/v1/tutor/ask", async (route) => {
        askCalls += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            answer:
              askCalls === 1
                ? "Coherence means two waves keep a constant phase difference."
                : "Double-slit bright and dark fringes are a classic example of interference.",
          }),
        });
      });

      await student.getByRole("button", { name: /Ask/i }).first().click();
      const askDialog = student.getByRole("dialog", { name: /Ask this page/i });
      await expect(askDialog).toBeVisible({ timeout: 10_000 });

      const askInput = askDialog.locator('input[type="text"]').first();
      await askInput.fill("What is coherence?");
      await askDialog.getByRole("button", { name: /^Ask$/i }).click();
      const escalateBtn1 = askDialog.getByRole("button", { name: /Still unclear\? Raise Doubt to Teacher/i });
      await expect(escalateBtn1).toBeVisible({ timeout: 15_000 });
      await escalateBtn1.click();
      await expect(askDialog.getByText(/Doubt sent to teacher\./i)).toBeVisible({ timeout: 10_000 });

      // Now ask a SECOND doubt without closing the dialog
      await askInput.fill("Give a quick example of interference.");
      await askDialog.getByRole("button", { name: /^Ask$/i }).click();
      const escalateBtn2 = askDialog.getByRole("button", { name: /Still unclear\? Raise Doubt to Teacher/i });
      await expect(escalateBtn2).toBeVisible({ timeout: 15_000 });
      await expect(askDialog.getByText(/Doubt sent to teacher\./i)).toHaveCount(0);
      await escalateBtn2.click();
      await expect(askDialog.getByText(/Doubt sent to teacher\./i)).toBeVisible({ timeout: 10_000 });

      await assertZeroAxe(student, "Student AskPageDialog after 2nd doubt");

      // Close Ask dialog so the Student sees the live class bar, then Teacher replies to the live doubt
      await student.keyboard.press("Escape");
      await expect(askDialog).toBeHidden({ timeout: 5_000 });

      await meetBar.getByRole("button", { name: /Doubts/i }).click();
      const replyInput = meetBar.locator('input[aria-label^="Reply to"]').first();
      await expect(replyInput).toBeVisible({ timeout: 10_000 });
      await replyInput.fill("Waves keep a constant phase difference.");
      await meetBar.getByRole("button", { name: /Mark Answered/i }).first().click();

      // Student sees the live reply banner IMMEDIATELY on the live class bar
      await expect(studentBar).toContainText(/Reply:|Teacher replied to your doubt:/i, { timeout: 10_000 });
      await expect(studentBar).toContainText(/Waves keep a constant phase difference\./i, { timeout: 5_000 });
      await assertZeroAxe(student, "Student live reply banner");

      // Open Live Doubts drawer on Student bar -> confirm answered reply + Read Aloud button
      await studentBar.getByRole("button", { name: /View All|Doubts \(/i }).first().click();
      await expect(studentBar.getByText(/Live Doubts & Teacher Replies/i)).toBeVisible({ timeout: 5_000 });
      await expect(studentBar.getByText(/Teacher Reply:/i).first()).toBeVisible({ timeout: 5_000 });
      await expect(studentBar.getByRole("button", { name: /Read Aloud/i }).first()).toBeVisible({ timeout: 5_000 });
      await assertZeroAxe(student, "Student live doubts drawer");

      // Cleanly end live room
      await meetBar.getByRole("button", { name: /End Class/i }).click();
      expect(fatal).toEqual([]);
    } finally {
      await teacherCtx.close().catch(() => {});
      await studentCtx.close().catch(() => {});
    }
  });
});
