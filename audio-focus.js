// Decides which tabs to mute and unmute so that only the most recently started
// audio is heard.
//
// The rules:
// - A tab is "heard" when Chromium reports it audible and it is not muted.
// - When a tab starts to be heard (its audio starts, or the user unmutes it),
//   every other heard tab is muted. The extension remembers those tabs on a
//   stack, newest on top.
// - When no tab is heard any more (the playing tab paused, ended, navigated
//   away, was muted by hand, or was closed), the extension unmutes tabs from
//   the top of the stack until one of them is audible again.
// - The extension only ever unmutes a tab that it muted itself. Chromium
//   records who muted a tab in `tab.mutedInfo`; a tab muted by the user (or by
//   another extension) is never touched.
//
// Chromium keeps reporting a muted tab as audible while its media plays, so a
// muted tab that keeps playing is unmuted with sound, and a tab the extension
// muted does not count as starting playback while it stays muted.
//
// Every function here is pure: it takes a snapshot of the tabs (the objects
// `chrome.tabs.query` returns) and the stack of tab ids, and returns the tab
// ids to change plus the new stack. `background.js` applies the result.

function isTabMuted(tab) {
  return Boolean(tab.mutedInfo && tab.mutedInfo.muted);
}

function isTabHeard(tab) {
  return tab.audible === true && !isTabMuted(tab);
}

function isMutedByExtension(tab, extensionId) {
  return (
    isTabMuted(tab) &&
    tab.mutedInfo.reason === "extension" &&
    tab.mutedInfo.extensionId === extensionId
  );
}

// `changeInfo` is the object `chrome.tabs.onUpdated` passes. A tab starts to be
// heard when it turns audible while unmuted, or when someone other than this
// extension unmutes it while it is audible. The extension's own unmute during
// a restore does not count, so a restore never mutes anything.
function startsToBeHeard(changeInfo, tab, extensionId) {
  if (!isTabHeard(tab)) {
    return false;
  }
  if (changeInfo.audible === true) {
    return true;
  }
  const mutedInfoChange = changeInfo.mutedInfo;
  return Boolean(
    mutedInfoChange &&
      mutedInfoChange.muted === false &&
      mutedInfoChange.extensionId !== extensionId
  );
}

// Keeps only stack entries that are still open tabs muted by this extension,
// and appends (at the bottom) tabs this extension muted that the stack lost,
// for example after the browser cleared session storage.
function reconcileSilencedStack(tabs, silencedStack, extensionId) {
  const silencedTabIds = tabs
    .filter((tab) => isMutedByExtension(tab, extensionId))
    .map((tab) => tab.id);
  const keptStack = silencedStack.filter((tabId) => silencedTabIds.includes(tabId));
  const lostTabIds = silencedTabIds.filter((tabId) => !keptStack.includes(tabId));
  return [...lostTabIds, ...keptStack];
}

// A tab started to be heard: mute every other heard tab and push it on the
// stack, so it comes back once the new audio stops.
function planSilenceOthers(tabs, startedTabId, silencedStack) {
  const tabIdsToMute = tabs
    .filter((tab) => tab.id !== startedTabId && isTabHeard(tab))
    .map((tab) => tab.id);
  const remainingStack = silencedStack.filter(
    (tabId) => tabId !== startedTabId && !tabIdsToMute.includes(tabId)
  );
  return {
    tabIdsToMute,
    tabIdsToUnmute: [],
    silencedStack: [...remainingStack, ...tabIdsToMute],
  };
}

// Nothing may be heard any more: unmute from the top of the stack until an
// audible tab is unmuted. Tabs that went quiet while muted are unmuted on the
// way, which returns them to the state they had before the extension acted.
function planRestore(tabs, silencedStack) {
  const unchanged = { tabIdsToMute: [], tabIdsToUnmute: [], silencedStack };
  if (tabs.some(isTabHeard)) {
    return unchanged;
  }
  const remainingStack = [...silencedStack];
  const tabIdsToUnmute = [];
  while (remainingStack.length > 0) {
    const tabId = remainingStack.pop();
    tabIdsToUnmute.push(tabId);
    const restoredTab = tabs.find((tab) => tab.id === tabId);
    if (restoredTab && restoredTab.audible === true) {
      break;
    }
  }
  return { tabIdsToMute: [], tabIdsToUnmute, silencedStack: remainingStack };
}

// Entry point for one tab event. `tabEvent` is either
// `{ kind: "updated", tabId, changeInfo }`, `{ kind: "removed", tabId }`, or
// `{ kind: "settingsChanged" }`; `tabs` is the snapshot taken after the event.
//
// `excludedTabIds` are tabs whose site has "Audio focus" switched off. They
// are left out of every decision: the extension never mutes them, and their
// audio never mutes other tabs. An excluded tab that this extension muted
// before its site was switched off is unmuted.
function planAudioFocus({ tabs, tabEvent, silencedStack, extensionId, excludedTabIds = [] }) {
  const includedTabs = tabs.filter((tab) => !excludedTabIds.includes(tab.id));
  const releasedTabIds = tabs
    .filter((tab) => excludedTabIds.includes(tab.id) && isMutedByExtension(tab, extensionId))
    .map((tab) => tab.id);
  const focusPlan = planIncludedTabs(includedTabs, tabEvent, silencedStack, extensionId);
  return {
    ...focusPlan,
    tabIdsToUnmute: [...releasedTabIds, ...focusPlan.tabIdsToUnmute],
  };
}

function planIncludedTabs(tabs, tabEvent, silencedStack, extensionId) {
  const reconciledStack = reconcileSilencedStack(tabs, silencedStack, extensionId);
  if (tabEvent.kind === "updated") {
    const updatedTab = tabs.find((tab) => tab.id === tabEvent.tabId);
    if (updatedTab && startsToBeHeard(tabEvent.changeInfo, updatedTab, extensionId)) {
      return planSilenceOthers(tabs, updatedTab.id, reconciledStack);
    }
  }
  return planRestore(tabs, reconciledStack);
}

// Exported for `node --test`; in the browser `background.js` loads this file
// with `importScripts`, which makes these functions globals of the worker.
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    isTabHeard,
    isMutedByExtension,
    startsToBeHeard,
    reconcileSilencedStack,
    planSilenceOthers,
    planRestore,
    planAudioFocus,
  };
}
