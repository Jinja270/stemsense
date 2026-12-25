/**
 * Repeatable 1920x1080 pitch screenshot generator for STEMSense.
 *
 * Uses the Playwright installation inside `web/node_modules` against live
 * frontend (`http://127.0.0.1:3000`) and backend (`http://127.0.0.1:8000`).
 *
 * Usage:
 *   node scripts/capture_pitch_screenshots.mjs
 *
 * Outputs (in docs/screenshots/):
 *   01_library_hub.png
 *   02_wave_optics_reader_tour.png
 *   03_dc_circuits_fig1020_grounded.png
 *   04_math_tree_nemeth.png
 *   05_dyslexia_dark_profiles.png
 *   06_tactile_svg_braille.png
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT_DIR, "docs", "screenshots");

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(ROOT_DIR, "web", "node_modules", "playwright"));

const FRONTEND_URL = process.env.STEMSENSE_WEB_URL || "http://127.0.0.1:3000";
const BACKEND_URL = process.env.STEMSENSE_API_URL || "http://127.0.0.1:8000";
const VIEWPORT = { width: 1920, height: 1080 };
const DEVICE_SCALE_FACTOR = Number(process.env.SHOT_DPR || "1");
const VISION_STORAGE_KEY = "stemsense.vision_settings.v1";

const PROFILES = {
  standard: {
    profile: "standard",
    theme: "paper",
    fontScale: 100,
    invertDiagrams: false,
    singleColumn: false,
    lensStyle: "glass",
    reducedMotion: true,
    wideSpacing: false,
    steadyAnchors: false,
    screenReaderMode: false,
  },
  antiglare: {
    profile: "antiglare",
    theme: "contrast",
    fontScale: 112.5,
    invertDiagrams: true,
    singleColumn: false,
    lensStyle: "band",
    reducedMotion: true,
    wideSpacing: false,
    steadyAnchors: true,
    screenReaderMode: false,
  },
  dyslexia: {
    profile: "dyslexia",
    theme: "paper",
    fontScale: 112.5,
    invertDiagrams: false,
    singleColumn: true,
    lensStyle: "band",
    reducedMotion: true,
    wideSpacing: true,
    steadyAnchors: true,
    screenReaderMode: false,
  },
};

function log(msg) {
  process.stdout.write(`[capture] ${msg}\n`);
}

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastErr?.message || lastErr}`);
}

async function waitForReaderSettled(page, timeoutMs = 90000) {
  await page.waitForSelector("#reader-main", { timeout: 20000 });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const bodyText = document.body.innerText || "";
      const hasBlocks =
        document.querySelectorAll(
          '[data-block-id], article section, main button[aria-label*="diagram" i], main .katex',
        ).length > 0;
      const busyText =
        /Analyzing page|Preparing page|Extracting layout|Streaming page|Running DocLayout|Reading page with AI/i.test(
          bodyText,
        );
      const errorText = /429|Too Many Requests|Failed to analyze|Could not open/i.test(
        bodyText,
      );
      return { hasBlocks, busyText, errorText, snippet: bodyText.slice(0, 320) };
    });
    if (!state.busyText && state.hasBlocks) {
      await page.waitForTimeout(1000);
      return state;
    }
    if (!state.busyText && state.errorText) {
      await page.waitForTimeout(500);
      return state;
    }
    await page.waitForTimeout(500);
  }
  return page.evaluate(() => ({
    hasBlocks: false,
    busyText: false,
    errorText: false,
    timedOut: true,
    snippet: (document.body.innerText || "").slice(0, 320),
  }));
}

async function stopActiveAudio(page) {
  const stopBtn = page.locator("footer").getByRole("button", { name: /^Stop$/i }).first();
  if ((await stopBtn.count()) > 0 && (await stopBtn.isVisible().catch(() => false))) {
    await stopBtn.click().catch(() => {});
    await page.waitForTimeout(300);
  }
  // Wait briefly if the Play button still says Loading...
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const footerText = await page.locator("footer").innerText().catch(() => "");
    if (!/Loading/i.test(footerText)) break;
    await page.waitForTimeout(350);
  }
}

async function setDiagramInvert(page, shouldInvert) {
  const invertBtn = page.locator("aside").first().getByRole("button", { name: /Invert/i }).first();
  if ((await invertBtn.count()) > 0 && (await invertBtn.isVisible().catch(() => false))) {
    const pressed = await invertBtn.getAttribute("aria-pressed");
    if (shouldInvert && pressed !== "true") {
      await invertBtn.click();
      await page.waitForTimeout(200);
    } else if (!shouldInvert && pressed === "true") {
      await invertBtn.click();
      await page.waitForTimeout(200);
    }
  }
}

async function jumpToBookPage(page, pageNum) {
  const input = page
    .locator('form[aria-label="Book page navigation"] input[type="number"]')
    .first();
  if ((await input.count()) > 0 && (await input.isVisible().catch(() => false))) {
    await input.fill(String(pageNum));
    await input.press("Enter");
    await page.waitForTimeout(700);
    return waitForReaderSettled(page, 90000);
  }
  const pageBtn = page
    .getByRole("button", { name: new RegExp(`P${pageNum}\\s*—\\s*Page ${pageNum}`, "i") })
    .first();
  if ((await pageBtn.count()) > 0 && (await pageBtn.isVisible().catch(() => false))) {
    await pageBtn.click();
    await page.waitForTimeout(700);
    return waitForReaderSettled(page, 90000);
  }
  return null;
}

async function openSampleCardFromLibrary(page, cardRegex) {
  await page.goto(FRONTEND_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("main", { timeout: 20000 });
  await page.waitForSelector('button:has-text("DC Circuits")', { timeout: 15000 });
  await page.waitForTimeout(600);
  const card = page.getByRole("button", { name: cardRegex }).first();
  await card.waitFor({ state: "visible", timeout: 15000 });
  await card.click();
  await page.waitForTimeout(600);
  return waitForReaderSettled(page, 90000);
}

async function waitForImagesLoaded(page) {
  await page.evaluate(async () => {
    const imgs = Array.from(document.querySelectorAll("img"));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise((res) => {
          img.addEventListener("load", res, { once: true });
          img.addEventListener("error", res, { once: true });
          setTimeout(res, 5000);
        });
      }),
    );
  });
}

async function saveShot(page, filename, note) {
  await waitForImagesLoaded(page);
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(300);
  const target = path.join(OUT_DIR, filename);
  await page.screenshot({ path: target, fullPage: false, animations: "disabled" });
  const stat = fs.statSync(target);
  log(`Saved ${filename} (${(stat.size / 1024).toFixed(1)} KB) — ${note}`);
  return { filename, bytes: stat.size, note };
}

async function selectBestDiagramAndTour(page, preferRegex) {
  const inspector = page.locator("aside").first();
  if ((await inspector.count()) > 0 && (await inspector.isVisible().catch(() => false))) {
    if (preferRegex) {
      const preferred = page.getByRole("button", { name: preferRegex }).first();
      if ((await preferred.count()) > 0 && (await preferred.isVisible().catch(() => false))) {
        await preferred.click();
        await page.waitForTimeout(350);
      }
    }
    const diagBtn = inspector
      .getByRole("button", { name: /Fig|Figure|Diagram|Wave|Circuit|Junction|Plot/i })
      .first();
    if ((await diagBtn.count()) > 0 && (await diagBtn.isVisible().catch(() => false))) {
      await diagBtn.click();
      await page.waitForTimeout(250);
    }
  }
}

async function findPageMatching(page, preferredPages, contentRegex) {
  let lastState = null;
  for (const p of preferredPages) {
    const st = await jumpToBookPage(page, p);
    lastState = st;
    const text = await page.evaluate(() => document.body.innerText || "");
    if (contentRegex.test(text)) {
      return { pageNumber: p, matched: true, state: st, text };
    }
  }
  const text = await page.evaluate(() => document.body.innerText || "");
  return { pageNumber: preferredPages[0], matched: false, state: lastState, text };
}

async function makeContext(browser, profileName) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE_FACTOR,
    reducedMotion: "reduce",
  });
  await context.addInitScript(
    ({ key, settings }) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(settings));
      } catch {
        // ignore storage restrictions
      }
    },
    { key: VISION_STORAGE_KEY, settings: PROFILES[profileName] },
  );
  return context;
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  log(`Checking backend ${BACKEND_URL}/health and frontend ${FRONTEND_URL} ...`);
  await waitForHttp(`${BACKEND_URL}/health`, 25000);
  await waitForHttp(FRONTEND_URL, 25000);

  const browser = await chromium.launch({ headless: true });
  const results = [];
  const consoleErrors = [];
  const networkWarnings = [];

  const attachListeners = (page) => {
    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) {
        networkWarnings.push(`${res.status()} ${res.url()}`);
      }
    });
  };

  try {
    // --- Standard (Paper) context: Shots 1, 2, 3, 4, 6 ---
    const stdCtx = await makeContext(browser, "standard");
    const page = await stdCtx.newPage();
    attachListeners(page);

    // 1. Library Hub (all 6 OpenStax STEM chapters)
    log("1/6 Capturing 01_library_hub.png ...");
    await page.goto(FRONTEND_URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("main", { timeout: 20000 });
    await page.waitForSelector('button:has-text("DNA Replication")', { timeout: 15000 });
    await page.waitForTimeout(900);
    await page.evaluate(() => window.scrollTo(0, 0));
    results.push(await saveShot(page, "01_library_hub.png", "Library Hub with all 6 OpenStax STEM chapters"));

    // 2. Wave Optics Reader + Verified Tier 3 Guided Tour
    log("2/6 Capturing 02_wave_optics_reader_tour.png ...");
    const waveState = await openSampleCardFromLibrary(page, /Wave Optics:\s*Interference/i);
    if (waveState?.errorText) {
      log(`WARN: Wave Optics initial state flagged error text.`);
    }
    const waveHit = await findPageMatching(page, [3, 4, 2, 1], /Figure\s*3\.4|Fig\.\s*3\.4|Figure\s*10\.1|Huygens|wavelet/i);
    const waveDiagLabel = await page.evaluate(() => {
      const h = document.querySelector("aside")?.innerText || "";
      return h.split("\n").slice(0, 5).join(" | ");
    });
    log(`Wave Optics p=${waveHit.pageNumber} matched=${waveHit.matched} aside="${waveDiagLabel}"`);
    await selectBestDiagramAndTour(page, /3\.4|10\.1|interference|huygens|wave/i);
    await setDiagramInvert(page, false);
    await stopActiveAudio(page);
    await page.waitForTimeout(500);
    results.push(
      await saveShot(
        page,
        "02_wave_optics_reader_tour.png",
        `Wave Optics p${waveHit.pageNumber} (${waveDiagLabel.slice(0, 60)}) + Verified Tier 3 Guided Tour`,
      ),
    );

    // 4. Interactive Math Tree Explorer + Nemeth Braille strip
    log("4/6 Capturing 04_math_tree_nemeth.png ...");
    let exploreBtn = page.getByRole("button", { name: /Explore Math/i }).first();
    if (!(await exploreBtn.isVisible().catch(() => false))) {
      for (const candidatePage of [4, 5, 2, 1]) {
        await jumpToBookPage(page, candidatePage);
        exploreBtn = page.getByRole("button", { name: /Explore Math/i }).first();
        if (await exploreBtn.isVisible().catch(() => false)) break;
      }
    }
    // If live page equations were rate-limited, open the bundled Continue Reading chapter
    if (!(await exploreBtn.isVisible().catch(() => false))) {
      await page.goto(FRONTEND_URL, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("main", { timeout: 20000 });
      const resumeBtn = page.getByRole("button", { name: /Continue Reading/i }).first();
      if (await resumeBtn.isVisible().catch(() => false)) {
        await resumeBtn.click();
        await waitForReaderSettled(page, 60000);
        for (const candidatePage of [4, 2, 1, 3]) {
          exploreBtn = page.getByRole("button", { name: /Explore Math/i }).first();
          if (await exploreBtn.isVisible().catch(() => false)) break;
          await jumpToBookPage(page, candidatePage);
        }
      }
    }
    if (await exploreBtn.isVisible().catch(() => false)) {
      await exploreBtn.scrollIntoViewIfNeeded();
      await exploreBtn.click();
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(500);
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(300);
      await stopActiveAudio(page);
      results.push(
        await saveShot(page, "04_math_tree_nemeth.png", "Interactive Math Tree Explorer with breadcrumb & Nemeth strip"),
      );
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    } else {
      log("WARN: 'Explore Math' button not visible; using Parity Suite Math tab.");
      await page.getByRole("button", { name: /Braille & Export/i }).first().click();
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10000 });
      await page.getByRole("button", { name: /Convert & Explore/i }).first().click();
      await page.waitForTimeout(700);
      await stopActiveAudio(page);
      results.push(
        await saveShot(page, "04_math_tree_nemeth.png", "Parity Suite Semantic Math Tree & Nemeth Braille"),
      );
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }

    // 6. Embosser-ready Tactile SVG + Braille Legend Readout (on Wave Optics Figure)
    log("6/6 Capturing 06_tactile_svg_braille.png ...");
    await openSampleCardFromLibrary(page, /Wave Optics:\s*Interference/i);
    await jumpToBookPage(page, waveHit.pageNumber || 3);
    await selectBestDiagramAndTour(page, /3\.4|10\.1|interference|huygens|wave/i);
    await setDiagramInvert(page, false);
    await stopActiveAudio(page);
    await page.waitForTimeout(300);

    const tactileBtn = page.getByRole("button", { name: /^Tactile SVG$/i }).first();
    if (await tactileBtn.isVisible().catch(() => false)) {
      await tactileBtn.click();
    } else {
      await page.getByRole("button", { name: /Braille & Export/i }).first().click();
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10000 });
      await page.getByRole("tab", { name: /BANA Tactile SVG/i }).first().click();
    }
    const dlg = page.getByRole("dialog");
    await dlg.waitFor({ state: "visible", timeout: 10000 });
    const tactileTab = dlg.getByRole("tab", { name: /BANA Tactile SVG/i }).first();
    if ((await tactileTab.getAttribute("aria-selected").catch(() => null)) !== "true") {
      await tactileTab.click();
    }
    await page.waitForTimeout(500);
    // Ensure Swell-Paper Black & White + Braille Legend toggles are ON
    for (const labelRe of [/Swell-Paper Black & White/i, /^Braille Legend$/i]) {
      const toggle = dlg.getByRole("button", { name: labelRe }).first();
      if (await toggle.isVisible().catch(() => false)) {
        const pressed = await toggle.getAttribute("aria-pressed");
        if (pressed !== "true") {
          await toggle.click();
          await page.waitForTimeout(250);
        }
      }
    }
    const paperSelect = dlg.locator('select[aria-label="Embosser paper size"]').first();
    if (await paperSelect.isVisible().catch(() => false)) {
      await paperSelect.selectOption("letter").catch(() => {});
      await page.waitForTimeout(250);
    }
    // Wait for auto-generated SVG preview + Braille Legend Readout
    await dlg.locator('[aria-label="Swell-Paper Black and White Tactile SVG Preview"] svg, svg[viewBox]').first().waitFor({ state: "visible", timeout: 15000 });
    await dlg.locator('section[aria-label="Braille Legend"]').first().waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
    // Verify tactile SVG meta text settled
    const tactileMeta = await dlg.innerText().catch(() => "");
    log(`Tactile dialog hasLegend=${/Braille Legend Readout/i.test(tactileMeta)} hasSwell=${/Swell-Paper/i.test(tactileMeta)}`);
    await page.waitForTimeout(800);
    results.push(
      await saveShot(page, "06_tactile_svg_braille.png", "Embosser-ready BANA Tactile SVG (Swell-Paper B&W) + Braille Legend Readout"),
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // 3. DC Circuits Figure 10.20 + clock-face grounded description (check honestly!)
    log("3/6 Capturing 03_dc_circuits_fig1020_grounded.png ...");
    const dcState = await openSampleCardFromLibrary(page, /DC Circuits & Kirchhoff/i);
    const dcHit = await findPageMatching(page, [3, 2, 1], /10\.20|junction|clock|9 o'clock|Kirchhoff/i);
    await selectBestDiagramAndTour(page, /10\.20|junction|clock|kirchhoff/i);
    await setDiagramInvert(page, false);
    await stopActiveAudio(page);
    await page.waitForTimeout(800);
    const dcBody = await page.evaluate(() => document.body.innerText || "");
    const has429 = /429|Too Many Requests|rate limit/i.test(dcBody);
    const hasClockFace = /o'clock|clock/i.test(dcBody);
    const hasFig1020 = /10\.20/i.test(dcBody);
    const dcHeader = await page.locator("header").innerText().catch(() => "");
    const dcAside = await page.locator("aside").first().innerText().catch(() => "");
    log(`DC Circuits p=${dcHit.pageNumber} fig1020=${hasFig1020} clockFace=${hasClockFace} rate429=${has429}`);
    log(`DC Circuits header="${dcHeader.replace(/\s+/g, " ").slice(0, 120)}"`);
    log(`DC Circuits aside="${dcAside.replace(/\s+/g, " ").slice(0, 160)}"`);
    results.push(
      await saveShot(
        page,
        "03_dc_circuits_fig1020_grounded.png",
        `DC Circuits p${dcHit.pageNumber} (fig1020=${hasFig1020}, clockFace=${hasClockFace}, rate429=${has429})`,
      ),
    );
    await stdCtx.close();

    // --- Dark Anti-Glare / Dyslexia context: Shot 5 ---
    const targetProfile = process.env.SHOT_PROFILE === "dyslexia" ? "dyslexia" : "antiglare";
    log(`5/6 Capturing 05_dyslexia_dark_profiles.png (${targetProfile}) ...`);
    const profCtx = await makeContext(browser, targetProfile);
    const pPage = await profCtx.newPage();
    attachListeners(pPage);
    await openSampleCardFromLibrary(pPage, /Wave Optics:\s*Interference/i);
    await jumpToBookPage(pPage, 3);
    await selectBestDiagramAndTour(pPage, /3\.4|10\.1|interference|huygens|wave/i);
    await stopActiveAudio(pPage);
    const themeAttr = await pPage.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      profile: document.documentElement.dataset.profile,
    }));
    log(`Profile shot DOM dataset: theme=${themeAttr.theme} profile=${themeAttr.profile}`);
    await pPage.waitForTimeout(500);
    results.push(
      await saveShot(
        pPage,
        "05_dyslexia_dark_profiles.png",
        `${targetProfile === "dyslexia" ? "Dyslexia & ADHD Focus" : "Dark Anti-Glare"} reading profile (theme=${themeAttr.theme}, profile=${themeAttr.profile})`,
      ),
    );
    await profCtx.close();
  } finally {
    await browser.close();
  }

  log("=== Capture Summary ===");
  for (const r of results) {
    log(`  ${r.filename}: ${(r.bytes / 1024).toFixed(1)} KB | ${r.note}`);
  }
  if (consoleErrors.length) {
    log(`Console errors (${consoleErrors.length}): ${consoleErrors.slice(0, 5).join(" | ")}`);
  }
  if (networkWarnings.length) {
    log(`HTTP >=400 responses (${networkWarnings.length}): ${networkWarnings.slice(0, 10).join(" | ")}`);
  }
}

run().catch((err) => {
  process.stderr.write(`[capture] FAILED: ${err?.stack || err}\n`);
  process.exit(1);
});
