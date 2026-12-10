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

// Audio focus: when a tab starts playing audio, mute the tab that was playing
// before, and unmute it once the new audio stops. The decisions live in
// `audio-focus.js`; this part takes tab snapshots and applies them.
importScripts("audio-focus.js");

// The stack of tabs this extension muted outlives the service worker in
// session storage; the worker shuts down while audio keeps playing.
const SILENCED_STACK_KEY = "audioFocusSilencedStack";

async function loadSilencedStack() {
  const stored = await chrome.storage.session.get(SILENCED_STACK_KEY);
  const silencedStack = stored[SILENCED_STACK_KEY];
  return Array.isArray(silencedStack)
    ? silencedStack.filter((tabId) => Number.isInteger(tabId))
    : [];
}

async function setTabMuted(tabId, muted) {
  try {
    await chrome.tabs.update(tabId, { muted });
  } catch (error) {
    // The tab closed between the snapshot and the update; the next event
    // reconciles the stack.
  }
}

async function handleAudioFocusEvent(tabEvent) {
  const [tabs, silencedStack] = await Promise.all([
    chrome.tabs.query({}),
    loadSilencedStack(),
  ]);
  const plan = planAudioFocus({
    tabs,
    tabEvent,
    silencedStack,
    extensionId: chrome.runtime.id,
  });
  await chrome.storage.session.set({ [SILENCED_STACK_KEY]: plan.silencedStack });
  await Promise.all([
    ...plan.tabIdsToMute.map((tabId) => setTabMuted(tabId, true)),
    ...plan.tabIdsToUnmute.map((tabId) => setTabMuted(tabId, false)),
  ]);
}

// Events are handled one after another, so each snapshot already reflects the
// mutes and unmutes of the event before it.
let audioFocusQueue = Promise.resolve();

function queueAudioFocusEvent(tabEvent) {
  audioFocusQueue = audioFocusQueue
    .then(() => handleAudioFocusEvent(tabEvent))
    .catch((error) => console.error("audio focus:", error));
}

chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
  if ("audible" in changeInfo || "mutedInfo" in changeInfo) {
    queueAudioFocusEvent({ kind: "updated", tabId, changeInfo });
  }
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  queueAudioFocusEvent({ kind: "removed", tabId });
});
