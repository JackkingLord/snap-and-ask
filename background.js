// Snap & Ask — background service worker
// Hotkey -> capture the visible part of the current tab -> hand it to ChatGPT
// (in a side window next to your page, or in a normal tab).

const DEFAULTS = {
  chatUrl: "",
  prompt: "Help me understand this. If there's a question in it, walk me through the answer.",
  openMode: "side" // "side" = side window, "tab" = switch to a ChatGPT tab
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getSettings() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...s };
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}

function notifyError(message) {
  try {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "Snap & Ask",
      message
    });
  } catch (e) {
    console.warn("Notification failed", e);
  }
}

function fixUrl(u) {
  return (u || "").trim().replace("://chat.openai.com", "://chatgpt.com");
}

// Strip query/hash/trailing slash so links compare cleanly.
function normalizeUrl(u) {
  return fixUrl(u).split("#")[0].split("?")[0].replace(/\/+$/, "");
}

// ---------- tab mode ----------

async function getChatTab(chatUrl, sourceTab) {
  const tabs = await chrome.tabs.query({ url: "https://chatgpt.com/*", windowType: "normal" });
  const createNear = (url) =>
    chrome.tabs.create({
      url,
      windowId: sourceTab.windowId,
      index: sourceTab.index + 1,
      active: true
    });

  if (chatUrl) {
    const target = normalizeUrl(chatUrl);
    const match = tabs.find((t) => normalizeUrl(t.url) === target);
    if (match) return match;
    return createNear(fixUrl(chatUrl));
  }

  if (tabs.length) {
    return tabs.find((t) => t.windowId === sourceTab.windowId) || tabs[0];
  }
  return createNear("https://chatgpt.com/");
}

// ---------- side-window mode ----------

async function getSideWindowTab(settings, sourceTab) {
  const { sideWindowId } = await chrome.storage.session.get("sideWindowId");

  // Reuse the side window if it's still open.
  if (sideWindowId != null) {
    try {
      const w = await chrome.windows.get(sideWindowId, { populate: true });
      const t = w.tabs && w.tabs[0];
      if (t) {
        if (w.state === "minimized") await chrome.windows.update(w.id, { state: "normal" });
        if (settings.chatUrl && normalizeUrl(t.url) !== normalizeUrl(settings.chatUrl)) {
          await chrome.tabs.update(t.id, { url: fixUrl(settings.chatUrl) });
        }
        return chrome.tabs.get(t.id);
      }
    } catch (e) {
      /* it was closed */
    }
  }

  // Otherwise make one on the right side of the screen your page is on.
  const url = settings.chatUrl ? fixUrl(settings.chatUrl) : "https://chatgpt.com/";
  const main = await chrome.windows.get(sourceTab.windowId);
  const area = await screenAreaFor(main);
  const sideW = Math.max(420, Math.min(680, Math.round(area.width * 0.36)));
  const canTile = main.state !== "fullscreen" && area.width >= 900;

  let w;
  try {
    w = await chrome.windows.create({
      url,
      type: "popup",
      left: area.left + area.width - sideW,
      top: area.top,
      width: sideW,
      height: area.height
    });
  } catch (e) {
    // Odd monitor setups can reject exact positions; let Chrome place it.
    w = await chrome.windows.create({ url, type: "popup", width: sideW, height: area.height });
  }
  await chrome.storage.session.set({ sideWindowId: w.id });

  // Squeeze your page into the space on the left (put back when the side window closes).
  if (canTile) {
    try {
      await chrome.storage.session.set({
        restore: {
          windowId: main.id,
          state: main.state,
          left: main.left,
          top: main.top,
          width: main.width,
          height: main.height
        }
      });
      if (main.state === "maximized") await chrome.windows.update(main.id, { state: "normal" });
      await chrome.windows.update(main.id, {
        left: area.left,
        top: area.top,
        width: area.width - sideW,
        height: area.height
      });
    } catch (e) {
      console.warn("Couldn't resize main window", e);
    }
  }
  return w.tabs[0];
}

// Usable area (minus the taskbar) of the monitor the window is on.
async function screenAreaFor(win) {
  try {
    const displays = await chrome.system.display.getInfo();
    const cx = win.left + win.width / 2;
    const cy = win.top + win.height / 2;
    const d =
      displays.find(
        (d) =>
          cx >= d.bounds.left &&
          cx < d.bounds.left + d.bounds.width &&
          cy >= d.bounds.top &&
          cy < d.bounds.top + d.bounds.height
      ) ||
      displays.find((d) => d.isPrimary) ||
      displays[0];
    if (d) return { ...d.workArea };
  } catch (e) {
    /* fall through */
  }
  return { left: win.left, top: win.top, width: win.width, height: win.height };
}

// When the side window is closed, give your main window its old size back.
chrome.windows.onRemoved.addListener(async (id) => {
  const { sideWindowId, restore } = await chrome.storage.session.get(["sideWindowId", "restore"]);
  if (id !== sideWindowId) return;
  await chrome.storage.session.remove(["sideWindowId", "restore"]);
  if (!restore) return;
  try {
    if (restore.state === "maximized") {
      await chrome.windows.update(restore.windowId, { state: "maximized" });
    } else {
      const { left, top, width, height } = restore;
      await chrome.windows.update(restore.windowId, { left, top, width, height });
    }
  } catch (e) {
    /* main window is gone too */
  }
});

// ---------- shared ----------

async function waitForTabComplete(tabId, timeoutMs = 25000) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.status === "complete") return;
  await new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    function listener(id, info) {
      if (id === tabId && info.status === "complete") done();
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// Make sure our content script is alive in the ChatGPT tab (it won't be in tabs
// that were already open when the extension was installed).
async function ensureContentScript(tabId) {
  for (let i = 0; i < 24; i++) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, { type: "SNAP_PING" });
      if (r && r.pong) return;
    } catch (e) {
      /* not ready yet */
    }
    if (i === 2 || i === 10) {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      } catch (e) {
        /* page still loading */
      }
    }
    await sleep(500);
  }
  throw new Error("Couldn't connect to ChatGPT. Try reloading the ChatGPT window and press the key again.");
}

let busy = false;

async function snap({ autoSend }, tab) {
  if (busy) return;
  busy = true;
  setBadge("…", "#6b7280");
  let returnToWindowId = null;
  try {
    if (!tab || tab.windowId === undefined) {
      const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"], populate: true });
      tab = w && w.tabs.find((t) => t.active);
    }
    if (!tab) throw new Error("No tab to screenshot.");

    const settings = await getSettings();
    const { sideWindowId } = await chrome.storage.session.get("sideWindowId");
    if (tab.windowId === sideWindowId) {
      throw new Error("Click on the page you're studying first, then press the key.");
    }

    let dataUrl;
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    } catch (e) {
      const url = tab.url || "";
      if (url.startsWith("file:")) {
        throw new Error(
          "Can't screenshot files from your computer yet. Go to chrome://extensions, open Snap & Ask → Details, and turn on 'Allow access to file URLs'."
        );
      }
      throw new Error("Chrome doesn't allow screenshots of this page (settings pages and the Web Store are blocked).");
    }

    let gptTab;
    if (settings.openMode === "tab") {
      gptTab = await getChatTab(settings.chatUrl, tab);
      await chrome.tabs.update(gptTab.id, { active: true });
    } else {
      gptTab = await getSideWindowTab(settings, tab);
      returnToWindowId = tab.windowId; // hop back to your page once it's attached
    }
    await chrome.windows.update(gptTab.windowId, { focused: true });
    await waitForTabComplete(gptTab.id);
    await ensureContentScript(gptTab.id);

    const res = await chrome.tabs.sendMessage(gptTab.id, {
      type: "SNAP_TO_CHATGPT",
      dataUrl,
      prompt: autoSend ? settings.prompt : "",
      autoSend
    });
    if (!res || !res.ok) throw new Error((res && res.error) || "Something went wrong in ChatGPT.");

    // In "snap only" mode stay in ChatGPT so you can type your question.
    if (!autoSend) returnToWindowId = null;
    setBadge("✓", "#16a34a");
  } catch (err) {
    console.error("[Snap & Ask]", err);
    setBadge("!", "#dc2626");
    notifyError(err.message || String(err));
  } finally {
    if (returnToWindowId != null) {
      try {
        await chrome.windows.update(returnToWindowId, { focused: true });
      } catch (e) {
        /* window closed */
      }
    }
    busy = false;
    setTimeout(() => setBadge(""), 2500);
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "snap-send") snap({ autoSend: true }, tab);
  if (command === "snap-only") snap({ autoSend: false }, tab);
});

// Buttons in the popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "POPUP_SNAP") {
    snap({ autoSend: !!msg.autoSend });
    sendResponse({ started: true });
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.sync.set(await getSettings());
});
