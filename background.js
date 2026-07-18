// Make page zoom scoped to the individual tab instead of the whole origin.
//
// Chromium's default zoom scope is "per-origin": zooming one tab changes every
// tab on the same domain. Setting the scope to "per-tab" (mode stays
// "automatic", so the native Ctrl +/- keyboard shortcuts still drive the zoom)
// confines each zoom level to the tab it was applied in.
//
// Zoom settings are reset to their defaults whenever a tab navigates, so the
// per-tab scope has to be reapplied on every load and for tabs that already
// exist when the service worker starts.
const PER_TAB_ZOOM = { scope: "per-tab", mode: "automatic" };

async function applyPerTabZoom(tabId) {
  try {
    await chrome.tabs.setZoomSettings(tabId, PER_TAB_ZOOM);
  } catch (error) {
    // Tabs without a zoomable document (chrome://, the new-tab page, a tab
    // still committing its first navigation, …) reject; nothing to do there.
  }
}

function applyPerTabZoomToAll() {
  chrome.tabs.query({}, function (tabs) {
    for (const tab of tabs) {
      if (tab.id !== undefined && tab.id !== chrome.tabs.TAB_ID_NONE) {
        applyPerTabZoom(tab.id);
      }
    }
  });
}

// New tab opened.
chrome.tabs.onCreated.addListener(function (tab) {
  if (tab.id !== undefined && tab.id !== chrome.tabs.TAB_ID_NONE) {
    applyPerTabZoom(tab.id);
  }
});

// Every navigation resets zoom settings; reassert per-tab scope as it loads.
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
  if (changeInfo.status === "loading") {
    applyPerTabZoom(tabId);
  }
});

// Cover tabs that predate this worker: fresh install/enable, browser start,
// and any time the service worker is spun back up.
chrome.runtime.onInstalled.addListener(applyPerTabZoomToAll);
chrome.runtime.onStartup.addListener(applyPerTabZoomToAll);
applyPerTabZoomToAll();
