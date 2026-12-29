import AxeBuilder from "@axe-core/playwright";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const TEACHER_WEB_URL = (process.env.TEACHER_WEB_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const STUDENT_WEB_URL = (process.env.STUDENT_WEB_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
const TEACHER_API_URL = (process.env.TEACHER_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const STUDENT_API_URL = (process.env.STUDENT_API_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");

const WCAG22_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

interface FatalIssue {
  role: "teacher" | "student";
  kind: "pageerror" | "console.error" | "http_error";
  detail: string;
}

function attachStrictListeners(page: Page, role: "teacher" | "student", issues: FatalIssue[]) {
  page.on("pageerror", (err) => {
    issues.push({
      role,
      kind: "pageerror",
      detail: err.stack || err.message || String(err),
    });
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      issues.push({
        role,
        kind: "console.error",
        detail: `${msg.text()} (at ${msg.location()?.url || "unknown"})`,
      });
    }
  });

  page.on("response", (res) => {
    if (res.status() >= 400) {
      issues.push({
        role,
        kind: "http_error",
        detail: `HTTP ${res.status()} ${res.request().method()} ${res.url()}`,
      });
    }
  });
}

function assertNoFatalIssues(issues: FatalIssue[], phase: string) {
  if (issues.length > 0) {
    const formatted = issues.map((i) => `[${i.role}/${i.kind}] ${i.detail}`).join("\n");
    throw new Error(`Fatal runtime error(s) during ${phase}:\n${formatted}`);
  }
}

async function runAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  return results.violations;
}

function summarizeViolations(violations: Awaited<ReturnType<typeof runAxe>>) {
  return violations.map(
    (v) => `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`,
  );
}

test.describe("STEMSense Dual-Stack Realtime Live Class Detection", () => {
  let customBrowser: Browser | null = null;

  test.afterAll(async () => {
    if (customBrowser) {
      await customBrowser.close().catch(() => {});
      customBrowser = null;
    }
  });

  test("StudentHome auto-updates with LIVE badge & one-click Join Live Class without reload", async () => {
    test.setTimeout(120_000);

    customBrowser = await chromium.launch({
      headless: true,
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    });

    const teacherContext: BrowserContext = await customBrowser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone"],
    });
    const studentContext: BrowserContext = await customBrowser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone"],
    });

    const fatalIssues: FatalIssue[] = [];
    const teacher = await teacherContext.newPage();
    const student = await studentContext.newPage();
    teacher.setDefaultTimeout(15_000);
    student.setDefaultTimeout(15_000);

    attachStrictListeners(teacher, "teacher", fatalIssues);
    attachStrictListeners(student, "student", fatalIssues);

    let classCode = "";
    let roomCode = "";

    try {
      // 1. Teacher creates "Physics 101" class (without launching a live room yet).
      await teacher.goto(`${TEACHER_WEB_URL}/?edition=teacher`, { waitUntil: "domcontentloaded" });
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible({ timeout: 20_000 });

      await teacher.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
      await teacher.locator("#new-class-name").fill("Physics 101");
      await teacher.locator("#new-class-subject").fill("Physics");
      await teacher.locator("#new-class-teacher").fill("Dr. Realtime");
      const [clsRes] = await Promise.all([
        teacher.waitForResponse((r) => r.url().endsWith("/api/v1/classes") && r.request().method() === "POST"),
        teacher.getByRole("button", { name: /Save Class/i }).click(),
      ]);
      expect(clsRes.status()).toBe(201);
      const clsJson = (await clsRes.json()) as { id: string; code: string };
      classCode = clsJson.code;
      expect(classCode).toMatch(/^[A-Z0-9]{6}$/);

      // 2. Student enrolls in "Physics 101" BEFORE Teacher starts the live class.
      await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
      await expect(student.locator("#student-class-code")).toBeVisible({ timeout: 20_000 });

      const serverToggle = student.getByRole("button", { name: /Teacher Server Address/i });
      if ((await serverToggle.count()) > 0) {
        await serverToggle.click();
        const serverInput = student.locator("#student-server-url");
        if (TEACHER_API_URL !== STUDENT_API_URL) {
          await serverInput.fill(TEACHER_API_URL);
        }
      }

      await student.locator("#student-class-code").fill(classCode);
      await student.locator("#student-display-name").fill("Realtime Student");
      const [joinRes] = await Promise.all([
        student.waitForResponse(
          (r) =>
            r.url().includes(`/api/v1/classes/by-code/${classCode}/join`) &&
            r.request().method() === "POST",
        ),
        student.getByRole("button", { name: /^Join Class$/i }).click(),
      ]);
      expect(joinRes.status()).toBe(200);

      // Return to StudentHome so the student sits waiting on StudentHome (no reload after class starts!).
      await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
      await expect(student.locator("#student-class-code")).toBeVisible({ timeout: 20_000 });
      // Wait for profile/server default to hydrate so the 3s localhost poll targets Teacher :8000.
      await student.waitForTimeout(500);

      // Confirm no LIVE badge is shown before the teacher launches a live class.
      await expect(student.getByRole("button", { name: /Join Live Class/i })).toHaveCount(0);

      // Track whether Student reloads (it must NOT reload to see the LIVE banner!).
      let studentNavigationsAfterWait = 0;
      const onStudentFrameNav = (frame: unknown) => {
        if (frame === student.mainFrame()) studentNavigationsAfterWait += 1;
      };
      student.on("framenavigated", onStudentFrameNav);

      // 3. Teacher launches live class on :3000.
      const launchCard = teacher.locator("article", { hasText: classCode }).first();
      await expect(launchCard).toBeVisible({ timeout: 15_000 });
      await launchCard.getByRole("button", { name: /Launch Live Class/i }).click();

      const startModal = teacher.getByRole("dialog", { name: /Start Live Class/i });
      if ((await startModal.count()) > 0 && (await startModal.isVisible())) {
        await startModal.getByRole("button", { name: /Start Class & Open Textbook/i }).click();
      }

      const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');
      await expect(meetBar).toBeVisible({ timeout: 20_000 });
      const barText = (await meetBar.textContent()) || "";
      const match = barText.match(/Room (\d{4})/);
      expect(match, `Missing 4-digit room code in: ${barText}`).not.toBeNull();
      roomCode = match![1];

      // 4. StudentHome on :3001 MUST automatically update WITHOUT reloading to show LIVE badge & Join Live Class button.
      const liveBadge = student.getByText(new RegExp(`LIVE\\s*·\\s*Room\\s+${roomCode}`));
      await expect(liveBadge.first()).toBeVisible({ timeout: 12_000 });

      const joinLiveBtn = student.getByRole("button", { name: /Join Live Class/i }).first();
      await expect(joinLiveBtn).toBeVisible({ timeout: 5_000 });
      expect(studentNavigationsAfterWait).toBe(0);

      // WCAG 2.2 AA check on StudentHome with LIVE banner active.
      const homeViolations = await runAxe(student);
      expect(
        homeViolations,
        `WCAG 2.2 AA violations on StudentHome LIVE banner:\n${summarizeViolations(homeViolations).join("\n")}`,
      ).toEqual([]);

      student.off("framenavigated", onStudentFrameNav);

      // 5. Click Join Live Class -> Student enters the live room cleanly.
      await joinLiveBtn.click();

      const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');
      await expect(studentBar).toBeVisible({ timeout: 20_000 });
      await expect(studentBar).toContainText(`Room ${roomCode}`);
      await expect(student.locator("#reader-main")).toBeVisible({ timeout: 20_000 });

      // WCAG 2.2 AA check on Student live room view.
      const liveViolations = await runAxe(student);
      expect(
        liveViolations,
        `WCAG 2.2 AA violations on Student live room:\n${summarizeViolations(liveViolations).join("\n")}`,
      ).toEqual([]);

      assertNoFatalIssues(fatalIssues, "live_class_realtime dual-stack flow");

      // 6. Teacher clicks End Class -> Student MUST see the "Class has ended" saving dialog
      //    and then return cleanly to StudentHome with the saved notice banner.
      const endBtn = meetBar.getByRole("button", { name: /End Class|End Room/i }).first();
      await expect(endBtn).toBeVisible({ timeout: 5_000 });
      await endBtn.click();

      const endingDialog = student.getByRole("dialog", { name: /Class has ended/i });
      await expect(endingDialog).toBeVisible({ timeout: 10_000 });
      await expect(endingDialog).toContainText(/Saving your class notes|notes and recording were saved/i);

      const endingViolations = await runAxe(student);
      expect(
        endingViolations,
        `WCAG 2.2 AA violations on Student Class Ended dialog:\n${summarizeViolations(endingViolations).join("\n")}`,
      ).toEqual([]);

      await expect(student.locator("#student-class-code")).toBeVisible({ timeout: 12_000 });
      await expect(
        student.locator("#reader-main").getByText(/Class ended — your notes and recording were saved/i),
      ).toBeVisible({
        timeout: 8_000,
      });

      // 7. Teacher deletes the class -> Student's Enrolled pill MUST clear without reload.
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible({ timeout: 15_000 });
      const enrolledPill = student.getByText(new RegExp(`Enrolled:\\s*Physics 101\\s*\\(${classCode}\\)`));
      await expect(enrolledPill).toBeVisible({ timeout: 5_000 });

      let allowExpected404ForDeleted = true;
      const deleteCard = teacher.locator("article", { hasText: classCode }).first();
      await expect(deleteCard).toBeVisible({ timeout: 10_000 });
      const [delRes] = await Promise.all([
        teacher.waitForResponse(
          (r) => r.url().includes("/api/v1/classes/") && r.request().method() === "DELETE",
        ),
        deleteCard.getByRole("button", { name: /Delete/i }).click(),
      ]);
      expect(delRes.status()).toBe(200);

      // Ignore the single expected 404 from the 3s localhost poller that triggers cleanup.
      await expect(enrolledPill).toHaveCount(0, { timeout: 10_000 });
      allowExpected404ForDeleted = false;
      const remainingIssues = fatalIssues.filter(
        (i) =>
          !(
            !allowExpected404ForDeleted &&
            i.role === "student" &&
            (i.detail.includes(`/api/v1/classes/by-code/${classCode}`) ||
              (i.kind === "console.error" && i.detail.includes("404 (Not Found)")))
          ),
      );
      expect(remainingIssues).toEqual([]);
    } finally {
      await teacherContext.close().catch(() => {});
      await studentContext.close().catch(() => {});
    }
  });
});
