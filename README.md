# Snap & Ask

One key (or one right-click): screenshot the page you're on and send it to your ChatGPT chat.
Works in Chrome and Edge.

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

### Keyboard

| Keys | What it does |
|---|---|
| `Alt+Shift+S` | Screenshot + your saved question + send |
| `Alt+Shift+R` | Drag a box around just the part you want, then send it with your saved question |
| `Alt+Shift+A` | Screenshot only, you type the question |

Change the keys at `chrome://extensions/shortcuts` or `edge://extensions/shortcuts`.

### Right-click (no keyboard needed)

Right-click anywhere on a page → **Snap & Ask**:

| Menu item | What it does |
|---|---|
| **Snap the screen and ask** | Same as `Alt+Shift+S` |
| **Snap an area and ask…** | Same as `Alt+Shift+R` |
| **Snap the screen, I'll type the question** | Same as `Alt+Shift+A` |
| **Ask ChatGPT about "…"** | Shows up when you've selected text. Sends that text (no screenshot) with your saved question |
| **Ask ChatGPT about this picture** | Shows up when you right-click a picture. Sends just that picture |

The same buttons are in the popup when you click the Snap & Ask icon.

### Snapping an area

The page dims and you drag a box (mouse, pen or finger all work). Let go and it's sent.
Hold **Shift** as you let go if you want to type your own question instead. **Esc** or a
right-click cancels.

The first time, ChatGPT opens in a side window on the right and your page moves to the left.
After that, screenshots go to that same window and you stay on your page. Close the side
window and your page goes back to full size. Prefer a normal tab? Click the Snap & Ask icon →
**Switch to a ChatGPT tab**.

## Notes

- It captures what's visible on screen, so scroll to the part you want first.
- Press the key (or right-click) on your study page, not inside the ChatGPT window.
- PDFs saved on your computer: extensions page → Snap & Ask → **Details** → turn on
  **Allow access to file URLs**.
- Browsers block screenshots of their own pages (settings, extension stores).
- If the ChatGPT window doesn't respond (common right after updating the extension), Snap &
  Ask reloads it once by itself and tries again.
- If ChatGPT changes its website and it stops attaching, reload the ChatGPT window first.
  If it's still broken, the selectors in `content.js` need a quick update.

## Updating

Download the new ZIP (or `git pull`), replace the folder, then hit **Reload** on the
extension in the extensions page.
