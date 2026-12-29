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

function killProcTree(proc: ChildProcess | null): void {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // ignore teardown error
  }
}

function createTinyValidPdf(): Buffer {
  const contentStream = "BT\n/F1 18 Tf\n72 720 Td\n(Sweep Synthetic PDF: Diffraction Basics) Tj\nET\n";
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "ascii")} >>\nstream\n${contentStream}endstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "ascii"));
    out += obj;
  }
  const xrefStart = Buffer.byteLength(out, "ascii");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(out, "ascii");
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
      const url = msg.location()?.url || "unknown";
      // Intentional 403 RBAC probes are not app runtime errors
      if (msg.text().includes("status of 403")) return;
      issues.push({ role, kind: "console.error", detail: `${msg.text()} (${url})` });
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

test.describe("Final Bug Sweep Dual-Stack Verification (#19, #21, #22, #23, #46)", () => {
  const spawnedProcs: ChildProcess[] = [];
  let tmpDir = "";

  test.beforeAll(async () => {
    const needTeacherApi = !(await isHealthy(`${TEACHER_API_URL}/health`));
    const needStudentApi = !(await isHealthy(`${STUDENT_API_URL}/health`));
    const needTeacherWeb = !(await isHealthy(`${TEACHER_WEB_URL}/`));
    const needStudentWeb = !(await isHealthy(`${STUDENT_WEB_URL}/`));

    if (needTeacherApi || needStudentApi || needTeacherWeb || needStudentWeb) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stemsense-sweep-pw-"));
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

      // #19: Serve the EXACT SAME built .next directory on BOTH :3000 and :3001 with different BACKEND_URL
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

  test.afterAll(() => {
    while (spawnedProcs.length > 0) {
      killProcTree(spawnedProcs.pop() ?? null);
    }
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Windows file locks may linger briefly after taskkill
      }
    }
  });

  test("verifies #19 runtime proxy, #46 RBAC, #21 live custom timed quiz, #22 PDF sync, #23 reader doubts", async ({
    browser,
  }) => {
    test.setTimeout(240_000);

    const teacherCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const studentCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const teacher = await teacherCtx.newPage();
    const student = await studentCtx.newPage();
    teacher.setDefaultTimeout(20_000);
    student.setDefaultTimeout(20_000);
    const issues: FatalIssue[] = [];
    attachListeners(teacher, "teacher", issues);
    attachListeners(student, "student", issues);

    let capturedRoomToken = "";
    teacher.on("response", async (res) => {
      if (res.url().includes("/api/rooms") && res.request().method() === "POST" && res.status() < 300) {
        try {
          const data = (await res.json()) as { teacher_token?: string };
          if (data.teacher_token) capturedRoomToken = data.teacher_token;
        } catch {
          // ignore non-json
        }
      }
    });

    try {
      // =========================================================================
      // #19: Runtime :3001 -> :8001 proxy works dynamically (same .next build!)
      // =========================================================================
      const ed3000 = await fetch(`${TEACHER_WEB_URL}/api/v1/edition`).then((r) => r.json());
      const ed3001 = await fetch(`${STUDENT_WEB_URL}/api/v1/edition`).then((r) => r.json());
      expect(ed3000.db_ready).toBe(true);
      expect(ed3001.db_ready).toBe(true);

      const classRes = await fetch(`${TEACHER_WEB_URL}/api/v1/classes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Sweep Dual Class", subject: "Physics", teacher_name: "Dr. Sweep" }),
      });
      expect(classRes.status).toBe(201);
      const cls = (await classRes.json()) as { id: string; code: string };

      const list3000 = await fetch(`${TEACHER_WEB_URL}/api/v1/classes`).then((r) => r.json());
      expect((list3000.classes as Array<{ id: string }>).some((c) => c.id === cls.id)).toBe(true);

      // Distinct-backend verification: :3001 middleware forwards X-STEMSense-Forwarded-Host: :3001 (Bug #1 -> 403 on teacher routes),
      // and Student backend :8001 itself is isolated from Teacher backend :8000.
      const list3001ViaProxy = await fetch(`${STUDENT_WEB_URL}/api/v1/classes`);
      expect(list3001ViaProxy.status).toBe(403);
      const list8001Direct = await fetch(`${STUDENT_API_URL}/api/v1/classes`).then((r) => r.json());
      expect((list8001Direct.classes as Array<{ id: string }>).some((c) => c.id === cls.id)).toBe(false);

      const studentId = `stu-sweep-${Date.now()}`;
      const studentName = "Sweep Student";
      const joinRes = await fetch(`${TEACHER_API_URL}/api/v1/classes/by-code/${cls.code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: STUDENT_WEB_URL },
        body: JSON.stringify({ student_id: studentId, student_name: studentName }),
      });
      expect(joinRes.status).toBe(200);

      // =========================================================================
      // #46: Student origin :3001 gets 403 on Teacher-only endpoints, 200 on own classes
      // =========================================================================
      const sOrigin = { Origin: STUDENT_WEB_URL };
      expect((await fetch(`${TEACHER_API_URL}/api/v1/classes`, { headers: sOrigin })).status).toBe(403);
      expect(
        (await fetch(`${TEACHER_API_URL}/api/v1/classes/${cls.id}`, { method: "DELETE", headers: sOrigin })).status,
      ).toBe(403);
      expect(
        (await fetch(`${TEACHER_API_URL}/api/v1/classes/${cls.id}/gradebook.csv`, { headers: sOrigin })).status,
      ).toBe(403);
      const stuClassesRes = await fetch(`${TEACHER_API_URL}/api/v1/students/${studentId}/classes`, {
        headers: sOrigin,
      });
      expect(stuClassesRes.status).toBe(200);
      const stuClassesJson = (await stuClassesRes.json()) as { classes: Array<{ id: string }> };
      expect(stuClassesJson.classes.some((c) => c.id === cls.id)).toBe(true);

      // =========================================================================
      // #21: Teacher pushes multi-question Custom Timed Quiz live -> Student sees ALL Qs + timer -> Gradebook
      // =========================================================================
      const quizTitle = `Live Timed Sweep ${Date.now()}`;
      const quizRes = await fetch(`${TEACHER_WEB_URL}/api/v1/classes/${cls.id}/quizzes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: quizTitle,
          time_limit_sec: 120,
          is_published: true,
          questions: [
            { question: "Unit of wavelength?", options: ["Meter", "Hertz"], correct_index: 0, points: 1 },
            { question: "Fringe width when lambda doubles?", options: ["Halves", "Doubles"], correct_index: 1, points: 1 },
          ],
        }),
      });
      expect(quizRes.status).toBe(201);

      await student.addInitScript(
        ({ sid, sname, serverUrl }) => {
          window.localStorage.setItem("stemsense.client_uuid.v1", sid);
          window.localStorage.setItem("stemsense.display_name.v1", sname);
          window.localStorage.setItem("stemsense.teacher_server_url.v1", serverUrl);
        },
        { sid: studentId, sname: studentName, serverUrl: TEACHER_API_URL },
      );

      await teacher.goto(`${TEACHER_WEB_URL}/?edition=teacher`, { waitUntil: "domcontentloaded" });
      await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible();
      const classCard = teacher.locator("article", { hasText: cls.code }).first();
      await expect(classCard).toBeVisible();
      await classCard.getByRole("button", { name: /Launch Live Class/i }).click();

      const startModal = teacher.getByRole("dialog", { name: /Start Live Class/i });
      if ((await startModal.count()) > 0 && (await startModal.isVisible())) {
        await startModal.getByRole("button", { name: /Start Class & Open Textbook/i }).click();
      }
      const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');
      await expect(meetBar).toBeVisible();
      const barText = (await meetBar.textContent()) || "";
      const roomMatch = barText.match(/Room (\d{4})/);
      expect(roomMatch).not.toBeNull();
      const roomCode = roomMatch![1];
      await expect.poll(() => capturedRoomToken.length, { timeout: 10_000 }).toBeGreaterThan(0);

      await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
      await expect(student.locator("#student-class-code")).toBeVisible();
      const serverToggle = student.getByRole("button", { name: /Teacher Server Address/i });
      await serverToggle.click();
      await student.locator("#student-server-url").fill(TEACHER_API_URL);
      await student.locator("#student-class-code").fill(cls.code);
      await student.locator("#student-display-name").fill(studentName);
      await student.getByRole("button", { name: /^Join Class$/i }).click();
      await expect(student.locator('section[aria-label^="Classroom Sync status"]')).toContainText(`Room ${roomCode}`);

      // Navigate back to Teacher Dashboard (live room remains active) and click real "Push Live" button
      await teacher.getByRole("button", { name: /Back to Dashboard/i }).click();
      await teacher.getByRole("button", { name: /Assignments & Quizzes/i }).click();
      await teacher.locator("#quiz-class-select").selectOption(cls.id);
      const qCard = teacher.locator("article", { hasText: quizTitle }).first();
      await expect(qCard).toBeVisible();
      await qCard.getByRole("button", { name: /^Push Live$/i }).click();

      // Student MUST see ALL questions + countdown timer in QuizDialog
      const quizDialog = student.getByRole("dialog");
      await expect(quizDialog).toContainText(/Unit of wavelength\?/i, { timeout: 15_000 });
      await expect(quizDialog).toContainText(/0[012]:\d{2}/);
      await assertZeroA11y(student, "Student Live Custom Timed Quiz Dialog");

      await quizDialog.getByRole("button", { name: /Meter/i }).click();
      await quizDialog.getByRole("button", { name: /Next Question/i }).click();
      await expect(quizDialog).toContainText(/Fringe width when lambda doubles\?/i);
      await quizDialog.getByRole("button", { name: /Doubles/i }).click();
      await quizDialog.getByRole("button", { name: /See Score/i }).click();
      await quizDialog.getByRole("button", { name: /Close/i }).first().click();

      // Confirm auto-graded score landed in Teacher Gradebook
      await expect
        .poll(
          async () => {
            const gbRes = await fetch(`${TEACHER_WEB_URL}/api/v1/classes/${cls.id}/gradebook`);
            const gbJson = (await gbRes.json()) as {
              submissions: Array<{ student_name: string; score: number | null }>;
            };
            return gbJson.submissions.some((s) => s.student_name === studentName && (s.score ?? 0) >= 2);
          },
          { timeout: 15_000 },
        )
        .toBe(true);

      // =========================================================================
      // #22: Teacher uploads a small synthetic PDF -> Student receives/renders synced snapshot
      // =========================================================================
      const pdfBytes = createTinyValidPdf();
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }), "sweep_synthetic.pdf");
      const upRes = await fetch(`${TEACHER_WEB_URL}/api/v1/sessions/upload`, { method: "POST", body: form });
      expect(upRes.status).toBe(200);
      const upJson = (await upRes.json()) as { session_id: string };
      expect(upJson.session_id).toBeTruthy();

      const customDocKey = `upload:${upJson.session_id}`;
      // Broadcast state_update + page_snapshot on Teacher WS using the real room token
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(
          `${TEACHER_API_URL.replace(/^http/, "ws")}/ws/rooms/${roomCode}?role=teacher&token=${encodeURIComponent(capturedRoomToken)}`,
        );
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("Teacher WS timed out sending PDF snapshot"));
        }, 10_000);
        ws.addEventListener("open", () => {
          ws.send(
            JSON.stringify({
              type: "sync_page_content",
              snapshot: {
                doc_id: customDocKey,
                page_number: 1,
                title: "Sweep Synthetic PDF",
                blocks: [
                  {
                    block_id: "b1",
                    block_type: "paragraph",
                    text_en: "Sweep Synthetic PDF: Diffraction Basics",
                    text_hi: "डिफ्रैक्शन की मूल बातें",
                  },
                ],
                narrations: {},
              },
            }),
          );
          ws.send(
            JSON.stringify({
              type: "sync_state",
              state: {
                doc_id: customDocKey,
                page: 1,
                active_block_id: "b1",
                active_block_text: "Sweep Synthetic PDF: Diffraction Basics",
                active_figure_id: null,
              },
            }),
          );
          setTimeout(() => {
            clearTimeout(timer);
            ws.close();
            resolve();
          }, 500);
        });
        ws.addEventListener("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      await expect(student.getByText(/Sweep Synthetic PDF: Diffraction Basics/i).first()).toBeVisible({
        timeout: 15_000,
      });

      // =========================================================================
      // #23: Student opens Self-Study Reader AsyncDoubtDialog -> fetches /api/v1/students/{id}/classes from :8000
      // =========================================================================
      let fetchedStudentClassesFromTeacher = false;
      student.on("request", (req) => {
        if (req.url().startsWith(TEACHER_API_URL) && req.url().includes(`/api/v1/students/${studentId}/classes`)) {
          fetchedStudentClassesFromTeacher = true;
        }
      });

      await student.keyboard.press("4");
      const askDialog = student.getByRole("dialog");
      await expect(askDialog).toBeVisible();
      const askInput = askDialog.locator("input, textarea").first();
      await askInput.fill("What is diffraction?");
      await askInput.press("Enter");
      const escalateBtn = askDialog.getByRole("button", { name: /Still unclear\? Raise Doubt to Teacher/i });
      await expect(escalateBtn).toBeVisible({ timeout: 20_000 });
      await escalateBtn.click();

      // Also verify AsyncDoubtDialog directly in Self-Study mode via Home -> My Doubts -> Ask Teacher
      await askDialog.getByRole("button", { name: /Close/i }).first().click();
      await student.locator('section[aria-label^="Classroom Sync status"]').getByRole("button", { name: /Leave Room/i }).click();
      await expect(student.locator('section[aria-label^="Classroom Sync status"]')).toBeHidden({ timeout: 10_000 });
      await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
      await expect(student.getByRole("button", { name: /My Doubts/i })).toBeVisible({ timeout: 20_000 });
      await student.getByRole("button", { name: /My Doubts/i }).click();
      await student.getByRole("button", { name: /Ask Teacher/i }).click();
      const doubtDlg = student.getByRole("dialog", { name: /Send Doubt to Teacher/i });
      await expect(doubtDlg).toBeVisible();
      await expect.poll(() => fetchedStudentClassesFromTeacher, { timeout: 10_000 }).toBe(true);
      await expect(doubtDlg.locator("#doubt-class-select")).toContainText("Sweep Dual Class");
      await assertZeroA11y(student, "Student AsyncDoubtDialog");
      await doubtDlg.getByRole("button", { name: /Close|Cancel/i }).first().click();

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
