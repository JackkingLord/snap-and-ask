// Snap & Ask — runs on chatgpt.com
// Receives a screenshot, attaches it to the message box, optionally types a prompt and sends.

(() => {
  if (window.__snapAndAskLoaded) return;
  window.__snapAndAskLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs, intervalMs = 200) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      try {
        const v = fn();
        if (v) return v;
      } catch (e) {
        /* keep trying */
      }
      await sleep(intervalMs);
    }
    return null;
  }

  // ---------- finding things on the ChatGPT page ----------

  function findComposer() {
    const selectors = [
      'div#prompt-textarea[contenteditable="true"]',
      "#prompt-textarea",
      'form div.ProseMirror[contenteditable="true"]',
      'form div[contenteditable="true"]',
      "form textarea",
      'div[contenteditable="true"]'
    ];
    for (const q of selectors) {
      const el = document.querySelector(q);
      if (el && el.offsetParent !== null) return el;
    }
    return null;
  }

  function composerRoot(composer) {
    if (!composer) return document.body;
    const form = composer.closest("form");
    if (form) return form;
    let el = composer;
    for (let i = 0; i < 6 && el.parentElement; i++) el = el.parentElement;
    return el;
  }

  function isStopButton(btn) {
    const label = (btn.getAttribute("aria-label") || "").toLowerCase();
    const testid = (btn.getAttribute("data-testid") || "").toLowerCase();
    return testid.includes("stop") || label.includes("stop");
  }

  function findSendButton() {
    const selectors = [
      'button[data-testid="send-button"]',
      "#composer-submit-button",
      'button[aria-label="Send prompt"]',
      'button[aria-label="Send message"]',
      'button[aria-label^="Send"]'
    ];
    for (const q of selectors) {
      const btn = document.querySelector(q);
      if (btn && !isStopButton(btn)) return btn;
    }
    return null;
  }

  function isGenerating() {
    return !!document.querySelector('button[data-testid="stop-button"], button[aria-label^="Stop"]');
  }

  function isUploading(root) {
    return !!root.querySelector('[role="progressbar"], .animate-spin, [aria-busy="true"]');
  }

  // Rough "did an attachment appear?" signal: new images or a chunk of new elements
  // near the message box.
  function attachmentSnapshot() {
    const root = composerRoot(findComposer());
    return {
      imgs: root.querySelectorAll("img").length,
      els: root.querySelectorAll("*").length
    };
  }

  function attachmentAppeared(before) {
    const now = attachmentSnapshot();
    return now.imgs > before.imgs || now.els >= before.els + 3;
  }

  // ---------- doing things ----------

  function dataUrlToFile(dataUrl) {
    const [meta, b64] = dataUrl.split(",");
    const mime = (meta.match(/data:(.*?);/) || [])[1] || "image/png";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    return new File([bytes], `screenshot-${stamp}.png`, { type: mime });
  }

  function placeCaretAtEnd(el) {
    el.focus();
    if (el.tagName === "TEXTAREA") {
      el.selectionStart = el.selectionEnd = el.value.length;
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function pasteFile(composer, file) {
    placeCaretAtEnd(composer);
    const dt = new DataTransfer();
    dt.items.add(file);
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    composer.dispatchEvent(ev);
  }

  function attachViaFileInput(file) {
    const root = composerRoot(findComposer());
    const inputs = [...root.querySelectorAll('input[type="file"]'), ...document.querySelectorAll('input[type="file"]')];
    const input =
      inputs.find((i) => /image/.test(i.accept || "")) ||
      inputs.find((i) => !i.accept) ||
      inputs[0];
    if (!input) return false;
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function composerText(composer) {
    return composer.tagName === "TEXTAREA" ? composer.value : composer.innerText || "";
  }

  function insertText(composer, text) {
    if (!text) return;
    placeCaretAtEnd(composer);
    const before = composerText(composer);
    const addition = before.trim() ? " " + text : text;

    if (composer.tagName === "TEXTAREA") {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(composer, composer.value + addition);
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }

    document.execCommand("insertText", false, addition);
    if (!composerText(composer).includes(text)) {
      // Fallback: paste the text instead
      const dt = new DataTransfer();
      dt.setData("text/plain", addition);
      composer.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    }
  }

  function pressEnter(composer) {
    const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
    composer.dispatchEvent(new KeyboardEvent("keydown", opts));
    composer.dispatchEvent(new KeyboardEvent("keyup", opts));
  }

  async function sendWhenReady(prompt) {
    // Wait for the upload to finish and any answer in progress to stop.
    let stableHits = 0;
    const ready = await waitFor(
      () => {
        const btn = findSendButton();
        const root = composerRoot(findComposer());
        const ok = btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true" && !isGenerating() && !isUploading(root);
        stableHits = ok ? stableHits + 1 : 0;
        return stableHits >= 3 ? btn : null;
      },
      120000,
      300
    );
    if (!ready) throw new Error("ChatGPT never got ready to send (upload stuck?). Press Enter yourself.");

    ready.click();

    // Double-check it actually went; if not, try Enter.
    await sleep(1500);
    const composer = findComposer();
    if (composer && prompt && composerText(composer).includes(prompt) && !isGenerating()) {
      pressEnter(composer);
    }
  }

  // ---------- little status toast ----------

  let toastEl = null;
  let toastTimer = null;
  function toast(msg, kind = "info", ms = 3500) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      Object.assign(toastEl.style, {
        position: "fixed",
        right: "20px",
        bottom: "90px",
        zIndex: "2147483647",
        padding: "10px 14px",
        borderRadius: "10px",
        font: "500 14px/1.35 system-ui, -apple-system, Segoe UI, sans-serif",
        color: "#fff",
        boxShadow: "0 6px 24px rgba(0,0,0,.25)",
        maxWidth: "340px",
        transition: "opacity .2s",
        pointerEvents: "none"
      });
      document.documentElement.appendChild(toastEl);
    }
    toastEl.style.background = kind === "error" ? "#dc2626" : kind === "ok" ? "#16a34a" : "#4f46e5";
    toastEl.textContent = msg;
    toastEl.style.opacity = "1";
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => (toastEl.style.opacity = "0"), ms);
  }

  // ---------- main ----------

  async function attachScreenshot(dataUrl) {
    const composer = await waitFor(findComposer, 25000);
    if (!composer) throw new Error("Couldn't find the ChatGPT message box. Are you logged in?");

    const file = dataUrlToFile(dataUrl);

    let before = attachmentSnapshot();
    pasteFile(composer, file);
    if (await waitFor(() => attachmentAppeared(before), 5000)) return composer;

    before = attachmentSnapshot();
    if (attachViaFileInput(file) && (await waitFor(() => attachmentAppeared(before), 6000))) return findComposer();

    throw new Error("ChatGPT didn't accept the screenshot. Its page may have changed. Reload the tab and try again.");
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "SNAP_PING") {
      sendResponse({ pong: true });
      return;
    }
    if (msg.type !== "SNAP_TO_CHATGPT") return;

    (async () => {
      try {
        toast("📸 Adding screenshot…", "info", 0);
        const composer = await attachScreenshot(msg.dataUrl);
        if (msg.autoSend) insertText(findComposer() || composer, msg.prompt);
        sendResponse({ ok: true });

        if (msg.autoSend) {
          toast("⏳ Uploading… will send automatically", "info", 0);
          await sendWhenReady(msg.prompt);
          toast("✓ Sent", "ok", 2000);
        } else {
          placeCaretAtEnd(findComposer() || composer);
          toast("Screenshot added. Type your question and hit Enter.", "ok", 4000);
        }
      } catch (err) {
        toast(err.message || String(err), "error", 7000);
        try {
          sendResponse({ ok: false, error: err.message || String(err) });
        } catch (e) {
          /* already responded */
        }
      }
    })();
    return true; // keep the message channel open for the async response
  });
})();
