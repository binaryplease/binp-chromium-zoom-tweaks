// Service worker: applies per-tab zoom and audio focus, each only on sites
// where the user has not switched the tweak off in the popup.
//
// The per-site settings live in `chrome.storage.local` (see
// `site-settings.js`). The site of a tab is the hostname of its top-level URL.
importScripts("site-settings.js", "zoom-scope.js", "audio-focus.js");

function isRealTabId(tabId) {
  return tabId !== undefined && tabId !== chrome.tabs.TAB_ID_NONE;
}

function loadSiteSettingsForUrls(urls) {
  return chrome.storage.local.get(siteSettingsKeysForUrls(urls));
}

// Per-tab zoom.
//
// Zoom settings are reset to their defaults whenever a tab navigates, so the
// scope has to be reapplied on every load and for tabs that already exist when
// the service worker starts.
async function applyZoomScope(tabId, tabUrl) {
  try {
    const storedItems = await loadSiteSettingsForUrls([tabUrl]);
    const perTabZoomEnabled = isTweakEnabledForUrl(storedItems, tabUrl, "perTabZoom");
    await chrome.tabs.setZoomSettings(tabId, zoomSettingsFor(perTabZoomEnabled));
  } catch (error) {
    // Tabs without a zoomable document (chrome://, the new-tab page, a tab
    // still committing its first navigation, …) reject; nothing to do there.
  }
}

async function applyZoomScopeToTabs(shouldApply) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (isRealTabId(tab.id) && shouldApply(tab)) {
      applyZoomScope(tab.id, tab.url);
    }
  }
}

function applyZoomScopeToAllTabs() {
  applyZoomScopeToTabs(() => true);
}

// New tab opened. Its URL may still be pending.
chrome.tabs.onCreated.addListener(function (tab) {
  if (isRealTabId(tab.id)) {
    applyZoomScope(tab.id, tab.pendingUrl || tab.url);
  }
});

// Every navigation resets zoom settings; reassert the scope as it loads.
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
  if (changeInfo.status === "loading") {
    applyZoomScope(tabId, tab.url);
  }
});

// Cover tabs that predate this worker: fresh install/enable, browser start,
// and any time the service worker is spun back up.
chrome.runtime.onInstalled.addListener(applyZoomScopeToAllTabs);
chrome.runtime.onStartup.addListener(applyZoomScopeToAllTabs);
applyZoomScopeToAllTabs();

// Audio focus: when a tab starts playing audio, mute the tab that was playing
// before, and unmute it once the new audio stops. The decisions live in
// `audio-focus.js`; this part takes tab snapshots and applies them.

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
  const storedItems = await loadSiteSettingsForUrls(tabs.map((tab) => tab.url));
  const plan = planAudioFocus({
    tabs,
    tabEvent,
    silencedStack,
    extensionId: chrome.runtime.id,
    excludedTabIds: tabIdsWithTweakOff(tabs, storedItems, "audioFocus"),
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

// A URL change can move a tab to a site with a different setting.
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
  if ("audible" in changeInfo || "mutedInfo" in changeInfo || "url" in changeInfo) {
    queueAudioFocusEvent({ kind: "updated", tabId, changeInfo });
  }
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  queueAudioFocusEvent({ kind: "removed", tabId });
});

// A switch changed in the popup: reapply the zoom scope to the open tabs of
// that site, and re-evaluate audio focus.
chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName !== "local") {
    return;
  }
  const changedSites = Object.keys(changes)
    .map(siteFromSettingsKey)
    .filter((site) => site !== null);
  if (changedSites.length === 0) {
    return;
  }
  applyZoomScopeToTabs((tab) => changedSites.includes(siteFromUrl(tab.url)));
  queueAudioFocusEvent({ kind: "settingsChanged" });
});

// A content script in a subframe whose top-level origin it cannot read asks
// for the site of its tab.
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (message && message.type === TOP_LEVEL_SITE_REQUEST) {
    sendResponse({ site: siteFromUrl(sender.tab ? sender.tab.url : undefined) });
  }
});
