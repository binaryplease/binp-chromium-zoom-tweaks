# binp-chromium-zoom-tweaks

A small Chromium extension (Manifest V3) that fixes two annoyances with page
zoom. Works in any Chromium-based browser — Chrome, Brave, Edge, Vivaldi,
Opera, Arc:

- **No Ctrl/Cmd + scroll zoom** — cancels accidental page zoom from
  `Ctrl`/`Cmd` + mouse-wheel (and touchpad pinch, which Chromium delivers as
  `Ctrl` + wheel). Websites that handle Ctrl+scroll themselves keep it; see
  below. The native `Ctrl` `+`/`-` keyboard shortcuts still work.
- **Per-tab zoom** — scopes zoom to the individual tab instead of the whole
  origin, so zooming one tab no longer changes every other tab on the same
  domain. This applies on every site.

## Websites with their own Ctrl+scroll

Since 1.2.0 the extension detects automatically whether a website handles
Ctrl+scroll itself and leaves the gesture to that website. Canvas apps, maps,
whiteboards and design tools keep their own Ctrl+scroll zoom. There is nothing
to configure and no per-site toggle.

**Shipped path: feature detection.** The per-host toggle was not needed,
because detection works from an MV3 content script:

- A website that implements Ctrl+scroll has to call `preventDefault()` on the
  wheel event, otherwise the browser zooms the page on top of the website's
  own zoom. That call sets the event's `defaultPrevented` flag.
- Content scripts share DOM events with the page, so the extension reads the
  page's `defaultPrevented` flag directly.
- The extension inspects the event in a `window` bubble-phase listener that
  runs after all page listeners. It cancels the browser zoom only if the page
  left the event uncancelled. A capture-phase listener re-queues that blocker
  at the end of the `window` listener list on every Ctrl/Cmd + wheel event, so
  it also runs after `window` listeners the page registers later.
- Version 1.1.0 called `stopPropagation()` in the capture phase, so page
  handlers never received Ctrl+wheel events. 1.2.0 no longer stops
  propagation.

Known limit: a page handler that calls `stopPropagation()` on a Ctrl+wheel
event without calling `preventDefault()` keeps the event from reaching the
extension's `window` listener. On such a page the browser zooms, as it would
without the extension.

## Install (unpacked)

1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this directory.

## Files

- `manifest.json` — MV3 manifest.
- `ctrl-wheel-guard.js` — decides per Ctrl/Cmd + wheel event whether the
  browser zoom is blocked (the feature detection described above).
- `content.js` — installs the guard on `window` at `document_start`.
- `background.js` — service worker that reapplies per-tab zoom scope on every
  navigation and for pre-existing tabs.
- `test/ctrl-wheel-guard.test.js` — tests for the guard, run with
  `node --test` (Node 18+, no dependencies).
