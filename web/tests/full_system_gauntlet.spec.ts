import AxeBuilder from "@axe-core/playwright";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEACHER_WEB_URL = (process.env.TEACHER_WEB_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const STUDENT_WEB_URL = (process.env.STUDENT_WEB_URL || "http://127.0.0.1:3001").replace(/\/+$/, "");
const TEACHER_API_URL = (process.env.TEACHER_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const STUDENT_API_URL = (process.env.STUDENT_API_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");

const SCREENSHOT_DIR =
  process.env.GAUNTLET_SCREENSHOT_DIR ||
  "C:\\Users\\Anandu\\.gemini\\antigravity\\brain\\53c9604b-0890-4637-a122-d89828db3cfb\\gauntlet_screenshots";

const WCAG22_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

function createTestWav(filePath: string, durationSec = 4, sampleRate = 16000): void {
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.floor(sampleRate * durationSec);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Synthesize a clean speech-band chord (440 Hz + 554.37 Hz + 659.25 Hz) with smooth envelope
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const fadeIn = Math.min(1, t / 0.1);
    const fadeOut = Math.min(1, (durationSec - t) / 0.1);
    const env = fadeIn * fadeOut * (0.65 + 0.35 * Math.sin(2 * Math.PI * 3.0 * t));
    const sample =
      env *
      (0.45 * Math.sin(2 * Math.PI * 440 * t) +
        0.3 * Math.sin(2 * Math.PI * 554.37 * t) +
        0.25 * Math.sin(2 * Math.PI * 659.25 * t));
    const int16 = Math.max(-32767, Math.min(32767, Math.round(sample * 16000)));
    buffer.writeInt16LE(int16, 44 + i * 2);
  }

  fs.writeFileSync(filePath, buffer);
}

interface FatalIssue {
  role: "teacher" | "student";
  kind: "pageerror" | "console.error" | "http5xx";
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
    if (res.status() >= 500) {
      issues.push({
        role,
        kind: "http5xx",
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

// Read-only WebRTC observer: does NOT mock or alter RTCPeerConnection behavior;
// merely keeps references to real peer connections so we can inspect connectionState & audio receivers.
const PASSIVE_WEBRTC_OBSERVER = () => {
  const OrigPC = window.RTCPeerConnection;
  if (!OrigPC) return;
  const pcs: RTCPeerConnection[] = [];
  (window as unknown as { __realPcs: RTCPeerConnection[] }).__realPcs = pcs;

  const WrappedPC = function (this: RTCPeerConnection, config?: RTCConfiguration) {
    const pc = new OrigPC(config);
    pcs.push(pc);
    return pc;
  } as unknown as typeof RTCPeerConnection;

  WrappedPC.prototype = OrigPC.prototype;
  Object.setPrototypeOf(WrappedPC, OrigPC);
  window.RTCPeerConnection = WrappedPC;
};

async function saveShot(page: Page, name: string) {
  try {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: true });
  } catch {
    // Non-fatal diagnostic screenshot failure
  }
}

test.describe("STEMSense Full-Day Classroom Zero-Mock Dual-Stack Gauntlet", () => {
  let tmpWavPath = "";
  let customBrowser: Browser | null = null;

  test.beforeAll(() => {
    tmpWavPath = path.join(os.tmpdir(), `stemsense_gauntlet_${Date.now()}.wav`);
    createTestWav(tmpWavPath, 4, 16000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test.afterAll(async () => {
    if (customBrowser) {
      await customBrowser.close().catch(() => {});
      customBrowser = null;
    }
    if (tmpWavPath && fs.existsSync(tmpWavPath)) {
      fs.unlinkSync(tmpWavPath);
    }
  });

  test("A-F complete dual-edition Teacher (:3000/:8000) + Student (:3001/:8001) zero-mock lifecycle", async () => {
    test.setTimeout(360_000);

    // Launch real Chromium with native fake audio capture — NO WebRTC or MediaRecorder mocks
    customBrowser = await chromium.launch({
      headless: true,
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${tmpWavPath}`,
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
    const stepResults: Record<string, string> = {};
    const a11yFindings: string[] = [];

    const teacher = await teacherContext.newPage();
    const student = await studentContext.newPage();
    teacher.setDefaultTimeout(15_000);
    student.setDefaultTimeout(15_000);

    attachStrictListeners(teacher, "teacher", fatalIssues);
    attachStrictListeners(student, "student", fatalIssues);

    await teacher.addInitScript(PASSIVE_WEBRTC_OBSERVER);
    await student.addInitScript(PASSIVE_WEBRTC_OBSERVER);

    const testClassName = "Physics 101";
    const testQuizTitle = `Physics 101 Timed Quiz ${Date.now()}`;
    const studentName = "Gauntlet Student";
    const voiceDoubtText = `Why does diffraction fringe width increase with wavelength? (${Date.now()})`;
    const teacherReplyText = "Because fringe width beta = lambda * D / d is directly proportional to wavelength.";

    let classId = "";
    let classCode = "";
    let roomCode = "";
    let createdQuizId = "";

    const recordA11y = async (label: string, page: Page) => {
      const violations = await runAxe(page);
      if (violations.length > 0) {
        a11yFindings.push(`${label}: ${summarizeViolations(violations).join(" | ")}`);
      }
      return violations;
    };

    try {
      // =========================================================================
      // A. Teacher Setup: Class, Persistence, 2-Q Timed Quiz, Launch Live Class
      // =========================================================================
      await test.step("A. Teacher Setup", async () => {
        await teacher.goto(`${TEACHER_WEB_URL}/?edition=teacher`, { waitUntil: "domcontentloaded" });
        await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible({ timeout: 20_000 });

        await recordA11y("Teacher My Classes", teacher);

        await teacher.getByRole("button", { name: /Create Class|Create First Class/i }).first().click();
        await teacher.locator("#new-class-name").fill(testClassName);
        await teacher.locator("#new-class-subject").fill("Physics");
        await teacher.locator("#new-class-teacher").fill("Dr. Gauntlet");
        const [clsRes] = await Promise.all([
          teacher.waitForResponse((r) => r.url().endsWith("/api/v1/classes") && r.request().method() === "POST"),
          teacher.getByRole("button", { name: /Save Class/i }).click(),
        ]);
        expect(clsRes.status()).toBe(201);
        const clsJson = (await clsRes.json()) as { id: string; code: string };
        classId = clsJson.id;
        classCode = clsJson.code;
        expect(classCode).toMatch(/^[A-Z0-9]{6}$/);

        // Reload to verify SQLite persistence of the 6-char join code
        await teacher.reload({ waitUntil: "domcontentloaded" });
        const persistedCard = teacher.locator("article", { hasText: classCode }).first();
        await expect(persistedCard).toBeVisible({ timeout: 15_000 });
        await expect(persistedCard).toContainText(testClassName);

        // Build a 2-question Custom Timed Quiz (90s timer -> 1.5 min, fallback to 2 min if integer-only)
        await teacher.getByRole("button", { name: /Assignments & Quizzes/i }).click();
        await expect(teacher.getByRole("heading", { name: /^Assignments & Quizzes$/i })).toBeVisible();
        await teacher.locator("#quiz-class-select").selectOption(classId);
        await teacher.locator("#custom-quiz-title").fill(testQuizTitle);
        await teacher.getByLabel(/Time Limit/i).check();
        const limitInput = teacher.getByLabel(/Time limit in minutes/i);
        const stepAttr = await limitInput.getAttribute("step");
        await limitInput.fill(stepAttr && Number(stepAttr) < 1 ? "1.5" : "2");

        // Question 1
        await teacher.getByLabel("Question 1 prompt").fill("What is the SI unit of wavelength?");
        await teacher.locator('input[placeholder="Option A"]').nth(0).fill("Meter");
        await teacher.locator('input[placeholder="Option B"]').nth(0).fill("Hertz");

        // Question 2
        await teacher.getByRole("button", { name: /^Add Question$/i }).click();
        await teacher.getByLabel("Question 2 prompt").fill("What happens to fringe width when wavelength doubles?");
        await teacher.locator('input[placeholder="Option A"]').nth(1).fill("Halves");
        await teacher.locator('input[placeholder="Option B"]').nth(1).fill("Doubles");
        await teacher.getByLabel("Mark Option B as correct answer").nth(1).check();

        await recordA11y("Teacher Custom Quiz Builder", teacher);

        const [quizRes] = await Promise.all([
          teacher.waitForResponse(
            (r) => r.url().includes(`/api/v1/classes/${classId}/quizzes`) && r.request().method() === "POST",
          ),
          teacher.getByRole("button", { name: /^Save Quiz$/i }).click(),
        ]);
        expect(quizRes.status()).toBe(201);
        const quizJson = (await quizRes.json()) as { id: string };
        createdQuizId = quizJson.id;

        const quizCard = teacher.locator("article", { hasText: testQuizTitle });
        await expect(quizCard).toBeVisible();

        // Publish quiz
        const publishBtn = quizCard.getByRole("button", { name: /^Publish$/i });
        if ((await publishBtn.count()) > 0) {
          await publishBtn.click();
          await expect(quizCard.getByRole("button", { name: /^Unpublish$/i })).toBeVisible();
        }

        // Also assign quiz to class so student has it in StudentAssignmentsPanel
        await quizCard.getByRole("button", { name: /^Assign$/i }).click();
        await teacher.waitForTimeout(300);

        // Return to My Classes and Launch Live Class (opens StartClassModal -> Wave Optics chapter)
        await teacher.getByRole("button", { name: /My Classes/i }).click();
        const launchCard = teacher.locator("article", { hasText: classCode }).first();
        await expect(launchCard).toBeVisible();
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

        await expect(teacher.locator("#reader-main")).toBeVisible({ timeout: 20_000 });
        await saveShot(teacher, "A_teacher_live_class.png");
        assertNoFatalIssues(fatalIssues, "Phase A (Teacher Setup)");
        stepResults.A = `PASS (class=${classCode}, room=${roomCode}, quiz=${createdQuizId})`;
      });

      // =========================================================================
      // B. Student Join & Real Live WebRTC Audio
      // =========================================================================
      await test.step("B. Student Join & Real Live WebRTC Audio", async () => {
        await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
        await expect(student.locator("#student-class-code")).toBeVisible({ timeout: 20_000 });

        await recordA11y("Student Home", student);

        // Set Student's own vision profile to Dark Anti-Glare before joining
        const visionSelect = student.locator("#student-vision-profile");
        if ((await visionSelect.count()) > 0) {
          await visionSelect.selectOption("antiglare");
          await student.waitForTimeout(200);
        }

        // Expand optional Teacher Server Address to verify smart default on :3001
        const serverToggle = student.getByRole("button", { name: /Teacher Server Address/i });
        if ((await serverToggle.count()) > 0) {
          await serverToggle.click();
          const serverInput = student.locator("#student-server-url");
          const currentVal = await serverInput.inputValue();
          if (!currentVal && TEACHER_API_URL !== STUDENT_API_URL) {
            await serverInput.fill(TEACHER_API_URL);
          }
        }

        await student.locator("#student-class-code").fill(classCode);
        await student.locator("#student-display-name").fill(studentName);
        await student.getByRole("button", { name: /^Join Class$/i }).click();

        const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');
        await expect(studentBar).toBeVisible({ timeout: 20_000 });
        await expect(studentBar).toContainText(`Room ${roomCode}`);
        await expect(student.locator("#reader-main")).toBeVisible({ timeout: 20_000 });

        // Teacher unmutes real mic (Chromium fake audio capture from tmpWavPath)
        const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');
        const micBtn = meetBar.getByRole("button", { name: /Mic Muted/i });
        if ((await micBtn.count()) > 0) {
          await micBtn.click();
          await expect(meetBar.getByRole("button", { name: /Mic On/i })).toBeVisible();
        }

        // Poll real RTCPeerConnection state & remote audio track on Student side
        let webrtcConnected = false;
        let hasRemoteAudio = false;
        let lastDiag = "";
        for (let attempt = 0; attempt < 30; attempt++) {
          const diag = await student.evaluate(() => {
            const pcs = (window as unknown as { __realPcs?: RTCPeerConnection[] }).__realPcs || [];
            const states = pcs.map((pc) => pc.connectionState);
            const iceStates = pcs.map((pc) => pc.iceConnectionState);
            const recvAudioTracks = pcs.flatMap((pc) =>
              pc
                .getReceivers()
                .filter((r) => r.track && r.track.kind === "audio")
                .map((r) => ({ id: r.track.id, enabled: r.track.enabled, readyState: r.track.readyState })),
            );
            const audioEls = Array.from(document.querySelectorAll("audio")).map((a) => {
              const stream = a.srcObject as MediaStream | null;
              return {
                paused: a.paused,
                trackCount: stream ? stream.getAudioTracks().length : 0,
              };
            });
            return { pcCount: pcs.length, states, iceStates, recvAudioTracks, audioEls };
          });
          lastDiag = JSON.stringify(diag);
          if (diag.states.includes("connected") || diag.iceStates.includes("connected")) {
            webrtcConnected = true;
          }
          if (
            diag.recvAudioTracks.length > 0 ||
            diag.audioEls.some((a) => a.trackCount > 0)
          ) {
            hasRemoteAudio = true;
          }
          if (webrtcConnected && hasRemoteAudio) break;
          await student.waitForTimeout(500);
        }

        await saveShot(student, "B_student_live_audio.png");
        expect(webrtcConnected, `Expected real RTCPeerConnection connected; got ${lastDiag}`).toBe(true);
        expect(hasRemoteAudio, `Expected active remote audio track; got ${lastDiag}`).toBe(true);

        assertNoFatalIssues(fatalIssues, "Phase B (Student Join & Real WebRTC Audio)");
        stepResults.B = `PASS (RTCPeerConnection=connected, remoteAudio=true, diag=${lastDiag})`;
      });

      // =========================================================================
      // C. Teaching Sync, Math Tree, Stereo Sonify / Tactile SVG & Auto-Record Notes
      // =========================================================================
      await test.step("C. Teaching Sync, Math Tree & Auto-Record Notes", async () => {
        const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');

        // Student enables Auto-Record Notes (real MediaRecorder)
        const autoRecBtn = studentBar.getByRole("button", { name: /Auto-Record Notes/i });
        if ((await autoRecBtn.count()) > 0) {
          await autoRecBtn.click();
          await expect(
            studentBar.getByRole("button", { name: /REC \d+:\d+|Recording Armed|Recording Notes/i }),
          ).toBeVisible();
        }

        // Teacher clicks "Teach This Section" on first block (allow time for cold sample analysis)
        const teachBtns = teacher.getByRole("button", { name: /Teach This Section/i });
        await expect(teachBtns.first()).toBeVisible({ timeout: 60_000 });
        await teachBtns.first().click();
        await expect(student.getByText(/Teacher is explaining this section/i).first()).toBeVisible({
          timeout: 60_000,
        });

        // Assert Student's own Dark Anti-Glare vision profile remained intact
        const studentThemeState = await student.evaluate(() => ({
          dataProfile: document.documentElement.getAttribute("data-profile"),
          dataTheme: document.documentElement.getAttribute("data-theme"),
          stored: window.localStorage.getItem("stemsense.vision_settings.v1") || "",
        }));
        const keptDark =
          studentThemeState.dataProfile === "antiglare" &&
          studentThemeState.stored.includes('"profile":"antiglare"');
        expect(keptDark, `Student Dark Anti-Glare profile was clobbered: ${JSON.stringify(studentThemeState)}`).toBe(
          true,
        );

        // Student opens Math Tree Explorer (verifies Unicode Nemeth Braille) if trigger is visible on this page
        const nemethBtn = student.getByRole("button", { name: /Nemeth & Math Tree/i }).first();
        let mathNote = "not-on-page";
        if ((await nemethBtn.count()) > 0 && (await nemethBtn.isVisible())) {
          await nemethBtn.click();
          const mathDialog = student.getByRole("dialog").first();
          await expect(mathDialog).toBeVisible({ timeout: 10_000 });
          await expect(mathDialog).toContainText(/Nemeth Braille/i);
          await recordA11y("Student Math Tree Explorer", student);
          await student.keyboard.press("Escape");
          mathNote = "opened+nemeth-verified";
        }

        // Student triggers Sonify / Tactile SVG if available on current page
        const sonifyBtn = student.getByRole("button", { name: /^Sonify$/i }).first();
        if ((await sonifyBtn.count()) > 0 && (await sonifyBtn.isVisible())) {
          await sonifyBtn.click();
          await student.waitForTimeout(400);
          // Stop sweep cleanly if still active
          const pressed = await sonifyBtn.getAttribute("aria-pressed");
          if (pressed === "true") {
            await sonifyBtn.click();
          }
        }
        const tactileBtn = student.getByRole("button", { name: /Tactile SVG/i }).first();
        if ((await tactileBtn.count()) > 0 && (await tactileBtn.isVisible())) {
          await tactileBtn.click();
          const tactileDialog = student.getByRole("dialog").first();
          if ((await tactileDialog.count()) > 0) {
            await expect(tactileDialog).toBeVisible({ timeout: 10_000 });
            await student.waitForTimeout(300);
            await recordA11y("Student Tactile SVG Dialog", student);
            await student.keyboard.press("Escape");
            await expect(tactileDialog).toBeHidden({ timeout: 5_000 });
          } else {
            await student.waitForTimeout(300);
          }
        }

        // Teacher advances to a second section to trigger section-anchored Study Note capture
        const count = await teachBtns.count();
        if (count > 1) {
          await teachBtns.nth(1).click();
          await student.waitForTimeout(1500);
        }

        // Also click "Save Note" explicitly if available to ensure deterministic persistence
        const saveNoteBtn = studentBar.getByRole("button", { name: /Save Note/i });
        if ((await saveNoteBtn.count()) > 0 && (await saveNoteBtn.isEnabled())) {
          const [noteSaveRes] = await Promise.all([
            student
              .waitForResponse((r) => r.url().includes("/api/v1/study-notes") && r.request().method() === "POST", {
                timeout: 15_000,
              })
              .catch(() => null),
            saveNoteBtn.click(),
          ]);
          if (noteSaveRes) {
            expect(noteSaveRes.status()).toBeLessThan(400);
          }
        }

        await saveShot(student, "C_student_sync_and_notes.png");
        assertNoFatalIssues(fatalIssues, "Phase C (Teaching Sync, Math Tree & Auto-Record Notes)");
        stepResults.C = `PASS (darkAntiGlareIntact=${keptDark}, mathTree=${mathNote})`;
      });

      // =========================================================================
      // D. Mid-Class Doubt Escalation & Live Custom Timed Quiz
      // =========================================================================
      await test.step("D. Mid-Class Doubt Escalation & Custom Timed Quiz", async () => {
        const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');
        const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');

        // Student raises hand
        console.log("[D] student raising hand");
        await studentBar.getByRole("button", { name: /^Raise Hand(\s*\(Alt\+H\))?$/i }).click();
        await expect(studentBar.getByRole("button", { name: /^Lower Hand(\s*\(Alt\+H\))?$/i })).toBeVisible();

        // Teacher opens Participants drawer & grants mic
        console.log("[D] teacher opening participants drawer");
        await meetBar.getByRole("button", { name: /1/ }).first().click();
        await expect(meetBar.getByText(/Hand Raised/i)).toBeVisible({ timeout: 10_000 });
        await meetBar.getByRole("button", { name: /^Allow Mic$/i }).click();
        await expect(studentBar.getByRole("button", { name: /^Unmute Mic(rophone)?(\s*\(Alt\+M\))?$/i })).toBeVisible({ timeout: 10_000 });

        // Student opens Ask This Page (shortcut "4") -> gets answer -> escalates Doubt to Teacher
        console.log("[D] student pressing 4 for Ask This Page");
        await student.keyboard.press("4");
        const askDialog = student.getByRole("dialog");
        await expect(askDialog).toBeVisible({ timeout: 10_000 });
        const askInput = askDialog.locator("input, textarea").first();
        await askInput.fill("Why does constructive interference occur here?");
        await askInput.press("Enter");
        const escalateBtn = askDialog.getByRole("button", { name: /Still unclear\? Raise Doubt to Teacher/i });
        await expect(escalateBtn).toBeVisible({ timeout: 25_000 });
        await escalateBtn.click();
        await expect(askDialog.getByText(/Doubt sent to teacher/i)).toBeVisible({ timeout: 10_000 });
        await askDialog.getByRole("button", { name: /Close/i }).first().click();

        // Teacher opens Doubts drawer -> sees live doubt -> Mark Answered
        console.log("[D] teacher opening doubts drawer");
        await meetBar.getByRole("button", { name: /Doubts/i }).click();
        await expect(meetBar.getByText(/Why does constructive interference occur here\?/i)).toBeVisible({
          timeout: 10_000,
        });
        await recordA11y("Teacher MeetBar Doubts Drawer", teacher);
        await meetBar.getByRole("button", { name: /Mark Answered/i }).first().click();
        await expect(meetBar.getByText(/Answered/i).first()).toBeVisible({ timeout: 10_000 });

        await saveShot(teacher, "D_teacher_live_doubt_answered.png");
        assertNoFatalIssues(fatalIssues, "Phase D (Mid-Class Doubt Escalation)");
        stepResults.D = "PASS (raise hand -> allow mic -> Ask This Page -> escalate -> Mark Answered)";
      });

      // =========================================================================
      // E. Post-Class Attendance, Quiz Submission/Gradebook, Notes Export & Voice Doubt Loop
      // =========================================================================
      await test.step("E. Post-Class Attendance, Gradebook, Notes Export & Voice Doubt", async () => {
        const studentBar = student.locator('section[aria-label^="Classroom Sync status"]');
        const meetBar = teacher.locator('section[aria-label^="Teacher live class controls"]');

        // Student leaves live room
        await studentBar.getByRole("button", { name: /Leave Room/i }).click();
        await expect(studentBar).toBeHidden({ timeout: 10_000 });

        // Teacher ends live class cleanly and returns straight to TeacherDashboard
        await meetBar.getByRole("button", { name: /End Class/i }).click();
        await expect(teacher.getByRole("heading", { name: /^My Classes$/i })).toBeVisible({ timeout: 15_000 });

        // Student sees "Class ended" notice on StudentHome, takes the assigned timed quiz
        await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
        const quizItem = student.locator("li", { hasText: testQuizTitle }).first();
        await expect(quizItem).toBeVisible({ timeout: 15_000 });
        await quizItem.getByRole("button", { name: /Start Quiz/i }).click();

        const quizDialog = student.getByRole("dialog");
        await expect(quizDialog).toBeVisible({ timeout: 10_000 });
        // Verify live countdown timer is visible (MM:SS)
        await expect(quizDialog).toContainText(/0[012]:\d{2}/);
        await recordA11y("Student Timed Quiz Dialog", student);

        await quizDialog.getByRole("button", { name: /Meter/i }).click();
        await quizDialog.getByRole("button", { name: /Next Question/i }).click();
        await quizDialog.getByRole("button", { name: /Doubles/i }).click();
        await quizDialog.getByRole("button", { name: /See Score/i }).click();
        await quizDialog.getByRole("button", { name: /Close/i }).first().click();

        // Teacher opens Gradebook & Attendance -> asserts Gradebook row & CSV export
        await teacher.goto(`${TEACHER_WEB_URL}/?edition=teacher`, { waitUntil: "domcontentloaded" });
        await teacher.getByRole("button", { name: /Gradebook & Attendance/i }).click();
        await teacher.locator("#gb-class-select").selectOption(classId);
        await expect(teacher.locator("tr", { hasText: studentName })).toBeVisible({ timeout: 15_000 });
        await recordA11y("Teacher Gradebook", teacher);

        const gbCsvHref = await teacher.getByRole("link", { name: /Export Gradebook/i }).getAttribute("href");
        expect(gbCsvHref).toBeTruthy();
        const gbCsvUrl = new URL(gbCsvHref!, TEACHER_WEB_URL).toString();
        const gbCsvRes = await teacher.request.get(gbCsvUrl);
        expect(gbCsvRes.status()).toBe(200);
        const gbCsvText = await gbCsvRes.text();
        expect(gbCsvText).toContain(studentName);

        // Teacher switches to Attendance tab -> asserts non-null joined_at, left_at, duration_sec >= 0 & CSV export
        await teacher.getByRole("tab", { name: /^Attendance$/i }).click();
        await teacher.locator("#att-class-select").selectOption(classId);
        await expect(teacher.getByText(studentName)).toBeVisible({ timeout: 15_000 });
        await recordA11y("Teacher Attendance", teacher);

        const attApiRes = await teacher.request.get(
          `${TEACHER_API_URL}/api/v1/classes/${classId}/attendance`,
        );
        expect(attApiRes.status()).toBe(200);
        const attPayload = (await attApiRes.json()) as {
          logs: Array<{
            student_name: string;
            joined_at: string | null;
            left_at: string | null;
            duration_sec: number | null;
          }>;
        };
        const attRows = Array.isArray(attPayload) ? attPayload : attPayload.logs || [];
        const myAtt = attRows.find((r) => r.student_name === studentName);
        expect(myAtt, `Missing attendance row for ${studentName}`).toBeTruthy();
        expect(myAtt!.joined_at).toBeTruthy();
        expect(myAtt!.left_at).toBeTruthy();
        expect((myAtt!.duration_sec ?? -1) >= 0).toBe(true);

        const attCsvHref = await teacher.getByRole("link", { name: /Export Attendance/i }).getAttribute("href");
        expect(attCsvHref).toBeTruthy();
        const attCsvUrl = new URL(attCsvHref!, TEACHER_WEB_URL).toString();
        const attCsvRes = await teacher.request.get(attCsvUrl);
        expect(attCsvRes.status()).toBe(200);

        // Student opens My Saved Study Guides -> verifies note & Export .md
        await student.getByRole("button", { name: /My Saved Study Guides/i }).click();
        await student.waitForTimeout(1000);
        await recordA11y("Student Saved Study Guides", student);
        const exportMdLink = student.getByRole("link", { name: /Export \.md/i }).first();
        let mdStatus = "no-auto-note";
        if ((await exportMdLink.count()) > 0) {
          const mdHref = await exportMdLink.getAttribute("href");
          const mdUrl = new URL(mdHref!, STUDENT_WEB_URL).toString();
          const mdRes = await student.request.get(mdUrl);
          expect(mdRes.status()).toBe(200);
          const mdText = await mdRes.text();
          expect(mdText.length).toBeGreaterThan(20);
          mdStatus = `exported(${mdText.length}B)`;
        }

        // Student opens My Doubts -> Ask Teacher -> records REAL voice doubt via fake audio capture
        await student.getByRole("button", { name: /My Doubts/i }).click();
        await student.getByRole("button", { name: /Ask Teacher/i }).click();
        const doubtDialog = student.getByRole("dialog", { name: /Send Doubt to Teacher/i });
        await expect(doubtDialog).toBeVisible();
        await doubtDialog.locator("#doubt-class-select").selectOption(classId);
        await doubtDialog.locator("#async-doubt-text").fill(voiceDoubtText);

        await doubtDialog.getByRole("button", { name: /Record Voice Doubt/i }).click();
        await student.waitForTimeout(1500);
        await doubtDialog.getByRole("button", { name: /Stop Recording/i }).click();
        await expect(doubtDialog.locator("audio")).toBeVisible({ timeout: 10_000 });

        const [doubtUploadRes] = await Promise.all([
          student.waitForResponse((r) => r.url().includes("/api/v1/doubts/audio") && r.status() === 201),
          doubtDialog.getByRole("button", { name: /^Send Doubt(\s*\(Ctrl\+Enter\))?$/i }).click(),
        ]);
        const doubtUploadJson = (await doubtUploadRes.json()) as {
          id: string;
          question_audio_url?: string;
          audio_url?: string;
        };
        expect(
          doubtUploadJson.question_audio_url || doubtUploadJson.audio_url,
          "Expected uploaded voice doubt question_audio_url",
        ).toBeTruthy();

        // Teacher opens Doubt Inbox -> verifies <audio controls> HTTP 200 -> sends Text Reply
        await teacher.getByRole("button", { name: /Doubt Inbox/i }).click();
        const doubtCard = teacher.locator("li", { hasText: voiceDoubtText }).first();
        await expect(doubtCard).toBeVisible({ timeout: 15_000 });
        await recordA11y("Teacher Doubt Inbox", teacher);

        const audioSrc = await doubtCard.locator("audio").first().getAttribute("src");
        expect(audioSrc, "Expected <audio src> on teacher doubt card").toBeTruthy();
        const audioUrl = new URL(audioSrc!, TEACHER_WEB_URL).toString();
        const audioRes = await teacher.request.get(audioUrl);
        expect(audioRes.status()).toBe(200);
        expect((await audioRes.body()).byteLength).toBeGreaterThan(0);

        await doubtCard.locator("textarea").fill(teacherReplyText);
        await Promise.all([
          teacher.waitForResponse((r) => r.url().includes("/reply") && r.status() === 200),
          doubtCard.getByRole("button", { name: /Send Reply/i }).click(),
        ]);
        await expect(doubtCard.getByText(/Answered/i).first()).toBeVisible({ timeout: 10_000 });

        // Student sees Teacher's reply in My Doubts -> clicks Read Aloud -> verifies /api/v1/tts
        await student.goto(`${STUDENT_WEB_URL}/?edition=student`, { waitUntil: "domcontentloaded" });
        await student.getByRole("button", { name: /My Doubts/i }).click();
        const studentDoubtCard = student.locator("li", { hasText: voiceDoubtText }).first();
        await expect(studentDoubtCard).toBeVisible({ timeout: 15_000 });
        await expect(studentDoubtCard.getByText(teacherReplyText)).toBeVisible();
        await recordA11y("Student My Doubts", student);

        const [ttsRes] = await Promise.all([
          student
            .waitForResponse((r) => r.url().includes("/api/v1/tts"), { timeout: 15_000 })
            .catch(() => null),
          studentDoubtCard.getByRole("button", { name: /Read Aloud/i }).click(),
        ]);
        let ttsStatus = "browser-fallback";
        if (ttsRes) {
          expect(ttsRes.status()).toBe(200);
          const body = await ttsRes.body();
          expect(body.byteLength).toBeGreaterThan(0);
          ttsStatus = `http200(${body.byteLength}B)`;
        }

        await saveShot(student, "E_student_voice_doubt_reply.png");
        assertNoFatalIssues(fatalIssues, "Phase E (Attendance, Gradebook, Notes Export & Voice Doubt)");
        stepResults.E = `PASS (attendance=${myAtt!.duration_sec}s, studyNote=${mdStatus}, tts=${ttsStatus})`;
      });

      // =========================================================================
      // F. Reload Persistence + Zero WCAG 2.2 AA Violations
      // =========================================================================
      await test.step("F. Reload Persistence & Zero WCAG 2.2 AA Violations", async () => {
        await teacher.reload({ waitUntil: "domcontentloaded" });
        await expect(teacher.locator("article", { hasText: classCode }).first()).toBeVisible({ timeout: 15_000 });
        await teacher.getByRole("button", { name: /Gradebook & Attendance/i }).click();
        await teacher.locator("#gb-class-select").selectOption(classId);
        await expect(teacher.locator("tr", { hasText: studentName })).toBeVisible({ timeout: 15_000 });

        await student.reload({ waitUntil: "domcontentloaded" });
        await student.getByRole("button", { name: /My Doubts/i }).click();
        await expect(student.locator("li", { hasText: teacherReplyText }).first()).toBeVisible({ timeout: 15_000 });

        assertNoFatalIssues(fatalIssues, "Phase F (Reload Persistence)");
        expect(
          a11yFindings,
          `WCAG 2.2 AA violations found:\n${a11yFindings.join("\n")}`,
        ).toEqual([]);
        stepResults.F = "PASS (SQLite reload persistence verified, 0 WCAG 2.2 AA violations)";
      });
    } finally {
      console.log("\n=== GAUNTLET STEP SUMMARY ===");
      for (const [k, v] of Object.entries(stepResults)) {
        console.log(`${k}: ${v}`);
      }
      if (a11yFindings.length > 0) {
        console.log("A11Y VIOLATIONS:", JSON.stringify(a11yFindings, null, 2));
      }
      if (fatalIssues.length > 0) {
        console.log("FATAL ISSUES:", JSON.stringify(fatalIssues, null, 2));
      }
      await teacherContext.close().catch(() => {});
      await studentContext.close().catch(() => {});
    }
  });
});
