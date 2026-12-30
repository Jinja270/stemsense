import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT_DIR = path.resolve(__dirname, "..", "..");
const WEB_DIR = path.resolve(__dirname, "..");

const TEACHER_WEB_URL = (process.env.TEACHER_WEB_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const STUDENT_WEB_URL = (process.env.STUDENT_WEB_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
const TEACHER_API_URL = (process.env.TEACHER_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const STUDENT_API_URL = (process.env.STUDENT_API_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");

const WCAG22_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

async function isHealthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForHealthy(url: string, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isHealthy(url)) return;
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function killProcTree(proc: ChildProcess | null): Promise<void> {
  return new Promise((resolve) => {
    if (!proc || !proc.pid) {
      resolve();
      return;
    }
    try {
      if (process.platform === "win32") {
        const killer = spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
        killer.on("close", () => resolve());
        killer.on("error", () => resolve());
      } else {
        proc.kill("SIGTERM");
        resolve();
      }
    } catch {
      resolve();
    }
  });
}

interface FatalIssue {
  role: "teacher" | "student";
  kind: "pageerror" | "console.error" | "http5xx";
  detail: string;
}

function attachListeners(page: Page, role: "teacher" | "student", issues: FatalIssue[]): void {
  page.on("pageerror", (err) => {
    issues.push({ role, kind: "pageerror", detail: err.stack || err.message || String(err) });
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      const url = msg.location()?.url || "unknown";
      // Ignore ONLY the expected 404 console error from probing invalid room code 9998
      if (
        (text.includes("status of 404") || text.includes("404 (Not Found)")) &&
        (url.includes("/api/rooms/9998") || role === "student")
      ) {
        return;
      }
      issues.push({ role, kind: "console.error", detail: `${text} (${url})` });
    }
  });
  page.on("response", (res) => {
    if (res.status() >= 500) {
      issues.push({
        role,
        kind: "http5xx",
        detail: `HTTP ${res.status()} ${res.request().method()} ${res.url()}`,
      });
    }
  });
}

async function assertZeroA11y(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG22_TAGS).analyze();
  const summary = results.violations.map(
    (v) => `[${v.impact ?? "unknown"}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`,
  );
  expect(summary, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

test.describe("Deep Audit 27-Bug Dual-Stack Verification", () => {
  const spawnedProcs: ChildProcess[] = [];
  let tmpDir = "";

  test.beforeAll(async () => {
    const needTeacherApi = !(await isHealthy(`${TEACHER_API_URL}/health`));
    const needStudentApi = !(await isHealthy(`${STUDENT_API_URL}/health`));
    const needTeacherWeb = !(await isHealthy(`${TEACHER_WEB_URL}/`));
    const needStudentWeb = !(await isHealthy(`${STUDENT_WEB_URL}/`));

    if (needTeacherApi || needStudentApi || needTeacherWeb || needStudentWeb) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stemsense-audit27-pw-"));
      const pyExe = path.join(ROOT_DIR, ".venv", "Scripts", "python.exe");
      const nextBin = path.join(WEB_DIR, "node_modules", "next", "dist", "bin", "next");

      if (needTeacherApi) {
        spawnedProcs.push(
          spawn(
            pyExe,
            ["-m", "uvicorn", "api.app.main:app", "--host", "127.0.0.1", "--port", "8000"],
            {
              cwd: ROOT_DIR,
              stdio: "ignore",
              env: {
                ...process.env,
                STEMSENSE_EDITION: "teacher",
                STEMSENSE_LAN_HOSTING: "1",
                STEMSENSE_DB_PATH: path.join(tmpDir, "teacher.db"),
                STEMSENSE_MEDIA_DIR: path.join(tmpDir, "teacher_media"),
                GROQ_API_KEY: "",
                GROQ_API_KEYS: "",
              },
            },
          ),
        );
      }

      if (needStudentApi) {
        spawnedProcs.push(
          spawn(
            pyExe,
            ["-m", "uvicorn", "api.app.main:app", "--host", "127.0.0.1", "--port", "8001"],
            {
              cwd: ROOT_DIR,
              stdio: "ignore",
              env: {
                ...process.env,
                STEMSENSE_EDITION: "student",
                STEMSENSE_LAN_HOSTING: "1",
                STEMSENSE_DB_PATH: path.join(tmpDir, "student.db"),
                STEMSENSE_MEDIA_DIR: path.join(tmpDir, "student_media"),
                GROQ_API_KEY: "",
                GROQ_API_KEYS: "",
              },
            },
          ),
        );
      }

      if (needTeacherWeb) {
        spawnedProcs.push(
          spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", "3000"], {
            cwd: WEB_DIR,
            stdio: "ignore",
            env: {
              ...process.env,
              BACKEND_URL: TEACHER_API_URL,
              PORT: "3000",
            },
          }),
        );
      }

      if (needStudentWeb) {
        spawnedProcs.push(
          spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", "3001"], {
            cwd: WEB_DIR,
            stdio: "ignore",
            env: {
              ...process.env,
              BACKEND_URL: STUDENT_API_URL,
              PORT: "3001",
            },
          }),
        );
      }

      await Promise.all([
        waitForHealthy(`${TEACHER_API_URL}/health`),
        waitForHealthy(`${STUDENT_API_URL}/health`),
        waitForHealthy(`${TEACHER_WEB_URL}/`),
        waitForHealthy(`${STUDENT_WEB_URL}/`),
      ]);
    }
  });

  test.afterAll(async () => {
    const procs = spawnedProcs.splice(0);
    await Promise.all(procs.map((p) => killProcTree(p)));
    if (tmpDir) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Windows file locks may linger briefly after taskkill
      }
    }
  });

  test("verifies Student study-note delete (200), Teacher text assignment grade override (200), and invalid room 9998 error", async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    const teacherCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const studentCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const teacher = await teacherCtx.newPage();
    const student = await studentCtx.newPage();
    teacher.setDefaultTimeout(20_000);
    student.setDefaultTimeout(20_000);

    const issues: FatalIssue[] = [];
    attachListeners(teacher, "teacher", issues);
    attachListeners(student, "student", issues);

    try {
      // =========================================================================
      // 1. Student Edition :3001 creates & deletes its own study note (200, not 403)
      // =========================================================================
      const noteTitle = `Audit27 Note ${Date.now()}`;
      const createNoteRes = await fetch(`${STUDENT_WEB_URL}/api/v1/study-notes/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: STUDENT_WEB_URL },
        body: JSON.stringify({
          doc_id: "audit27-doc",
          doc_title: "Audit27 Optics",
          page_number: 1,
          section_title: noteTitle,
          textbook_context: "Diffraction occurs when waves encounter an obstacle or slit.",
          transcript_text: "Remember that narrower slits spread the pattern wider.",
          lang: "en",
        }),
      });
      expect(createNoteRes.status).toBe(201);
      const createdNote = (await createNoteRes.json()) as { id: string; section_title: string };
      expect(createdNote.id).toBeTruthy();

      await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
      await expect(student.locator("#student-class-code")).toBeVisible();
      await assertZeroA11y(student, "Student Home (Audit 27)");

      const deleteNoteRespPromise = student.waitForResponse(
        (res) =>
          res.request().method() === "DELETE" &&
          res.url().includes(`/api/v1/study-notes/${createdNote.id}`),
      );
      await student.getByRole("button", { name: /My Saved Study Guides/i }).click();
      await expect(student.getByRole("heading", { name: noteTitle })).toBeVisible();
      await assertZeroA11y(student, "Student Saved Study Guides Panel");
      await student.getByRole("button", { name: new RegExp(`Delete ${noteTitle}`, "i") }).click();
      await student.getByRole("button", { name: new RegExp(`Confirm delete ${noteTitle}`, "i") }).click();
      const deleteNoteResp = await deleteNoteRespPromise;
      expect(deleteNoteResp.status()).toBe(200);
      await expect(student.getByRole("heading", { name: noteTitle })).toBeHidden();

      // =========================================================================
      // 2. Invalid 4-digit room code (9998) does NOT join a phantom room
      // =========================================================================
      await student.locator("#student-class-code").fill("9998");
      await student.getByRole("button", { name: /^Join Class$/i }).click();
      const roomError = student.getByRole("alert").filter({ hasText: /9998|not found|has ended/i }).first();
      await expect(roomError).toBeVisible({ timeout: 15_000 });
      await expect(student.locator('section[aria-label^="Classroom Sync status"]')).toHaveCount(0);
      await assertZeroA11y(student, "Student Home invalid room error");

      // =========================================================================
      // 3. Teacher Gradebook override on a graded text assignment calls POST .../grade -> 200
      // =========================================================================
      const classRes = await fetch(`${TEACHER_WEB_URL}/api/v1/classes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Audit27 Gradebook Class",
          subject: "Physics",
          teacher_name: "Dr. Audit",
        }),
      });
      expect(classRes.status).toBe(201);
      const cls = (await classRes.json()) as { id: string; code: string };

      const studentId = `stu-audit27-${Date.now()}`;
      const studentName = "Audit27 Student";
      const joinRes = await fetch(`${TEACHER_API_URL}/api/v1/classes/by-code/${cls.code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: STUDENT_WEB_URL },
        body: JSON.stringify({ student_id: studentId, student_name: studentName }),
      });
      expect(joinRes.status).toBe(200);

      const asgRes = await fetch(`${TEACHER_WEB_URL}/api/v1/classes/${cls.id}/assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Snell Law Reflection",
          description: "State and explain Snell's law.",
        }),
      });
      expect(asgRes.status).toBe(201);
      const asg = (await asgRes.json()) as { id: string };

      const subRes = await fetch(`${TEACHER_API_URL}/api/v1/assignments/${asg.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: STUDENT_WEB_URL },
        body: JSON.stringify({
          student_id: studentId,
          student_name: studentName,
          text_content: "n1 sin(theta1) = n2 sin(theta2)",
        }),
      });
      expect(subRes.status).toBe(201);
      const sub = (await subRes.json()) as { id: string };

      // Initially grade the text assignment once so we specifically test overriding a GRADED text assignment
      const initGradeRes = await fetch(
        `${TEACHER_WEB_URL}/api/v1/assignments/${asg.id}/submissions/${sub.id}/grade`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ score: 80, feedback: "Initial grade" }),
        },
      );
      expect(initGradeRes.status).toBe(200);

      await teacher.goto(`${TEACHER_WEB_URL}/?edition=teacher`, { waitUntil: "domcontentloaded" });
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible();
      await teacher.getByRole("button", { name: /Gradebook & Attendance/i }).click();
      await teacher.locator("#gb-class-select").selectOption(cls.id);
      const scoreBtn = teacher.getByRole("button", { name: /80\s*\/\s*100/i });
      await expect(scoreBtn).toBeVisible();
      await scoreBtn.click();

      await expect(teacher.locator("#grade-override-heading")).toBeVisible();
      await assertZeroA11y(teacher, "Teacher Gradebook text override panel");

      const gradeRespPromise = teacher.waitForResponse(
        (res) =>
          res.request().method() === "POST" &&
          res.url().includes(`/api/v1/assignments/${asg.id}/submissions/${sub.id}/grade`),
      );
      const overrideForm = teacher.locator("section", {
        has: teacher.locator("#grade-override-heading"),
      });
      await overrideForm.locator("#override-score").fill("95");
      await overrideForm.locator("#override-feedback").fill("Excellent override feedback");
      await overrideForm.getByRole("button", { name: /Save Grade/i }).click();

      const gradeResp = await gradeRespPromise;
      expect(gradeResp.status()).toBe(200);
      await expect(teacher.getByRole("button", { name: /95\s*\/\s*100/i })).toBeVisible();

      expect(
        issues,
        `Fatal runtime issues:\n${issues.map((i) => `[${i.role}/${i.kind}] ${i.detail}`).join("\n")}`,
      ).toEqual([]);
    } finally {
      await teacherCtx.close().catch(() => {});
      await studentCtx.close().catch(() => {});
    }
  });
});
