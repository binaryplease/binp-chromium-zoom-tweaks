// Decides whether a Ctrl/Cmd + mouse-wheel event gets its browser zoom blocked.
//
// A website that implements its own Ctrl+scroll (canvas apps, maps,
// whiteboards, design tools) calls `preventDefault()` on the wheel event so
// the browser does not zoom the page as well. That call is the feature
// detection signal: the guard looks at the event after the page's own
// listeners have run and blocks the zoom only when the page left the event
// uncancelled.
//
// Ordering:
// - `content.js` installs the guard on `window` at `document_start`, before
//   any page script runs.
// - The capture-phase listener runs first in the dispatch. For a zoom gesture
//   it removes and re-adds the bubble-phase blocker, which appends the blocker
//   behind every bubble listener the page added to `window` later on. The DOM
//   clones a target's listener list per phase, so the re-added blocker runs in
//   this same dispatch.
// - The bubble-phase blocker therefore runs after the page's element,
//   document, and window listeners, reads `defaultPrevented`, and cancels the
//   event only if the page did not.
//
// Content scripts and page scripts see the same DOM event, so the isolated
// world reads the page's `defaultPrevented` state directly.
//
// Per-site switch: `isEnabled` is read on every event. When it returns false
// the blocker leaves every event alone and the browser zooms as it would
// without the extension.

function isZoomGesture(wheelEvent) {
  return Boolean(wheelEvent.ctrlKey || wheelEvent.metaKey);
}

function pageHandlesZoomGesture(wheelEvent) {
  return wheelEvent.defaultPrevented === true;
}

function shouldBlockBrowserZoom(wheelEvent) {
  return isZoomGesture(wheelEvent) && !pageHandlesZoomGesture(wheelEvent);
}

function installCtrlWheelGuard(windowTarget, { isEnabled = () => true } = {}) {
  // Chromium treats wheel listeners on window/document/body as passive unless
  // told otherwise; the blocker has to be able to cancel the event.
  const BLOCKER_OPTIONS = { passive: false, capture: false };
  const REORDER_OPTIONS = { passive: true, capture: true };

  function blockUnhandledBrowserZoom(wheelEvent) {
    if (isEnabled() && shouldBlockBrowserZoom(wheelEvent)) {
      wheelEvent.preventDefault();
    }
  }

  function moveBlockerBehindPageListeners(wheelEvent) {
    if (!isZoomGesture(wheelEvent)) {
      return;
    }
    windowTarget.removeEventListener("wheel", blockUnhandledBrowserZoom, BLOCKER_OPTIONS);
    windowTarget.addEventListener("wheel", blockUnhandledBrowserZoom, BLOCKER_OPTIONS);
  }

  windowTarget.addEventListener("wheel", moveBlockerBehindPageListeners, REORDER_OPTIONS);
  windowTarget.addEventListener("wheel", blockUnhandledBrowserZoom, BLOCKER_OPTIONS);
}

// Exported for `node --test`; in the browser this file is a classic content
// script and its functions are shared with `content.js` through the
// extension's isolated world.
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    isZoomGesture,
    pageHandlesZoomGesture,
    shouldBlockBrowserZoom,
    installCtrlWheelGuard,
  };
}
