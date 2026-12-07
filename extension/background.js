// Xiaoer VideoLab — toolbar button → POST the current tab URL to the local daemon.
// Note: When default_popup is set in manifest.json, onClicked won't fire on toolbar click.
// This handler is kept as a fallback for programmatic triggers and future enhancements.
const DAEMON = "http://127.0.0.1:7788";
const APP = "Xiaoer VideoLab";
const STORAGE_KEY = "videolab_pending";
const STAGE_COLORS = {
  resolving: "#64748b",
  video: "#3498db",
  downloading: "#3498db",
  audio: "#8b5cf6",
  merging: "#0d9488",
};

let badgeTimer = null;
let wasActive = false;
let flashTimer = null;
let gracePolls = 0;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "sync-badge") startBadgePolling(Boolean(msg.expectActive));
});
chrome.runtime.onStartup.addListener(() => syncBadgeOnce());
chrome.runtime.onInstalled.addListener(() => syncBadgeOnce());

if (chrome.action) {
  chrome.action.onClicked.addListener(async (tab) => {
    if (!tab?.url || !/^https?:/.test(tab.url)) {
      flashBadge("✕", "#c0392b");
      notify(APP, "This page is not an http(s) page.");
      return;
    }

    flashBadge("…", "#666");

    try {
      const res = await fetch(`${DAEMON}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: tab.url }),
      });
      if (res.status === 202) {
        flashBadge("✓", "#27ae60");
        // Persist pending
        const { [STORAGE_KEY]: pending = [] } = await chrome.storage.local.get(STORAGE_KEY);
        pending.unshift({ id: simpleHash(tab.url), url: tab.url, status: "queued", timestamp: new Date().toISOString() });
        await chrome.storage.local.set({ [STORAGE_KEY]: pending });
        startBadgePolling();
      } else {
        const txt = await res.text();
        flashBadge("!", "#e67e22");
        notify(APP, `daemon ${res.status}: ${txt.slice(0, 200)}`);
      }
    } catch (e) {
      flashBadge("✕", "#c0392b");
      notify(
        APP,
        `Can't reach the daemon (${e.message}). Make sure the daemon is running.`
      );
    }
  });
}

function flashBadge(text, color, ms = 3500) {
  if (!chrome.action) return;
  if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  flashTimer = setTimeout(() => {
    flashTimer = null;
    chrome.action.setBadgeText({ text: "" });
  }, ms);
}

function stopBadgePolling() {
  if (badgeTimer) { clearInterval(badgeTimer); badgeTimer = null; }
}

function startBadgePolling(expectActive = false) {
  if (expectActive && chrome.action) {
    gracePolls = 2;
    if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
    chrome.action.setBadgeText({ text: "…" });
    chrome.action.setBadgeBackgroundColor({ color: STAGE_COLORS.resolving });
  }
  if (!badgeTimer) badgeTimer = setInterval(syncBadgeOnce, 1500);
  syncBadgeOnce();
}

async function syncBadgeOnce() {
  if (!chrome.action) return;
  try {
    const res = await fetch(`${DAEMON}/history`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const entries = await res.json();
    const active = Array.isArray(entries)
      ? entries.filter((e) => e.status === "queued" || e.status === "downloading")
      : [];
    if (active.length > 0) {
      gracePolls = 0;
      if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
      const first = active[0];
      const text = typeof first.percent === "number" ? `${Math.round(first.percent)}%` : "…";
      const color = STAGE_COLORS[first.stage] || "#3498db";
      chrome.action.setBadgeText({ text });
      chrome.action.setBadgeBackgroundColor({ color });
      wasActive = true;
      if (!badgeTimer) badgeTimer = setInterval(syncBadgeOnce, 1500);
    } else if (gracePolls > 0) {
      gracePolls -= 1;
    } else {
      stopBadgePolling();
      if (wasActive) {
        wasActive = false;
        flashBadge("✓", "#27ae60", 2000);
      } else if (!flashTimer) {
        chrome.action.setBadgeText({ text: "" });
      }
    }
  } catch {
    stopBadgePolling();
    gracePolls = 0;
    wasActive = false;
    if (!flashTimer) chrome.action.setBadgeText({ text: "" });
  }
}

function notify(title, message) {
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icon-128.png",
    title,
    message,
  });
}

// NOTE: also duplicated in popup.js — keep in sync
function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + c;
    hash |= 0;
  }
  return Math.abs(hash).toString(36).slice(0, 8);
}
