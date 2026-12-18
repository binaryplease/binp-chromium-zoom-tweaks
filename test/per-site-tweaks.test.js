// The per-site decision of each tweak: on by default, and switching it off for
// one site leaves it on for other sites.
const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  siteSettingsKey,
  withTweakEnabled,
  isTweakEnabled,
  isTweakEnabledForUrl,
  tabIdsWithTweakOff,
} = require("../site-settings.js");
const { installCtrlWheelGuard } = require("../ctrl-wheel-guard.js");
const { PER_TAB_ZOOM, PER_ORIGIN_ZOOM, zoomSettingsFor } = require("../zoom-scope.js");
const { planAudioFocus } = require("../audio-focus.js");

const EXTENSION_ID = "this-extension";

function storedItemsWithTweakOff(site, tweakId) {
  return { [siteSettingsKey(site)]: withTweakEnabled(undefined, tweakId, false) };
}

// Minimal window and wheel event: enough to run the guard's blocker.
function createGuardedWindow(isEnabled) {
  const bubbleListeners = [];
  const fakeWindow = {
    addEventListener(type, callback, options = {}) {
      if (!options.capture && !bubbleListeners.includes(callback)) {
        bubbleListeners.push(callback);
      }
    },
    removeEventListener(type, callback, options = {}) {
      if (!options.capture && bubbleListeners.includes(callback)) {
        bubbleListeners.splice(bubbleListeners.indexOf(callback), 1);
      }
    },
    dispatchCtrlWheel() {
      const wheelEvent = {
        ctrlKey: true,
        metaKey: false,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      for (const listener of [...bubbleListeners]) {
        listener(wheelEvent);
      }
      return wheelEvent;
    },
  };
  installCtrlWheelGuard(fakeWindow, { isEnabled });
  return fakeWindow;
}

function guardBlocksOn(storedItems, site) {
  const fakeWindow = createGuardedWindow(() => isTweakEnabled(storedItems, site, "ctrlWheelGuard"));
  return fakeWindow.dispatchCtrlWheel().defaultPrevented;
}

test("No Ctrl/Cmd + scroll zoom: on by default, off for one site only", () => {
  assert.equal(guardBlocksOn({}, "example.com"), true);
  assert.equal(guardBlocksOn({}, null), true, "a page that is not a site keeps the guard");

  const storedItems = storedItemsWithTweakOff("maps.example.com", "ctrlWheelGuard");
  assert.equal(guardBlocksOn(storedItems, "maps.example.com"), false);
  assert.equal(guardBlocksOn(storedItems, "example.com"), true);
  assert.equal(guardBlocksOn(storedItems, "other.org"), true);
});

test("No Ctrl/Cmd + scroll zoom: a setting change reaches an installed guard", () => {
  let guardEnabled = true;
  const fakeWindow = createGuardedWindow(() => guardEnabled);
  assert.equal(fakeWindow.dispatchCtrlWheel().defaultPrevented, true);

  guardEnabled = false;
  assert.equal(fakeWindow.dispatchCtrlWheel().defaultPrevented, false);

  guardEnabled = true;
  assert.equal(fakeWindow.dispatchCtrlWheel().defaultPrevented, true);
});

function zoomSettingsForUrl(storedItems, url) {
  return zoomSettingsFor(isTweakEnabledForUrl(storedItems, url, "perTabZoom"));
}

test("Per-tab zoom: on by default, off for one site only", () => {
  assert.deepEqual(zoomSettingsForUrl({}, "https://example.com/"), PER_TAB_ZOOM);

  const storedItems = storedItemsWithTweakOff("example.com", "perTabZoom");
  assert.deepEqual(zoomSettingsForUrl(storedItems, "https://example.com/page"), PER_ORIGIN_ZOOM);
  assert.deepEqual(zoomSettingsForUrl(storedItems, "https://www.example.com/"), PER_TAB_ZOOM);
  assert.deepEqual(zoomSettingsForUrl(storedItems, "https://other.org/"), PER_TAB_ZOOM);
});

test("Per-tab zoom off keeps Chromium's default per-origin scope in automatic mode", () => {
  assert.deepEqual(PER_ORIGIN_ZOOM, { scope: "per-origin", mode: "automatic" });
  assert.deepEqual(PER_TAB_ZOOM, { scope: "per-tab", mode: "automatic" });
});

function playingTab(tabId, url) {
  return { id: tabId, url, audible: true, mutedInfo: { muted: false } };
}

function quietTab(tabId, url) {
  return { id: tabId, url, audible: false, mutedInfo: { muted: false } };
}

function mutedByExtension(tab) {
  return {
    ...tab,
    mutedInfo: { muted: true, reason: "extension", extensionId: EXTENSION_ID },
  };
}

// A threshold of 0 takes the decision at the event itself.
function planWithSettings(tabs, tabEvent, storedItems, silencedStack = []) {
  return planAudioFocus({
    tabs,
    tabEvent,
    silencedStack,
    heardSince: {},
    now: 1000,
    thresholdMilliseconds: 0,
    extensionId: EXTENSION_ID,
    excludedTabIds: tabIdsWithTweakOff(tabs, storedItems, "audioFocus"),
  });
}

function startedPlaying(tabId) {
  return { kind: "updated", tabId, changeInfo: { audible: true } };
}

test("Audio focus: on by default, a second site's audio mutes the first", () => {
  const tabs = [playingTab(1, "https://music.example/"), playingTab(2, "https://video.example/")];

  const result = planWithSettings(tabs, startedPlaying(2), {});

  assert.deepEqual(result.tabIdsToMute, [1]);
});

test("Audio focus off for a site: its audio does not mute other tabs", () => {
  const tabs = [playingTab(1, "https://music.example/"), playingTab(2, "https://video.example/")];
  const storedItems = storedItemsWithTweakOff("video.example", "audioFocus");

  const result = planWithSettings(tabs, startedPlaying(2), storedItems);

  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.tabIdsToUnmute, []);
});

test("Audio focus off for a site: the extension does not mute its tabs", () => {
  const tabs = [playingTab(1, "https://music.example/"), playingTab(2, "https://video.example/")];
  const storedItems = storedItemsWithTweakOff("music.example", "audioFocus");

  const result = planWithSettings(tabs, startedPlaying(2), storedItems);

  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.silencedStack, []);
});

test("Audio focus off for one site leaves two other sites in audio focus", () => {
  const tabs = [
    playingTab(1, "https://music.example/"),
    playingTab(2, "https://video.example/"),
    playingTab(3, "https://radio.example/"),
  ];
  const storedItems = storedItemsWithTweakOff("radio.example", "audioFocus");

  const result = planWithSettings(tabs, startedPlaying(2), storedItems);

  assert.deepEqual(result.tabIdsToMute, [1]);
  assert.deepEqual(result.silencedStack, [1]);
});

test("Audio focus off for a site: a tab the extension muted before is unmuted", () => {
  const tabs = [
    mutedByExtension(playingTab(1, "https://music.example/")),
    playingTab(2, "https://video.example/"),
  ];
  const storedItems = storedItemsWithTweakOff("music.example", "audioFocus");

  const result = planWithSettings(tabs, { kind: "settingsChanged" }, storedItems, [1]);

  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.tabIdsToUnmute, [1]);
  assert.deepEqual(result.silencedStack, []);
});

test("Audio focus off for a site: its audio does not hold back a restore", () => {
  const tabs = [
    mutedByExtension(playingTab(1, "https://music.example/")),
    quietTab(2, "https://video.example/"),
    playingTab(3, "https://radio.example/"),
  ];
  const storedItems = storedItemsWithTweakOff("radio.example", "audioFocus");
  const stoppedPlaying = { kind: "updated", tabId: 2, changeInfo: { audible: false } };

  const result = planWithSettings(tabs, stoppedPlaying, storedItems, [1]);

  assert.deepEqual(result.tabIdsToUnmute, [1]);
  assert.deepEqual(result.silencedStack, []);
});
