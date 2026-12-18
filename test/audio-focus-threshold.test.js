// The audio focus threshold: the input text, the stored value, and when the
// service worker mutes a tab. The timing tests run the real `background.js`
// against simulated tabs, storage, alarms and a simulated clock.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const {
  AUDIO_FOCUS_THRESHOLD_KEY,
  DEFAULT_THRESHOLD_SECONDS,
  parseThresholdInput,
  thresholdSecondsFrom,
} = require("../audio-focus-settings.js");

const repositoryRoot = path.join(__dirname, "..");
const EXTENSION_ID = "this-extension";

test("the threshold is 3 seconds when nothing valid is stored", () => {
  assert.equal(DEFAULT_THRESHOLD_SECONDS, 3);
  for (const storedValue of [undefined, null, "3.5", -1, NaN, Infinity, 86401]) {
    assert.equal(thresholdSecondsFrom({ [AUDIO_FOCUS_THRESHOLD_KEY]: storedValue }), 3);
  }
  assert.equal(thresholdSecondsFrom({ [AUDIO_FOCUS_THRESHOLD_KEY]: 3.5 }), 3.5);
  assert.equal(thresholdSecondsFrom({ [AUDIO_FOCUS_THRESHOLD_KEY]: 0 }), 0);
});

test("the input field accepts seconds with a decimal point or comma", () => {
  const acceptedInputs = { 3.5: 3.5, "3,5": 3.5, " 10 ": 10, 0: 0, ".5": 0.5, "3.": 3, 86400: 86400 };
  for (const [inputText, seconds] of Object.entries(acceptedInputs)) {
    assert.equal(parseThresholdInput(inputText), seconds, inputText);
  }
  for (const inputText of ["", " ", ".", "-1", "abc", "3s", "1e3", "1.2.3", "86401"]) {
    assert.equal(parseThresholdInput(inputText), null, inputText);
  }
});

// Lets the promises of the service worker settle.
async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function createEventTarget() {
  const listeners = [];
  return {
    addListener: (listener) => listeners.push(listener),
    removeAllListeners: () => listeners.splice(0),
    emit: (...eventArguments) => listeners.forEach((listener) => listener(...eventArguments)),
  };
}

function createStorageArea(storedItems, onSet = () => {}) {
  return {
    async get(keys) {
      const requestedKeys = [keys].flat().filter((key) => key in storedItems);
      return structuredClone(Object.fromEntries(requestedKeys.map((key) => [key, storedItems[key]])));
    },
    async set(items) {
      Object.assign(storedItems, structuredClone(items));
      onSet(items);
    },
  };
}

async function startBrowser(localItems = {}) {
  let currentTime = 1_000_000;
  let timers = [];
  let nextTimerId = 1;
  const alarms = new Map();
  const tabs = new Map();
  const tabEvents = {
    onCreated: createEventTarget(),
    onUpdated: createEventTarget(),
    onRemoved: createEventTarget(),
  };
  const onAlarm = createEventTarget();
  const onStorageChanged = createEventTarget();
  const ignoredEvent = { addListener() {} };

  function setMuted(tabId, mutedInfo) {
    const tab = tabs.get(tabId);
    tab.mutedInfo = mutedInfo;
    tabEvents.onUpdated.emit(tabId, { mutedInfo }, { ...tab });
  }

  const chrome = {
    runtime: {
      id: EXTENSION_ID,
      onInstalled: ignoredEvent,
      onStartup: ignoredEvent,
      onMessage: ignoredEvent,
    },
    tabs: {
      ...tabEvents,
      TAB_ID_NONE: -1,
      query: async () => structuredClone([...tabs.values()]),
      setZoomSettings: async () => {},
      update: async (tabId, { muted }) =>
        setMuted(tabId, { muted, reason: "extension", extensionId: EXTENSION_ID }),
    },
    alarms: {
      onAlarm,
      create: async (name, { when }) => alarms.set(name, Math.max(when, currentTime + 30000)),
      clear: async (name) => alarms.delete(name),
    },
    storage: {
      onChanged: onStorageChanged,
      session: createStorageArea({}),
      local: createStorageArea(localItems, (items) => onStorageChanged.emit(items, "local")),
    },
  };

  function startWorker() {
    const context = vm.createContext({
      chrome,
      console,
      URL,
      Date: { now: () => currentTime },
      setTimeout: (callback, delay) => {
        timers.push({ id: nextTimerId, dueAt: currentTime + delay, callback });
        return nextTimerId++;
      },
      clearTimeout: (timerId) => {
        timers = timers.filter((timer) => timer.id !== timerId);
      },
    });
    const runScript = (fileName) =>
      vm.runInContext(fs.readFileSync(path.join(repositoryRoot, fileName), "utf8"), context);
    context.importScripts = (...fileNames) => fileNames.forEach(runScript);
    runScript("background.js");
  }

  function fireDue() {
    const dueTimers = timers.filter((timer) => timer.dueAt <= currentTime);
    timers = timers.filter((timer) => timer.dueAt > currentTime);
    dueTimers.forEach((timer) => timer.callback());
    for (const [name, dueAt] of [...alarms]) {
      if (dueAt <= currentTime) {
        alarms.delete(name);
        onAlarm.emit({ name });
      }
    }
  }

  startWorker();
  await settle();

  return {
    // Moves the clock and fires every timer and alarm at its due time.
    async advance(milliseconds) {
      const endTime = currentTime + milliseconds;
      for (;;) {
        const dueTimes = [...timers.map((timer) => timer.dueAt), ...alarms.values()];
        const nextDueTime = Math.min(...dueTimes);
        if (nextDueTime > endTime) {
          break;
        }
        currentTime = Math.max(currentTime, nextDueTime);
        fireDue();
        await settle();
      }
      currentTime = endTime;
    },
    async setAudible(tabId, audible) {
      const tab = tabs.get(tabId) ?? {
        id: tabId,
        url: `https://site-${tabId}.example/`,
        mutedInfo: { muted: false },
      };
      tab.audible = audible;
      tabs.set(tabId, tab);
      tabEvents.onUpdated.emit(tabId, { audible }, { ...tab });
      await settle();
    },
    async unmuteByHand(tabId) {
      setMuted(tabId, { muted: false, reason: "user" });
      await settle();
    },
    async closeTab(tabId) {
      tabs.delete(tabId);
      tabEvents.onRemoved.emit(tabId);
      await settle();
    },
    async setThreshold(seconds) {
      await chrome.storage.local.set({ [AUDIO_FOCUS_THRESHOLD_KEY]: seconds });
      await settle();
    },
    // Chromium stops an idle worker: its timers and listeners are gone, and the
    // next event starts a new worker.
    restartWorker() {
      timers = [];
      for (const eventTarget of [...Object.values(tabEvents), onAlarm, onStorageChanged]) {
        eventTarget.removeAllListeners();
      }
      startWorker();
    },
    mutedTabIds: () =>
      [...tabs.values()].filter((tab) => tab.mutedInfo.muted).map((tab) => tab.id),
  };
}

// Tab 1 has played for a minute when tab 2 starts.
async function startSecondTab(localItems) {
  const browser = await startBrowser(localItems);
  await browser.setAudible(1, true);
  await browser.advance(60000);
  await browser.setAudible(2, true);
  return browser;
}

test("by default the first tab is muted after the other tab played 3 seconds", async () => {
  const browser = await startSecondTab();
  await browser.advance(2999);
  assert.deepEqual(browser.mutedTabIds(), []);
  await browser.advance(1);
  assert.deepEqual(browser.mutedTabIds(), [1]);

  await browser.setAudible(2, false);
  assert.deepEqual(browser.mutedTabIds(), [], "the first tab comes back");
});

test("a configured threshold of 3.5 seconds is used", async () => {
  const browser = await startSecondTab({ [AUDIO_FOCUS_THRESHOLD_KEY]: 3.5 });
  await browser.advance(3499);
  assert.deepEqual(browser.mutedTabIds(), []);
  await browser.advance(1);
  assert.deepEqual(browser.mutedTabIds(), [1]);
});

test("a tab that stops or closes before the threshold mutes nothing", async () => {
  const browser = await startSecondTab();
  await browser.advance(2900);
  await browser.setAudible(2, false);
  await browser.advance(60000);
  assert.deepEqual(browser.mutedTabIds(), []);

  await browser.setAudible(3, true);
  await browser.advance(2900);
  await browser.closeTab(3);
  await browser.advance(60000);
  assert.deepEqual(browser.mutedTabIds(), []);
});

test("two short sounds do not add up to the threshold", async () => {
  const browser = await startSecondTab();
  await browser.advance(2000);
  await browser.setAudible(2, false);
  await browser.advance(100);
  await browser.setAudible(2, true);
  await browser.advance(2900);
  assert.deepEqual(browser.mutedTabIds(), []);
  await browser.advance(100);
  assert.deepEqual(browser.mutedTabIds(), [1]);
});

test("each new tab needs its own threshold, and the newest one stays heard", async () => {
  const browser = await startSecondTab();
  await browser.advance(1000);
  await browser.setAudible(3, true);
  await browser.advance(2000);
  assert.deepEqual(browser.mutedTabIds(), [1]);
  await browser.advance(1000);
  assert.deepEqual(browser.mutedTabIds(), [1, 2]);

  await browser.setAudible(3, false);
  assert.deepEqual(browser.mutedTabIds(), [1], "the tab muted last comes back first");
  await browser.advance(60000);
  assert.deepEqual(browser.mutedTabIds(), [1], "a restored tab mutes nothing");
});

test("unmuting a tab by hand mutes the other tab after the threshold", async () => {
  const browser = await startSecondTab();
  await browser.advance(10000);
  await browser.unmuteByHand(1);
  await browser.advance(2999);
  assert.deepEqual(browser.mutedTabIds(), []);
  await browser.advance(1);
  assert.deepEqual(browser.mutedTabIds(), [2]);
});

test("a changed threshold applies to a tab that is already playing", async () => {
  const browser = await startSecondTab();
  await browser.advance(1000);
  await browser.setThreshold(5);
  await browser.advance(3999);
  assert.deepEqual(browser.mutedTabIds(), []);
  await browser.advance(1);
  assert.deepEqual(browser.mutedTabIds(), [1]);

  await browser.setAudible(3, true);
  await browser.advance(1000);
  await browser.setThreshold(0.5);
  assert.deepEqual(browser.mutedTabIds(), [1, 2]);
});

test("a threshold of 0 mutes the first tab at once", async () => {
  const browser = await startSecondTab({ [AUDIO_FOCUS_THRESHOLD_KEY]: 0 });
  await browser.advance(0);
  assert.deepEqual(browser.mutedTabIds(), [1]);
});

test("a threshold longer than the service worker's lifetime still mutes", async () => {
  const browser = await startSecondTab({ [AUDIO_FOCUS_THRESHOLD_KEY]: 90 });
  await browser.advance(30000);
  browser.restartWorker();
  await browser.advance(59999);
  assert.deepEqual(browser.mutedTabIds(), []);
  await browser.advance(1);
  assert.deepEqual(browser.mutedTabIds(), [1]);
});
