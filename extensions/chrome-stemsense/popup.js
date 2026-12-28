const btn = document.getElementById("sendBtn");
const statusEl = document.getElementById("status");

const TARGETS = [
  { apiBase: "http://127.0.0.1:8000", webBase: "http://127.0.0.1:3000" },
  { apiBase: "http://127.0.0.1:8001", webBase: "http://127.0.0.1:3001" },
];

async function findHealthyTarget() {
  for (const target of TARGETS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`${target.apiBase}/health`, {
        method: "GET",
        signal: controller.signal,
      });
      if (res.ok) return target;
    } catch {
      // Probe next edition port
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

btn.addEventListener("click", async () => {
  btn.disabled = true;
  statusEl.textContent = "Checking local STEMSense server...";
  try {
    const target = await findHealthyTarget();
    if (!target) {
      throw new Error("Could not connect to STEMSense at 127.0.0.1:8000 or 127.0.0.1:8001.");
    }

    statusEl.textContent = "Capturing page content...";
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab found.");
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        title: document.title || "Web Article",
        url: location.href,
        html: document.body ? document.body.innerHTML : "",
      }),
    });

    const res = await fetch(`${target.apiBase}/api/v1/sessions/import-html`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: result.title, url: result.url, html: result.html, lang: "en" }),
    });
    if (!res.ok) throw new Error(`Import failed (HTTP ${res.status})`);
    const data = await res.json();
    statusEl.textContent = `Imported "${data.title || result.title}" (${data.total_pages || 1} page(s)). Opening STEMSense...`;

    const importKey = data.import_id || data.document_name || "";
    const openUrl = importKey
      ? `${target.webBase}/?imported=${encodeURIComponent(importKey)}`
      : `${target.webBase}/`;
    chrome.tabs.create({ url: openUrl });
  } catch (err) {
    statusEl.textContent =
      err?.message || "Could not connect to STEMSense at 127.0.0.1:8000 or 127.0.0.1:8001.";
  } finally {
    btn.disabled = false;
  }
});
