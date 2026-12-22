import {
  getBlockHeadline,
  getCropImageUrl,
  getDisplayText,
  isDecorativeBlock,
} from "@/lib/readingOrder";
import type {
  DocumentAnalysisResponse,
  LanguageCode,
  PageBlock,
  PageResult,
  TutorNarrationResponse,
} from "@/types/stemsense";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildInlineTactileSvg(block: PageBlock, lang: LanguageCode): string {
  if (block.block_type !== "diagram" || !block.diagram) return "";
  const d = block.diagram;
  const title = getBlockHeadline(block, lang);
  const items: Array<{ label: string; detail: string }> = [
    ...(d.nodes || []).map((n) => ({
      label: n.label || n.id,
      detail: n.description || n.role || "",
    })),
    ...(d.components || []).map((c) => ({
      label: c.label || c.type || c.id,
      detail: c.value || c.type || "",
    })),
  ].slice(0, 8);

  const width = 760;
  const rowH = 68;
  const topPad = 78;
  const count = Math.max(1, items.length);
  const height = topPad + count * rowH + 32;

  const nodesSvg = items
    .map((it, idx) => {
      const y = topPad + idx * rowH;
      const connector =
        idx < items.length - 1
          ? `<line x1="68" y1="${y + 42}" x2="68" y2="${y + rowH + 6}" stroke="#000" stroke-width="4" stroke-dasharray="6,4" />`
          : "";
      return `
        ${connector}
        <circle cx="68" cy="${y + 24}" r="18" fill="#fff" stroke="#000" stroke-width="4" />
        <text x="68" y="${y + 30}" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#000">${idx + 1}</text>
        <rect x="108" y="${y}" width="620" height="48" rx="6" fill="#fff" stroke="#000" stroke-width="3" />
        <text x="126" y="${y + 22}" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#000">${escapeHtml(it.label.slice(0, 48))}</text>
        <text x="126" y="${y + 40}" font-family="Arial, sans-serif" font-size="13" fill="#000">${escapeHtml(it.detail.slice(0, 72))}</text>
      `;
    })
    .join("\n");

  const emptySvg =
    items.length === 0
      ? `<rect x="40" y="${topPad}" width="680" height="60" rx="6" fill="#fff" stroke="#000" stroke-width="3" />
         <text x="60" y="${topPad + 36}" font-family="Arial, sans-serif" font-size="16" fill="#000">${escapeHtml(
           (d.summary_en || d.summary_hi || title).slice(0, 82)
         )}</text>`
      : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(title)}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#fff" />
  <rect x="12" y="12" width="${width - 24}" height="${height - 24}" fill="none" stroke="#000" stroke-width="4" />
  <text x="36" y="46" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#000">${escapeHtml(title)} — Tactile Outline</text>
  <line x1="36" y1="58" x2="${width - 36}" y2="58" stroke="#000" stroke-width="2" />
  ${nodesSvg || emptySvg}
</svg>`;
}

async function traceCropToTactileSvg(block: PageBlock, lang: LanguageCode): Promise<string | null> {
  const cropUrl = getCropImageUrl(block.source_crop);
  const src = block.source_crop?.image_base64
    ? block.source_crop.image_base64.startsWith("data:")
      ? block.source_crop.image_base64
      : `data:image/png;base64,${block.source_crop.image_base64}`
    : cropUrl || "";
  if (!src || typeof document === "undefined") return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const w = 320;
        const aspect = img.naturalHeight > 0 ? img.naturalHeight / Math.max(1, img.naturalWidth) : 0.75;
        const fullH = Math.max(120, Math.min(420, Math.round(w * aspect)));
        const off = document.createElement("canvas");
        off.width = w;
        off.height = fullH;
        const ctx = off.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, fullH);
        ctx.drawImage(img, 0, 0, w, fullH);
        const rgba = ctx.getImageData(0, 0, w, fullH).data;

        const h = fullH;
        const gray = new Float32Array(w * h);
        for (let i = 0; i < w * h; i += 1) {
          const p = i * 4;
          gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
        }

        // Sobel edge mask + horizontal run-length SVG emission (crisp, tiny file, print-ready for swell paper)
        const runs: string[] = [];
        for (let y = 1; y < h - 1; y += 2) {
          let runStart = -1;
          for (let x = 1; x < w - 1; x += 1) {
            const i = y * w + x;
            const gx =
              -gray[i - w - 1] + gray[i - w + 1] - 2 * gray[i - 1] + 2 * gray[i + 1] - gray[i + w - 1] + gray[i + w + 1];
            const gy =
              -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
            const onEdge = Math.hypot(gx, gy) >= 68 || gray[i] < 130;
            if (onEdge && runStart < 0) {
              runStart = x;
            } else if (!onEdge && runStart >= 0) {
              runs.push(`<rect x="${runStart}" y="${y}" width="${x - runStart}" height="2.4" fill="#000" />`);
              runStart = -1;
            }
          }
          if (runStart >= 0) {
            runs.push(`<rect x="${runStart}" y="${y}" width="${w - 1 - runStart}" height="2.4" fill="#000" />`);
          }
        }

        const title = getBlockHeadline(block, lang);
        const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${h * 2 + 80}" viewBox="0 0 ${w} ${h + 40}" role="img" aria-label="${escapeHtml(title)}">
  <rect x="0" y="0" width="${w}" height="${h + 40}" fill="#fff" />
  <rect x="2" y="2" width="${w - 4}" height="${h + 36}" fill="none" stroke="#000" stroke-width="2" />
  <text x="10" y="20" font-family="Arial, sans-serif" font-size="13" font-weight="700" fill="#000">${escapeHtml(title)} (Tactile Swell-Paper Outline)</text>
  <line x1="8" y1="26" x2="${w - 8}" y2="26" stroke="#000" stroke-width="1" />
  <g transform="translate(0, 30)">${runs.join("")}</g>
</svg>`;
        resolve(svg);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function downloadTactileDiagramSvg(block: PageBlock, lang: LanguageCode): boolean {
  const safeName =
    getBlockHeadline(block, lang)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "diagram";
  const fallbackSvg = buildInlineTactileSvg(block, lang);
  if (!fallbackSvg) return false;
  void traceCropToTactileSvg(block, lang).then((traced) => {
    triggerDownload(
      `stemsense-tactile-${safeName}.svg`,
      traced || fallbackSvg,
      "image/svg+xml;charset=utf-8"
    );
  });
  return true;
}

export function downloadOfflineStudyPackHtml(
  doc: DocumentAnalysisResponse,
  page: PageResult,
  lang: LanguageCode,
  tutorNotes: Record<string, TutorNarrationResponse>
): void {
  const blocks = page.blocks.filter((b) => !isDecorativeBlock(b));
  const sections = blocks
    .map((blk, i) => {
      const headline = getBlockHeadline(blk, lang);
      const note = tutorNotes[blk.block_id];
      const bodyText = note?.narration || getDisplayText(blk, lang);
      const num = String(i + 1).padStart(2, "0");

      if (blk.block_type === "equation" && blk.equation) {
        return `<section aria-label="${escapeHtml(headline)}">
          <h2>${num}. ${escapeHtml(headline)}</h2>
          <pre class="eq">${escapeHtml(blk.equation.latex)}</pre>
          <p>${escapeHtml(bodyText)}</p>
        </section>`;
      }

      if (blk.block_type === "diagram" && blk.diagram) {
        const steps = note?.tour_steps ?? [];
        const stepList =
          steps.length > 0
            ? `<ol>${steps
                .map(
                  (s) =>
                    `<li><strong>${escapeHtml(s.title)}:</strong> ${escapeHtml(s.narration)}</li>`
                )
                .join("")}</ol>`
            : "";
        const nodes = blk.diagram.nodes
          .map((n) => `<li><strong>${escapeHtml(n.label)}</strong>: ${escapeHtml(n.description || n.role || "")}</li>`)
          .join("");
        const tactileSvg = buildInlineTactileSvg(blk, lang).replace(/^<\?xml[^>]*\?>\s*/, "");
        return `<figure aria-label="${escapeHtml(headline)}">
          <figcaption><h2>${num}. ${escapeHtml(headline)}</h2></figcaption>
          <p>${escapeHtml(bodyText)}</p>
          ${stepList ? `<h3>Guided Tour</h3>${stepList}` : ""}
          ${nodes ? `<h3>Extracted Parts</h3><ul>${nodes}</ul>` : ""}
          <div class="tactile">${tactileSvg}</div>
        </figure>`;
      }

      if (blk.block_type === "table" && blk.table) {
        const head = blk.table.headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("");
        const rows = blk.table.rows
          .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c || "—")}</td>`).join("")}</tr>`)
          .join("");
        return `<section aria-label="${escapeHtml(headline)}">
          <h2>${num}. ${escapeHtml(headline)}</h2>
          <p>${escapeHtml(bodyText)}</p>
          <table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
        </section>`;
      }

      return `<section><h2>${num}. ${escapeHtml(headline)}</h2><p>${escapeHtml(bodyText)}</p></section>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>STEMSense Study Pack — ${escapeHtml(doc.filename)} Page ${page.page_number}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.65; color: #111; background: #fff; max-width: 72ch; margin: 0 auto; padding: 24px; }
    header { border-bottom: 3px solid #111; padding-bottom: 12px; margin-bottom: 24px; }
    h1 { font-size: 1.6rem; margin: 0 0 4px; }
    h2 { font-size: 1.2rem; margin: 18px 0 8px; }
    section, figure { border: 2px solid #111; padding: 14px 16px; margin: 0 0 18px; page-break-inside: avoid; }
    pre.eq { font-family: ui-monospace, monospace; background: #f4f4f4; padding: 10px; border: 1px solid #111; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #111; padding: 6px 8px; text-align: left; }
    .tactile svg { max-width: 100%; height: auto; margin-top: 12px; }
    @media print { .no-print { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <a href="#content" class="no-print">Skip to content</a>
  <header>
    <h1>${escapeHtml(doc.filename)} — Page ${page.page_number}</h1>
    <p>STEMSense Offline Accessible Study Pack (screen-reader &amp; swell-paper print ready).</p>
    <button class="no-print" onclick="window.print()">Print / Save Tactile PDF</button>
  </header>
  <main id="content">${sections}</main>
</body>
</html>`;

  const safeDoc = doc.filename
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "stemsense";
  triggerDownload(
    `${safeDoc}-page-${page.page_number}-study-pack.html`,
    html,
    "text/html;charset=utf-8"
  );
}
