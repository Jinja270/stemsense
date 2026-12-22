const btn = document.getElementById("sendBtn");
const statusEl = document.getElementById("status");

btn.addEventListener("click", async () => {
  btn.disabled = true;
  statusEl.textContent = "Capturing page content...";
  try {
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
    const res = await fetch("http://127.0.0.1:8000/api/v1/sessions/import-html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: result.title, url: result.url, html: result.html, lang: "en" }),
    });
    if (!res.ok) throw new Error(`Import failed (HTTP ${res.status})`);
    const data = await res.json();
    statusEl.textContent = `Imported "${data.title || result.title}" (${data.total_pages || 1} page(s)). Opening STEMSense...`;
    chrome.tabs.create({ url: `http://127.0.0.1:3000/?imported=${encodeURIComponent(data.document_name || "")}` });
  } catch (err) {
    statusEl.textContent = err?.message || "Could not connect to STEMSense at 127.0.0.1:8000.";
  } finally {
    btn.disabled = false;
  }
});
