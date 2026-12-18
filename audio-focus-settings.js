// The audio focus threshold: how many seconds another tab has to play before
// the tab that was playing is muted. One value for all websites.
//
// Storage: the `chrome.storage.local` item `audioFocusThresholdSeconds`, a
// number of seconds. A missing or invalid item means the default.
//
// The functions here are pure. The service worker loads this file with
// `importScripts`, the popup loads it as a classic script, and `node --test`
// loads it with `require`.

const AUDIO_FOCUS_THRESHOLD_KEY = "audioFocusThresholdSeconds";
const DEFAULT_THRESHOLD_SECONDS = 3;
const MAX_THRESHOLD_SECONDS = 86400;

function isValidThresholdSeconds(seconds) {
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_THRESHOLD_SECONDS;
}

// Reads the text of the input field. Accepts a decimal point or a decimal
// comma ("3.5", "3,5"). Returns null when the text is not a valid threshold.
function parseThresholdInput(inputText) {
  const trimmedText = inputText.trim();
  if (!/^(\d+([.,]\d*)?|[.,]\d+)$/.test(trimmedText)) {
    return null;
  }
  const seconds = Number(trimmedText.replace(",", "."));
  return isValidThresholdSeconds(seconds) ? seconds : null;
}

// `storedItems` is the object `chrome.storage.local.get` returns.
function thresholdSecondsFrom(storedItems) {
  const storedSeconds = storedItems[AUDIO_FOCUS_THRESHOLD_KEY];
  return isValidThresholdSeconds(storedSeconds) ? storedSeconds : DEFAULT_THRESHOLD_SECONDS;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    AUDIO_FOCUS_THRESHOLD_KEY,
    DEFAULT_THRESHOLD_SECONDS,
    MAX_THRESHOLD_SECONDS,
    parseThresholdInput,
    thresholdSecondsFrom,
  };
}
