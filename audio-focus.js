// Decides which tabs to mute and unmute so that only the most recently started
// audio is heard, once it has played for the threshold the user configured.
//
// The rules:
// - A tab is "heard" when Chromium reports it audible and it is not muted.
// - The extension records when each tab started to be heard (its audio starts,
//   or the user unmutes it). Once a tab has been heard for the threshold, every
//   heard tab that started before it is muted. The extension remembers those
//   tabs on a stack, newest on top.
// - A tab that stops before the threshold mutes nothing. If it plays again, its
//   time counts from zero.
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
// `chrome.tabs.query` returns), the stack of tab ids and the recorded start
// times, and returns the tab ids to change, the new stack, the new start times
// and the time of the next check. `background.js` applies the result.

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

// Returns the start time (in milliseconds) of every tab that is heard, by tab
// id. Tabs that are not heard have no entry.
//
// A heard tab without a recorded start was already playing before this event:
// it played before the extension was installed, the extension has just unmuted
// it, or its own event is still queued and will set the start. It counts as
// started 1 ms before the event, so the tab that starts now is the newer one.
function updateHeardSince(tabs, tabEvent, heardSince, now, extensionId) {
  const updatedHeardSince = {};
  for (const tab of tabs.filter(isTabHeard)) {
    const startsNow =
      tabEvent.kind === "updated" &&
      tabEvent.tabId === tab.id &&
      startsToBeHeard(tabEvent.changeInfo, tab, extensionId);
    updatedHeardSince[tab.id] = startsNow ? now : (heardSince[tab.id] ?? now - 1);
  }
  return updatedHeardSince;
}

// Mutes every heard tab that started before a tab that has reached the
// threshold, and pushes it on the stack, so it comes back once the newer audio
// stops. Tabs that started later keep playing: their own time still counts.
function planSilenceOlder(heardSince, silencedStack, now, thresholdMilliseconds) {
  const startTimes = Object.values(heardSince);
  const newestStartAtThreshold = Math.max(
    ...startTimes.filter((startTime) => now - startTime >= thresholdMilliseconds)
  );
  const tabIdsToMute = Object.keys(heardSince)
    .map(Number)
    .filter((tabId) => heardSince[tabId] < newestStartAtThreshold)
    .sort((firstTabId, secondTabId) => heardSince[firstTabId] - heardSince[secondTabId]);
  return {
    tabIdsToMute,
    tabIdsToUnmute: [],
    silencedStack: [
      ...silencedStack.filter((tabId) => !tabIdsToMute.includes(tabId)),
      ...tabIdsToMute,
    ],
  };
}

// The time at which the next heard tab reaches the threshold while an older tab
// is still heard, or null when no tab is waiting to mute another one.
function nextThresholdTime(heardSince, now, thresholdMilliseconds) {
  const startTimes = Object.values(heardSince);
  const oldestStart = Math.min(...startTimes);
  const waitingStartTimes = startTimes.filter(
    (startTime) => startTime > oldestStart && now - startTime < thresholdMilliseconds
  );
  return waitingStartTimes.length > 0
    ? Math.min(...waitingStartTimes) + thresholdMilliseconds
    : null;
}

// No tab is heard any more: unmute from the top of the stack until an audible
// tab is unmuted. Tabs that went quiet while muted are unmuted on the
// way, which returns them to the state they had before the extension acted.
function planRestore(tabs, silencedStack) {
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

// Entry point for one event. `tabEvent` is either
// `{ kind: "updated", tabId, changeInfo }`, `{ kind: "removed", tabId }`,
// `{ kind: "settingsChanged" }`, or `{ kind: "thresholdCheck" }`; `tabs` is the
// snapshot taken after the event, and `now` is the time of the event.
// `heardSince` is the value the previous call returned. When `nextCheckAt` in
// the result is not null, the caller sends a "thresholdCheck" at that time.
//
// `excludedTabIds` are tabs whose site has "Audio focus" switched off. They
// are left out of every decision: the extension never mutes them, and their
// audio never mutes other tabs. An excluded tab that this extension muted
// before its site was switched off is unmuted.
function planAudioFocus({
  tabs,
  tabEvent,
  silencedStack,
  heardSince,
  now,
  thresholdMilliseconds,
  extensionId,
  excludedTabIds = [],
}) {
  const includedTabs = tabs.filter((tab) => !excludedTabIds.includes(tab.id));
  const releasedTabIds = tabs
    .filter((tab) => excludedTabIds.includes(tab.id) && isMutedByExtension(tab, extensionId))
    .map((tab) => tab.id);
  const reconciledStack = reconcileSilencedStack(includedTabs, silencedStack, extensionId);
  const updatedHeardSince = updateHeardSince(includedTabs, tabEvent, heardSince, now, extensionId);
  const focusPlan = includedTabs.some(isTabHeard)
    ? planSilenceOlder(updatedHeardSince, reconciledStack, now, thresholdMilliseconds)
    : planRestore(includedTabs, reconciledStack);
  return {
    ...focusPlan,
    tabIdsToUnmute: [...releasedTabIds, ...focusPlan.tabIdsToUnmute],
    heardSince: updatedHeardSince,
    nextCheckAt: nextThresholdTime(updatedHeardSince, now, thresholdMilliseconds),
  };
}

// Exported for `node --test`; in the browser `background.js` loads this file
// with `importScripts`, which makes these functions globals of the worker.
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    isTabHeard,
    isMutedByExtension,
    startsToBeHeard,
    reconcileSilencedStack,
    planAudioFocus,
  };
}
