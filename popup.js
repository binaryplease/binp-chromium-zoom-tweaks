// Popup of the toolbar button: one on/off switch per tweak for the site of the
// active tab, and the audio focus threshold for all sites.
//
// The switches start disabled in popup.html and are enabled once the site and
// its settings are known. Pages without a site keep them disabled, with the
// reason in the status line.

const siteNameElement = document.getElementById("site-name");
const statusElement = document.getElementById("status");
const tweakSwitches = [...document.querySelectorAll("input[data-tweak-id]")];

async function loadActiveTabUrl() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return activeTab ? activeTab.pendingUrl || activeTab.url : undefined;
}

function showNoSite() {
  document.getElementById("site-label").textContent = "Tweaks for this page";
  siteNameElement.textContent = "No website";
  statusElement.textContent =
    "This page has no website hostname, so the switches do not apply here. Open a website to change its switches.";
  for (const tweakSwitch of tweakSwitches) {
    tweakSwitch.title = "Only available on a website";
  }
}

async function saveTweakSetting(site, tweakId, enabled) {
  const storageKey = siteSettingsKey(site);
  const storedItems = await chrome.storage.local.get(storageKey);
  const siteSettings = withTweakEnabled(storedItems[storageKey], tweakId, enabled);
  if (isDefaultSiteSettings(siteSettings)) {
    await chrome.storage.local.remove(storageKey);
  } else {
    await chrome.storage.local.set({ [storageKey]: siteSettings });
  }
}

async function showSite(site) {
  siteNameElement.textContent = site;
  const storedItems = await chrome.storage.local.get(siteSettingsKey(site));
  for (const tweakSwitch of tweakSwitches) {
    const tweakId = tweakSwitch.dataset.tweakId;
    tweakSwitch.checked = isTweakEnabled(storedItems, site, tweakId);
    tweakSwitch.disabled = false;
    tweakSwitch.addEventListener("change", function () {
      saveTweakSetting(site, tweakId, tweakSwitch.checked)
        .then(function () {
          statusElement.textContent = `Saved for ${site}. Open tabs of this site use it right away.`;
        })
        .catch(function (error) {
          tweakSwitch.checked = !tweakSwitch.checked;
          statusElement.textContent = `Could not save: ${error.message}`;
        });
    });
  }
}

async function initializePopup() {
  const tabUrl = await loadActiveTabUrl();
  const site = siteFromUrl(tabUrl);
  if (site === null) {
    showNoSite();
  } else {
    await showSite(site);
  }
}

initializePopup().catch(function (error) {
  siteNameElement.textContent = "Error";
  statusElement.textContent = `Could not read the active tab: ${error.message}`;
});

// Audio focus threshold. A valid value is saved shortly after the last
// keystroke, so typing "15" does not apply a threshold of 1 second on the way.
// Leaving the field, pressing Enter or closing the popup saves at once.
const THRESHOLD_SAVE_DELAY_MILLISECONDS = 500;
const thresholdInput = document.getElementById("threshold-input");
const thresholdStatusElement = document.getElementById("threshold-status");
let savedThresholdSeconds;
let thresholdSaveTimer;

function showThresholdStatus(message, isError) {
  thresholdStatusElement.textContent = message;
  thresholdStatusElement.classList.toggle("error", isError);
}

async function saveThreshold() {
  clearTimeout(thresholdSaveTimer);
  const seconds = parseThresholdInput(thresholdInput.value);
  if (seconds === null || seconds === savedThresholdSeconds) {
    return;
  }
  const previousSeconds = savedThresholdSeconds;
  savedThresholdSeconds = seconds;
  try {
    await chrome.storage.local.set({ [AUDIO_FOCUS_THRESHOLD_KEY]: seconds });
    showThresholdStatus(`Saved: ${seconds} seconds, for all websites.`, false);
  } catch (error) {
    savedThresholdSeconds = previousSeconds;
    showThresholdStatus(`Could not save: ${error.message}`, true);
  }
}

function handleThresholdInput() {
  clearTimeout(thresholdSaveTimer);
  const isValid = parseThresholdInput(thresholdInput.value) !== null;
  thresholdInput.setAttribute("aria-invalid", String(!isValid));
  if (isValid) {
    showThresholdStatus("", false);
    thresholdSaveTimer = setTimeout(saveThreshold, THRESHOLD_SAVE_DELAY_MILLISECONDS);
  } else {
    showThresholdStatus(
      `Enter a number of seconds from 0 to ${MAX_THRESHOLD_SECONDS}, for example 3.5. Still in use: ${savedThresholdSeconds} seconds.`,
      true
    );
  }
}

async function initializeThreshold() {
  const storedItems = await chrome.storage.local.get(AUDIO_FOCUS_THRESHOLD_KEY);
  savedThresholdSeconds = thresholdSecondsFrom(storedItems);
  thresholdInput.value = String(savedThresholdSeconds);
  thresholdInput.disabled = false;
  thresholdInput.addEventListener("input", handleThresholdInput);
  thresholdInput.addEventListener("change", saveThreshold);
  window.addEventListener("pagehide", saveThreshold);
}

initializeThreshold().catch(function (error) {
  showThresholdStatus(`Could not read the threshold: ${error.message}`, true);
});
