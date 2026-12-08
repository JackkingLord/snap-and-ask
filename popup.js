const DEFAULTS = {
  chatUrl: "",
  prompt: "Help me understand this. If there's a question in it, walk me through the answer.",
  openMode: "side"
};

const $ = (id) => document.getElementById(id);
let saveTimer;

async function load() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  $("chatUrl").value = s.chatUrl || "";
  $("prompt").value = s.prompt ?? DEFAULTS.prompt;
  (s.openMode === "tab" ? $("modeTab") : $("modeSide")).checked = true;

  const cmds = await chrome.commands.getAll();
  const key = (name) => (cmds.find((c) => c.name === name) || {}).shortcut || "not set";
  $("k1").textContent = key("snap-send");
  $("k2").textContent = key("snap-only");
  $("k3").textContent = key("snap-area");
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    let chatUrl = $("chatUrl").value.trim().replace("://chat.openai.com", "://chatgpt.com");
    if (chatUrl && !/^https:\/\/chatgpt\.com\//.test(chatUrl)) {
      $("saved").style.color = "#dc2626";
      $("saved").textContent = "That link should start with https://chatgpt.com/";
      return;
    }
    const openMode = $("modeTab").checked ? "tab" : "side";
    await chrome.storage.sync.set({ chatUrl, prompt: $("prompt").value, openMode });
    $("saved").style.color = "#16a34a";
    $("saved").textContent = "Saved ✓";
    setTimeout(() => ($("saved").textContent = ""), 1500);
  }, 300);
}

$("chatUrl").addEventListener("input", save);
$("prompt").addEventListener("input", save);
$("modeSide").addEventListener("change", save);
$("modeTab").addEventListener("change", save);

// Same names as the keyboard shortcuts in manifest.json.
const startSnap = (command) => () => {
  chrome.runtime.sendMessage({ type: "POPUP_SNAP", command });
  window.close();
};
$("snapSend").addEventListener("click", startSnap("snap-send"));
$("snapArea").addEventListener("click", startSnap("snap-area"));
$("snapOnly").addEventListener("click", startSnap("snap-only"));
$("changeKeys").addEventListener("click", () => {
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
});

load();
