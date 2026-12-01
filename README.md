# LiveEdit Extension

Edit any website in your browser. Only you see the changes.

---

## Files

- **manifest.json:** extension settings
- **background.js:** opens LiveEdit and downloads images
- **bridge.js:** connects the page to the extension
- **live-edit.js:** the editor
- **icons/:** icons

---

## Usage

### Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder.
4. Pin LiveEdit in the toolbar.

### Use

1. Open any website.
2. Click the **LiveEdit** button (or press **Alt+Shift+E**).
3. Click anything on the page to edit it. Click text to type.
4. Use the bar above the item to change its style, move, copy or delete it.
   To move something anywhere, press on it and drag it. Arrow keys move it a little.
5. Use the side panel:
   - **Design:** colors, fonts, spacing, borders.
   - **Changes:** list of your changes.
   - **Images:** download images from the page.
6. Click **Save**. Your changes stay after you refresh.
7. Click the button again to close LiveEdit.

**Tip:** Undo with **Ctrl+Z**, redo with **Ctrl+Y**.
