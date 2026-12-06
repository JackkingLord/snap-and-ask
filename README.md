# Snap & Ask

One key: screenshot the page you're on and send it to your ChatGPT chat. Works in Chrome and Edge.

## Install

1. On this page, click **Code → Download ZIP**, then right-click the zip → **Extract All**.
   (Or `git clone` it.)
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and pick the folder that has `manifest.json` in it.
5. Pin it from the puzzle-piece icon in the toolbar.
6. Open the ChatGPT chat you want to use, pick **Instant**, copy its link, click the
   Snap & Ask icon and paste it into **Your study chat link**.

## Use

| Keys | What it does |
|---|---|
| `Alt+Shift+S` | Screenshot + your saved question + send |
| `Alt+Shift+A` | Screenshot only, you type the question |

Change the keys at `chrome://extensions/shortcuts` or `edge://extensions/shortcuts`.

The first time, ChatGPT opens in a side window on the right and your page moves to the left.
After that, screenshots go to that same window and you stay on your page. Close the side
window and your page goes back to full size. Prefer a normal tab? Click the Snap & Ask icon →
**Switch to a ChatGPT tab**.

## Notes

- It captures what's visible on screen, so scroll to the part you want first.
- Press the key while you're on your study page, not inside the ChatGPT window.
- PDFs saved on your computer: extensions page → Snap & Ask → **Details** → turn on
  **Allow access to file URLs**.
- Browsers block screenshots of their own pages (settings, extension stores).
- If ChatGPT changes its website and it stops attaching, reload the ChatGPT window first.
  If it's still broken, the selectors in `content.js` need a quick update.

## Updating

Download the new ZIP (or `git pull`), replace the folder, then hit **Reload** on the
extension in the extensions page.
