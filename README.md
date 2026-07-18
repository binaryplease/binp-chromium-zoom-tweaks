# binp-chromium-zoom-tweaks

A small Chromium extension (Manifest V3) that fixes two annoyances with page
zoom. Works in any Chromium-based browser — Chrome, Brave, Edge, Vivaldi,
Opera, Arc:

- **No Ctrl/Cmd + scroll zoom** — cancels accidental page zoom from
  `Ctrl`/`Cmd` + mouse-wheel. The native `Ctrl` `+`/`-` keyboard shortcuts
  still work.
- **Per-tab zoom** — scopes zoom to the individual tab instead of the whole
  origin, so zooming one tab no longer changes every other tab on the same
  domain.

## Install (unpacked)

1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this directory.

## Files

- `manifest.json` — MV3 manifest.
- `content.js` — cancels `Ctrl`/`Cmd` + wheel zoom at `document_start`.
- `background.js` — service worker that reapplies per-tab zoom scope on every
  navigation and for pre-existing tabs.
