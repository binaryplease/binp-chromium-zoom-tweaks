// Per-site on/off switches for the three tweaks.
//
// A site is the hostname of the top-level page: `www.example.com` and
// `example.com` are two sites. Pages without a hostname (chrome://, the
// new-tab page, file:// without a host, about:blank) are not a site; every
// tweak keeps its default behaviour there.
//
// Storage: one `chrome.storage.local` item per site that has at least one
// tweak switched off. The key is `site:<hostname>`, the value an object with
// one boolean per tweak id. A missing item, a missing field, or a field that is
// not a boolean means "on", so a site without an item behaves as in 1.3.0.
//
// The functions here are pure. The service worker loads this file with
// `importScripts`, the content scripts and the popup load it as a classic
// script, and `node --test` loads it with `require`.

const TWEAK_IDS = ["ctrlWheelGuard", "perTabZoom", "audioFocus"];

const SITE_SETTINGS_KEY_PREFIX = "site:";

// Schemes whose pages the tweaks act on. chrome://, edge://, brave://,
// chrome-extension:// and similar have hostnames too, but they are browser
// pages, not websites.
const SITE_PROTOCOLS = ["http:", "https:", "file:"];

function siteFromUrl(url) {
  if (typeof url !== "string" || url === "") {
    return null;
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch (error) {
    return null;
  }
  if (!SITE_PROTOCOLS.includes(parsedUrl.protocol) || parsedUrl.hostname === "") {
    return null;
  }
  return parsedUrl.hostname;
}

function siteSettingsKey(site) {
  return SITE_SETTINGS_KEY_PREFIX + site;
}

function siteFromSettingsKey(storageKey) {
  return storageKey.startsWith(SITE_SETTINGS_KEY_PREFIX)
    ? storageKey.slice(SITE_SETTINGS_KEY_PREFIX.length)
    : null;
}

// Fills every tweak id with its default (on) unless the stored value holds a
// boolean for it.
function parseSiteSettings(storedValue) {
  const siteSettings = {};
  for (const tweakId of TWEAK_IDS) {
    const storedFlag =
      storedValue !== null && typeof storedValue === "object" ? storedValue[tweakId] : undefined;
    siteSettings[tweakId] = typeof storedFlag === "boolean" ? storedFlag : true;
  }
  return siteSettings;
}

function isDefaultSiteSettings(siteSettings) {
  return TWEAK_IDS.every((tweakId) => siteSettings[tweakId] === true);
}

function withTweakEnabled(storedValue, tweakId, enabled) {
  if (!TWEAK_IDS.includes(tweakId)) {
    throw new Error(`unknown tweak id: ${tweakId}`);
  }
  return { ...parseSiteSettings(storedValue), [tweakId]: enabled };
}

// `storedItems` is the object `chrome.storage.local.get` returns. `site` is a
// hostname or null; null (not a site) always reports the default.
function isTweakEnabled(storedItems, site, tweakId) {
  if (site === null) {
    return true;
  }
  return parseSiteSettings(storedItems[siteSettingsKey(site)])[tweakId];
}

function isTweakEnabledForUrl(storedItems, url, tweakId) {
  return isTweakEnabled(storedItems, siteFromUrl(url), tweakId);
}

// Storage keys to read for a list of top-level URLs, without duplicates.
function siteSettingsKeysForUrls(urls) {
  const keys = new Set();
  for (const url of urls) {
    const site = siteFromUrl(url);
    if (site !== null) {
      keys.add(siteSettingsKey(site));
    }
  }
  return [...keys];
}

// Ids of the tabs whose top-level site has `tweakId` switched off. `tabs` are
// the objects `chrome.tabs.query` returns (needs the `tabs` permission for
// `url`).
function tabIdsWithTweakOff(tabs, storedItems, tweakId) {
  return tabs
    .filter((tab) => !isTweakEnabledForUrl(storedItems, tab.url, tweakId))
    .map((tab) => tab.id);
}

// The URL whose hostname is the site of the frame a content script runs in.
// The top frame uses its own address. A subframe cannot read the top frame's
// location across origins, so it uses the last entry of
// `location.ancestorOrigins`, which Chromium fills with the top frame's
// origin. Returns null when that origin is opaque ("null") or missing; the
// caller then asks the service worker for the tab's URL.
function topLevelUrlOfFrame(frameLocation, isTopFrame) {
  if (isTopFrame) {
    return frameLocation.href;
  }
  const ancestorOrigins = frameLocation.ancestorOrigins;
  if (!ancestorOrigins || ancestorOrigins.length === 0) {
    return null;
  }
  const topOrigin = ancestorOrigins[ancestorOrigins.length - 1];
  return typeof topOrigin === "string" && topOrigin !== "null" ? topOrigin : null;
}

// Message a content script sends when `topLevelUrlOfFrame` returns null.
const TOP_LEVEL_SITE_REQUEST = "binp-zoom-tweaks:top-level-site";

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    TWEAK_IDS,
    TOP_LEVEL_SITE_REQUEST,
    siteFromUrl,
    siteSettingsKey,
    siteFromSettingsKey,
    parseSiteSettings,
    isDefaultSiteSettings,
    withTweakEnabled,
    isTweakEnabled,
    isTweakEnabledForUrl,
    siteSettingsKeysForUrls,
    tabIdsWithTweakOff,
    topLevelUrlOfFrame,
  };
}
