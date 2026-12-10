// Zoom settings for a tab, depending on whether "Per-tab zoom" is on for its
// site.
//
// Chromium's default zoom scope is "per-origin": zooming one tab changes every
// tab on the same domain. The "per-tab" scope confines each zoom level to the
// tab it was applied in. The mode stays "automatic" in both cases, so the
// native Ctrl +/- keyboard shortcuts still drive the zoom.
//
// When the tweak is off for a site, its tabs get "per-origin" explicitly. A
// navigation resets the zoom settings to that default anyway; setting it also
// switches an open tab back right away when the user turns the tweak off.
const PER_TAB_ZOOM = { scope: "per-tab", mode: "automatic" };
const PER_ORIGIN_ZOOM = { scope: "per-origin", mode: "automatic" };

function zoomSettingsFor(perTabZoomEnabled) {
  return perTabZoomEnabled ? PER_TAB_ZOOM : PER_ORIGIN_ZOOM;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { PER_TAB_ZOOM, PER_ORIGIN_ZOOM, zoomSettingsFor };
}
