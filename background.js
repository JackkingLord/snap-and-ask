// Snap & Ask — background service worker
// Hotkey, right-click menu or popup button -> capture the page (or just part of it,
// or the text you selected) -> hand it to ChatGPT (in a side window next to your
// page, or in a normal tab).

const DEFAULTS = {
  chatUrl: "",
  prompt: "Help me understand this. If there's a question in it, walk me through the answer.",
  openMode: "side" // "side" = side window, "tab" = switch to a ChatGPT tab
};

// What each shortcut / menu item / popup button does.
//   kind: "screen" = the whole visible page, "area" = drag a box first,
//         "image" = the picture you right-clicked, "text" = the text you selected
//   autoSend: send with your saved question (true) or let you type your own (false)
const JOBS = {
  "snap-send": { kind: "screen", autoSend: true },
  "snap-only": { kind: "screen", autoSend: false },
  "snap-area": { kind: "area", autoSend: true }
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

function notify(message) {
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

// ---------- talking to the ChatGPT tab ----------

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
// that were already open when the extension was installed or updated).
async function ensureContentScript(tabId, tries = 24) {
  for (let i = 0; i < tries; i++) {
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
  throw new Error("Couldn't connect to ChatGPT. Try reloading the ChatGPT window and try again.");
}

// If the ChatGPT tab doesn't answer (common right after updating the extension),
// reload it once and try again.
async function connectToChat(tabId) {
  try {
    await ensureContentScript(tabId, 8);
  } catch (e) {
    await chrome.tabs.reload(tabId);
    await sleep(800);
    await waitForTabComplete(tabId);
    await ensureContentScript(tabId);
  }
}

// ---------- getting the picture / text from your page ----------

async function capture(tab) {
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (e) {
    const url = tab.url || "";
    if (url.startsWith("file:")) {
      throw new Error(
        "Can't screenshot files from your computer yet. Go to chrome://extensions, open Snap & Ask → Details, and turn on 'Allow access to file URLs'."
      );
    }
    throw new Error("Chrome doesn't allow screenshots of this page (settings pages and the Web Store are blocked).");
  }
}

// Runs INSIDE your page (injected, so it can't use anything from this file).
// Dims the page and lets you drag a box with the mouse, a pen or a finger.
// Resolves with the box in page pixels, or null if you cancel.
function pickAreaOnPage() {
  return new Promise((resolve) => {
    const old = document.querySelector("snap-ask-picker");
    if (old) old.remove();

    const host = document.createElement("snap-ask-picker");
    host.style.cssText =
      "position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;" +
      "background:transparent;overflow:hidden;max-width:none;max-height:none;display:block;" +
      "z-index:2147483647;cursor:crosshair;touch-action:none;user-select:none;outline:none;";
    host.tabIndex = -1;
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `
      <style>
        .shade { position:absolute; inset:0; background:rgba(15,23,42,.35); }
        .box { position:absolute; display:none; border:2px solid #a5b4fc; border-radius:3px;
               box-shadow:0 0 0 100vmax rgba(15,23,42,.45); }
        .hint { position:absolute; top:16px; left:50%; transform:translateX(-50%);
                max-width:calc(100% - 32px); box-sizing:border-box; text-align:center;
                background:#111827; color:#fff; padding:9px 16px; border-radius:12px;
                font:600 14px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;
                box-shadow:0 6px 24px rgba(0,0,0,.35); pointer-events:none; transition:opacity .15s; }
        .hint small { display:block; font-weight:400; font-size:12px; opacity:.75; margin-top:2px; }
      </style>
      <div class="shade"></div>
      <div class="box"></div>
      <div class="hint">Drag a box around what you want to ask about
        <small>Esc or right-click to cancel · hold Shift as you let go to type your own question</small></div>`;
    const shade = shadow.querySelector(".shade");
    const box = shadow.querySelector(".box");
    const hint = shadow.querySelector(".hint");

    let start = null;
    let done = false;
    const clamp = (v, max) => Math.max(0, Math.min(v, max));
    const rectTo = (e) => {
      const x = clamp(e.clientX, innerWidth);
      const y = clamp(e.clientY, innerHeight);
      return {
        x: Math.min(start.x, x),
        y: Math.min(start.y, y),
        w: Math.abs(x - start.x),
        h: Math.abs(y - start.y)
      };
    };
    const draw = (r) => {
      Object.assign(box.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    };
    const reset = () => {
      start = null;
      box.style.display = "none";
      shade.style.display = "block";
      hint.style.opacity = "1";
    };

    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", onHidden);
      try {
        if (host.matches(":popover-open")) host.hidePopover();
      } catch (e) {
        /* no popover support */
      }
      host.remove();
      if (!result) return resolve(null);
      // Let the page repaint without the overlay before the screenshot is taken
      // (with a plain timer as backup in case the page skips frames).
      const go = () => resolve(result);
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(go, 50)));
      setTimeout(go, 300);
    }

    host.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        host.setPointerCapture(e.pointerId);
      } catch (err) {
        /* fine without it */
      }
      start = { x: clamp(e.clientX, innerWidth), y: clamp(e.clientY, innerHeight) };
      shade.style.display = "none";
      box.style.display = "block";
      hint.style.opacity = "0";
      draw(rectTo(e));
    });
    host.addEventListener("pointermove", (e) => {
      if (!start) return;
      e.preventDefault();
      draw(rectTo(e));
    });
    host.addEventListener("pointerup", (e) => {
      if (!start) return;
      const r = rectTo(e);
      if (r.w < 8 || r.h < 8) return reset(); // just a click: let them try again
      finish({ ...r, vw: innerWidth, vh: innerHeight, typeOwn: e.shiftKey });
    });
    host.addEventListener("pointercancel", reset);
    host.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      finish(null);
    });
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(null);
    };
    const onHidden = () => {
      if (document.hidden) finish(null);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", onHidden);
    const timer = setTimeout(() => finish(null), 120000); // don't hang forever

    document.documentElement.appendChild(host);
    // Show it in the browser's "top layer" so it sits above fullscreen videos and
    // anything else the page puts on top.
    try {
      host.popover = "manual";
      host.showPopover();
    } catch (e) {
      /* older browser: the z-index does the job */
    }
    host.focus({ preventScroll: true });
  });
}

// Runs INSIDE your page: where the right-clicked picture is on screen right now.
function findImageOnPage(srcUrl) {
  const vw = innerWidth;
  const vh = innerHeight;
  let best = null;
  for (const img of document.images) {
    if (img.currentSrc !== srcUrl && img.src !== srcUrl) continue;
    const b = img.getBoundingClientRect();
    const x = Math.max(0, b.left);
    const y = Math.max(0, b.top);
    const w = Math.min(vw, b.right) - x;
    const h = Math.min(vh, b.bottom) - y;
    if (w < 4 || h < 4) continue;
    if (!best || w * h > best.w * best.h) best = { x, y, w, h, vw, vh };
  }
  return best;
}

async function pickArea(tab) {
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pickAreaOnPage });
    return { area: (res && res.result) || null };
  } catch (e) {
    console.warn("[Snap & Ask] Can't draw on this page", e);
    return { unavailable: true };
  }
}

async function findImage(tab, srcUrl) {
  if (!srcUrl) return null;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: findImageOnPage,
      args: [srcUrl]
    });
    return (res && res.result) || null;
  } catch (e) {
    return null;
  }
}

// The right-click menu squashes line breaks, so read the selection from the page
// when we can and fall back to what the menu gave us.
async function getSelectedText(tab, frameId, fromMenu) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frameId || 0] },
      func: () => String(window.getSelection() || "")
    });
    const text = res && res.result;
    if (text && text.trim()) return text.trim();
  } catch (e) {
    /* PDFs and some frames won't let us in */
  }
  return (fromMenu || "").trim();
}

// Cut a box (in page pixels) out of a screenshot. Works for any screen zoom / DPI.
async function crop(dataUrl, r) {
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const sx = bmp.width / r.vw;
  const sy = bmp.height / r.vh;
  const x = Math.max(0, Math.floor(r.x * sx));
  const y = Math.max(0, Math.floor(r.y * sy));
  const w = Math.min(bmp.width - x, Math.ceil(r.w * sx));
  const h = Math.min(bmp.height - y, Math.ceil(r.h * sy));
  if (w < 2 || h < 2) {
    bmp.close();
    return dataUrl;
  }
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d").drawImage(bmp, x, y, w, h, 0, 0, w, h);
  bmp.close();
  return blobToDataUrl(await canvas.convertToBlob({ type: "image/png" }));
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:${blob.type || "image/png"};base64,${btoa(bin)}`;
}

// ---------- the main thing ----------

let busy = false;

async function run(job, tab) {
  if (busy) return;
  busy = true;
  setBadge("…", "#6b7280");
  let returnToWindowId = null;
  let cancelled = false;
  try {
    if (!tab || tab.windowId === undefined || tab.windowId < 0) {
      const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"], populate: true });
      tab = w && w.tabs.find((t) => t.active);
    }
    if (!tab) throw new Error("No tab to screenshot.");

    const settings = await getSettings();
    const { sideWindowId } = await chrome.storage.session.get("sideWindowId");
    if (tab.windowId === sideWindowId) {
      throw new Error("Click on the page you're studying first, then try again.");
    }

    let autoSend = job.autoSend;
    let dataUrl = null;
    let text = "";

    if (job.kind === "text") {
      text = await getSelectedText(tab, job.frameId, job.selectionText);
      if (!text) throw new Error("Select some text on the page first.");
    } else {
      let area = null;
      if (job.kind === "area") {
        const picked = await pickArea(tab);
        if (picked.unavailable) {
          notify("Can't draw a box on this page, so I'm sending the whole screen instead.");
        } else if (!picked.area) {
          cancelled = true;
          return;
        } else {
          area = picked.area;
          if (area.typeOwn) autoSend = false;
        }
      } else if (job.kind === "image") {
        area = await findImage(tab, job.srcUrl); // not found -> whole screen
      }
      dataUrl = await capture(tab);
      if (area) dataUrl = await crop(dataUrl, area);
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
    await connectToChat(gptTab.id);

    const res = await chrome.tabs.sendMessage(gptTab.id, {
      type: "SNAP_TO_CHATGPT",
      dataUrl,
      text,
      prompt: autoSend ? settings.prompt : "",
      autoSend
    });
    if (!res || !res.ok) throw new Error((res && res.error) || "Something went wrong in ChatGPT.");

    // In "I'll type" mode stay in ChatGPT so you can type your question.
    if (!autoSend) returnToWindowId = null;
    setBadge("✓", "#16a34a");
  } catch (err) {
    console.error("[Snap & Ask]", err);
    setBadge("!", "#dc2626");
    notify(err.message || String(err));
  } finally {
    if (returnToWindowId != null) {
      try {
        await chrome.windows.update(returnToWindowId, { focused: true });
      } catch (e) {
        /* window closed */
      }
    }
    busy = false;
    if (cancelled) setBadge("");
    else setTimeout(() => setBadge(""), 2500);
  }
}

// ---------- ways to start it ----------

// Keyboard shortcuts
chrome.commands.onCommand.addListener((command, tab) => {
  if (JOBS[command]) run(JOBS[command], tab);
});

// Buttons in the popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "POPUP_SNAP") {
    const job = JOBS[msg.command];
    if (job) run(job);
    sendResponse({ started: !!job });
  }
});

// Right-click menu. Chrome groups these under a "Snap & Ask" submenu.
const PAGE_CONTEXTS = ["page", "frame", "selection", "link", "image", "video", "editable"];
const MENU = [
  { id: "ask-text", title: "Ask ChatGPT about “%s”", contexts: ["selection"] },
  { id: "ask-image", title: "Ask ChatGPT about this picture", contexts: ["image"] },
  { id: "sep", type: "separator", contexts: ["selection", "image"] },
  { id: "snap-send", title: "Snap the screen and ask", contexts: PAGE_CONTEXTS },
  { id: "snap-area", title: "Snap an area and ask…", contexts: PAGE_CONTEXTS },
  { id: "snap-only", title: "Snap the screen, I'll type the question", contexts: PAGE_CONTEXTS }
];

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "ask-text") {
    run({ kind: "text", autoSend: true, frameId: info.frameId, selectionText: info.selectionText }, tab);
  } else if (info.menuItemId === "ask-image") {
    run({ kind: "image", autoSend: true, srcUrl: info.srcUrl }, tab);
  } else if (JOBS[info.menuItemId]) {
    run(JOBS[info.menuItemId], tab);
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU) chrome.contextMenus.create(item);
  });
  await chrome.storage.sync.set(await getSettings());
});
