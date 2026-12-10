// Cancel Ctrl/Cmd + mouse-wheel zoom unless the website handles Ctrl+scroll
// itself, or the user switched "No Ctrl/Cmd + scroll zoom" off for the site of
// this tab. The decision logic lives in `ctrl-wheel-guard.js` and the per-site
// settings in `site-settings.js`; the manifest loads both into the same
// isolated world before this file, at document_start.
//
// The guard is installed at once and starts enabled, the default. Reading the
// site's setting from storage is asynchronous; when it answers "off", the
// guard stops blocking. A change in the popup reaches this frame through
// `chrome.storage.onChanged` without a reload.
let ctrlWheelGuardEnabled = true;

installCtrlWheelGuard(window, { isEnabled: () => ctrlWheelGuardEnabled });

function resolveTopLevelSite() {
  const topLevelUrl = topLevelUrlOfFrame(window.location, window === window.top);
  if (topLevelUrl !== null) {
    return Promise.resolve(siteFromUrl(topLevelUrl));
  }
  return chrome.runtime
    .sendMessage({ type: TOP_LEVEL_SITE_REQUEST })
    .then((response) => (response && typeof response.site === "string" ? response.site : null));
}

function applyCtrlWheelGuardSetting(site) {
  if (site === null) {
    return;
  }
  const storageKey = siteSettingsKey(site);
  chrome.storage.onChanged.addListener(function (changes, areaName) {
    if (areaName === "local" && storageKey in changes) {
      ctrlWheelGuardEnabled = isTweakEnabled(
        { [storageKey]: changes[storageKey].newValue },
        site,
        "ctrlWheelGuard"
      );
    }
  });
  return chrome.storage.local.get(storageKey).then(function (storedItems) {
    ctrlWheelGuardEnabled = isTweakEnabled(storedItems, site, "ctrlWheelGuard");
  });
}

resolveTopLevelSite()
  .then(applyCtrlWheelGuardSetting)
  .catch(function () {
    // The extension was reloaded or removed while this page stayed open; the
    // guard keeps its default.
  });
