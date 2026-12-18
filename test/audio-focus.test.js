const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  isTabHeard,
  isMutedByExtension,
  startsToBeHeard,
  reconcileSilencedStack,
  planAudioFocus,
} = require("../audio-focus.js");

const EXTENSION_ID = "this-extension";

// Stand-ins for the tab objects `chrome.tabs.query` returns; only the fields
// the decision logic reads.
function playingTab(tabId) {
  return { id: tabId, audible: true, mutedInfo: { muted: false } };
}

function quietTab(tabId) {
  return { id: tabId, audible: false, mutedInfo: { muted: false } };
}

function mutedByExtension(tab) {
  return {
    ...tab,
    mutedInfo: { muted: true, reason: "extension", extensionId: EXTENSION_ID },
  };
}

function mutedByUser(tab) {
  return { ...tab, mutedInfo: { muted: true, reason: "user" } };
}

function startedPlaying(tabId) {
  return { kind: "updated", tabId, changeInfo: { audible: true } };
}

function stoppedPlaying(tabId) {
  return { kind: "updated", tabId, changeInfo: { audible: false } };
}

function closed(tabId) {
  return { kind: "removed", tabId };
}

// These tests cover which tab mutes which. A threshold of 0 takes the decision
// at the event itself; `audio-focus-threshold.test.js` covers the waiting.
function plan(tabs, tabEvent, silencedStack = []) {
  return planAudioFocus({
    tabs,
    tabEvent,
    silencedStack,
    heardSince: {},
    now: 1000,
    thresholdMilliseconds: 0,
    extensionId: EXTENSION_ID,
  });
}

test("a tab is heard only when it is audible and not muted", () => {
  assert.equal(isTabHeard(playingTab(1)), true);
  assert.equal(isTabHeard(quietTab(1)), false);
  assert.equal(isTabHeard(mutedByUser(playingTab(1))), false);
  assert.equal(isTabHeard(mutedByExtension(playingTab(1))), false);
});

test("only a mute by this extension counts as the extension's own", () => {
  assert.equal(isMutedByExtension(mutedByExtension(playingTab(1)), EXTENSION_ID), true);
  assert.equal(isMutedByExtension(mutedByUser(playingTab(1)), EXTENSION_ID), false);
  const mutedByOtherExtension = {
    ...playingTab(1),
    mutedInfo: { muted: true, reason: "extension", extensionId: "other-extension" },
  };
  assert.equal(isMutedByExtension(mutedByOtherExtension, EXTENSION_ID), false);
  assert.equal(isMutedByExtension(playingTab(1), EXTENSION_ID), false);
});

test("starting audio in a second tab mutes the tab that was playing", () => {
  const result = plan([playingTab(1), playingTab(2)], startedPlaying(2));

  assert.deepEqual(result.tabIdsToMute, [1]);
  assert.deepEqual(result.tabIdsToUnmute, []);
  assert.deepEqual(result.silencedStack, [1]);
});

test("starting audio with no other tab playing changes nothing", () => {
  const result = plan([quietTab(1), playingTab(2)], startedPlaying(2));

  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.tabIdsToUnmute, []);
  assert.deepEqual(result.silencedStack, []);
});

test("pausing the second tab unmutes the first tab again", () => {
  const tabs = [mutedByExtension(playingTab(1)), quietTab(2)];

  const result = plan(tabs, stoppedPlaying(2), [1]);

  assert.deepEqual(result.tabIdsToUnmute, [1]);
  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.silencedStack, []);
});

test("closing the second tab unmutes the first tab again", () => {
  const tabs = [mutedByExtension(playingTab(1))];

  const result = plan(tabs, closed(2), [1]);

  assert.deepEqual(result.tabIdsToUnmute, [1]);
});

test("nothing is unmuted while another tab is still heard", () => {
  const tabs = [mutedByExtension(playingTab(1)), playingTab(2), quietTab(3)];

  const result = plan(tabs, stoppedPlaying(3), [1]);

  assert.deepEqual(result.tabIdsToUnmute, []);
  assert.deepEqual(result.silencedStack, [1]);
});

test("a tab the user muted by hand is never unmuted", () => {
  const tabs = [mutedByUser(playingTab(1)), quietTab(2)];

  const result = plan(tabs, stoppedPlaying(2), [1]);

  assert.deepEqual(result.tabIdsToUnmute, []);
  assert.deepEqual(result.silencedStack, []);
});

test("a hand-muted playing tab is left alone and does not silence others", () => {
  const leftAlone = plan([mutedByUser(playingTab(1)), playingTab(2)], startedPlaying(2));
  assert.deepEqual(leftAlone.tabIdsToMute, []);
  assert.deepEqual(leftAlone.silencedStack, []);

  const notStarted = plan([playingTab(1), mutedByUser(playingTab(2))], startedPlaying(2));
  assert.deepEqual(notStarted.tabIdsToMute, []);
});

test("a tab the user re-muted after the extension muted it stays muted", () => {
  // The extension muted tab 1, then the user unmuted and muted it again by
  // hand: Chromium now reports the user as the reason.
  const tabs = [mutedByUser(playingTab(1)), quietTab(2)];

  const result = plan(tabs, { kind: "updated", tabId: 1, changeInfo: { mutedInfo: tabs[0].mutedInfo } }, [1]);

  assert.deepEqual(result.tabIdsToUnmute, []);
  assert.deepEqual(result.silencedStack, []);
});

test("unmuting a silenced tab by hand counts as starting playback there", () => {
  const tabs = [playingTab(1), playingTab(2)];
  const userUnmute = { kind: "updated", tabId: 1, changeInfo: { mutedInfo: { muted: false, reason: "user" } } };

  const result = plan(tabs, userUnmute, [1]);

  assert.deepEqual(result.tabIdsToMute, [2]);
  assert.deepEqual(result.silencedStack, [2]);
});

test("the extension's own unmute does not count as starting playback", () => {
  const ownUnmute = { muted: false, reason: "extension", extensionId: EXTENSION_ID };
  assert.equal(startsToBeHeard({ mutedInfo: ownUnmute }, playingTab(1), EXTENSION_ID), false);

  const tabs = [playingTab(1), quietTab(2)];
  const result = plan(tabs, { kind: "updated", tabId: 1, changeInfo: { mutedInfo: ownUnmute } });
  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.tabIdsToUnmute, []);
});

test("a tab the extension muted does not reclaim the audio while it stays muted", () => {
  const tabs = [mutedByExtension(playingTab(1)), playingTab(2)];

  const result = plan(tabs, startedPlaying(1), [1]);

  assert.deepEqual(result.tabIdsToMute, []);
  assert.deepEqual(result.tabIdsToUnmute, []);
});

test("three tabs restore in reverse order, newest silenced first", () => {
  const afterSecond = plan([playingTab(1), playingTab(2)], startedPlaying(2));
  assert.deepEqual(afterSecond.silencedStack, [1]);

  const afterThird = plan(
    [mutedByExtension(playingTab(1)), playingTab(2), playingTab(3)],
    startedPlaying(3),
    afterSecond.silencedStack
  );
  assert.deepEqual(afterThird.tabIdsToMute, [2]);
  assert.deepEqual(afterThird.silencedStack, [1, 2]);

  const afterThirdStops = plan(
    [mutedByExtension(playingTab(1)), mutedByExtension(playingTab(2)), quietTab(3)],
    stoppedPlaying(3),
    afterThird.silencedStack
  );
  assert.deepEqual(afterThirdStops.tabIdsToUnmute, [2]);
  assert.deepEqual(afterThirdStops.silencedStack, [1]);

  const afterSecondStops = plan(
    [mutedByExtension(playingTab(1)), quietTab(2), quietTab(3)],
    stoppedPlaying(2),
    afterThirdStops.silencedStack
  );
  assert.deepEqual(afterSecondStops.tabIdsToUnmute, [1]);
  assert.deepEqual(afterSecondStops.silencedStack, []);
});

test("a silenced tab that went quiet is unmuted on the way to an audible one", () => {
  const tabs = [mutedByExtension(playingTab(1)), mutedByExtension(quietTab(2)), quietTab(3)];

  const result = plan(tabs, stoppedPlaying(3), [1, 2]);

  assert.deepEqual(result.tabIdsToUnmute, [2, 1]);
  assert.deepEqual(result.silencedStack, []);
});

test("the stack drops closed tabs and recovers tabs it lost", () => {
  const tabs = [mutedByExtension(playingTab(1)), mutedByExtension(playingTab(4)), playingTab(5)];

  assert.deepEqual(reconcileSilencedStack(tabs, [3, 1], EXTENSION_ID), [4, 1]);
});

test("after the worker lost its stack, a silenced tab still comes back", () => {
  const tabs = [mutedByExtension(playingTab(1)), quietTab(2)];

  const result = plan(tabs, stoppedPlaying(2), []);

  assert.deepEqual(result.tabIdsToUnmute, [1]);
});
