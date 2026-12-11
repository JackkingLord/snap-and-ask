export const DEFAULTS = {
  chatUrl: "",
  prompt: "Help me understand this. If there's a question in it, walk me through the answer.",
  openMode: "side"
};

export function getSettings() {
  return chrome.storage.sync.get(DEFAULTS);
}

export function cleanChatUrl(url) {
  return (url || "").trim().replace("://chat.openai.com", "://chatgpt.com");
}
