const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  TWEAK_IDS,
  siteFromUrl,
  siteSettingsKey,
  siteFromSettingsKey,
  parseSiteSettings,
  isDefaultSiteSettings,
  withTweakEnabled,
  isTweakEnabled,
  siteSettingsKeysForUrls,
  tabIdsWithTweakOff,
  topLevelUrlOfFrame,
} = require("../site-settings.js");

const repositoryRoot = path.join(__dirname, "..");

test("the site of a URL is its hostname; www and the bare domain are two sites", () => {
  assert.equal(siteFromUrl("https://example.com/path?query=1#hash"), "example.com");
  assert.equal(siteFromUrl("https://www.example.com/"), "www.example.com");
  assert.equal(siteFromUrl("http://EXAMPLE.com:8080/"), "example.com");
  assert.equal(siteFromUrl("http://localhost:3000/"), "localhost");
  assert.equal(siteFromUrl("file://fileserver/share/document.html"), "fileserver");
});

test("pages without a website hostname are not a site", () => {
  assert.equal(siteFromUrl("chrome://settings/"), null);
  assert.equal(siteFromUrl("chrome://newtab/"), null);
  assert.equal(siteFromUrl("brave://newtab/"), null);
  assert.equal(siteFromUrl("chrome-extension://abcdefgh/popup.html"), null);
  assert.equal(siteFromUrl("file:///home/user/document.html"), null);
  assert.equal(siteFromUrl("about:blank"), null);
  assert.equal(siteFromUrl("null"), null);
  assert.equal(siteFromUrl(""), null);
  assert.equal(siteFromUrl(undefined), null);
});

test("storage keys map to sites and back", () => {
  assert.equal(siteSettingsKey("example.com"), "site:example.com");
  assert.equal(siteFromSettingsKey("site:example.com"), "example.com");
  assert.equal(siteFromSettingsKey("audioFocusSilencedStack"), null);
});

test("every tweak is on when nothing is stored", () => {
  assert.deepEqual(parseSiteSettings(undefined), {
    ctrlWheelGuard: true,
    perTabZoom: true,
    audioFocus: true,
  });
  for (const tweakId of TWEAK_IDS) {
    assert.equal(isTweakEnabled({}, "example.com", tweakId), true);
  }
});

test("stored values that are not booleans fall back to on", () => {
  assert.deepEqual(parseSiteSettings({ ctrlWheelGuard: "no", perTabZoom: null, audioFocus: false }), {
    ctrlWheelGuard: true,
    perTabZoom: true,
    audioFocus: false,
  });
  assert.deepEqual(parseSiteSettings("garbage"), parseSiteSettings(undefined));
});

test("switching one tweak off leaves the other tweaks of that site on", () => {
  const siteSettings = withTweakEnabled(undefined, "perTabZoom", false);
  const storedItems = { [siteSettingsKey("example.com")]: siteSettings };

  assert.equal(isTweakEnabled(storedItems, "example.com", "perTabZoom"), false);
  assert.equal(isTweakEnabled(storedItems, "example.com", "ctrlWheelGuard"), true);
  assert.equal(isTweakEnabled(storedItems, "example.com", "audioFocus"), true);
});

test("switching a tweak off for one site leaves it on for every other site", () => {
  const storedItems = {
    [siteSettingsKey("example.com")]: withTweakEnabled(undefined, "audioFocus", false),
  };

  assert.equal(isTweakEnabled(storedItems, "example.com", "audioFocus"), false);
  assert.equal(isTweakEnabled(storedItems, "www.example.com", "audioFocus"), true);
  assert.equal(isTweakEnabled(storedItems, "other.org", "audioFocus"), true);
});

test("a page that is not a site always reports the default", () => {
  assert.equal(isTweakEnabled({}, null, "ctrlWheelGuard"), true);
});

test("switching every tweak back on yields the default, which the popup removes", () => {
  const switchedOff = withTweakEnabled(undefined, "ctrlWheelGuard", false);
  assert.equal(isDefaultSiteSettings(switchedOff), false);
  const switchedOn = withTweakEnabled(switchedOff, "ctrlWheelGuard", true);
  assert.equal(isDefaultSiteSettings(switchedOn), true);
});

test("an unknown tweak id is rejected", () => {
  assert.throws(() => withTweakEnabled(undefined, "darkMode", false), /unknown tweak id/);
});

test("storage keys for a list of tab URLs skip non-sites and duplicates", () => {
  assert.deepEqual(
    siteSettingsKeysForUrls([
      "https://example.com/a",
      "https://example.com/b",
      "chrome://newtab/",
      undefined,
      "https://other.org/",
    ]),
    ["site:example.com", "site:other.org"]
  );
});

test("tabs whose site has a tweak off are found by their top-level URL", () => {
  const tabs = [
    { id: 1, url: "https://example.com/watch" },
    { id: 2, url: "https://other.org/" },
    { id: 3, url: "chrome://newtab/" },
    { id: 4, url: "https://example.com/other-page" },
  ];
  const storedItems = {
    [siteSettingsKey("example.com")]: withTweakEnabled(undefined, "audioFocus", false),
  };

  assert.deepEqual(tabIdsWithTweakOff(tabs, storedItems, "audioFocus"), [1, 4]);
  assert.deepEqual(tabIdsWithTweakOff(tabs, storedItems, "perTabZoom"), []);
});

test("the top frame uses its own URL, a subframe the top-level origin", () => {
  assert.equal(
    topLevelUrlOfFrame({ href: "https://example.com/page", ancestorOrigins: [] }, true),
    "https://example.com/page"
  );
  const embeddedFrame = {
    href: "https://player.video.net/embed/1",
    ancestorOrigins: ["https://middle.net", "https://example.com"],
  };
  assert.equal(topLevelUrlOfFrame(embeddedFrame, false), "https://example.com");
  assert.equal(siteFromUrl(topLevelUrlOfFrame(embeddedFrame, false)), "example.com");
});

test("a subframe without a readable top-level origin asks the service worker", () => {
  assert.equal(topLevelUrlOfFrame({ href: "about:blank", ancestorOrigins: ["null"] }, false), null);
  assert.equal(topLevelUrlOfFrame({ href: "about:blank", ancestorOrigins: [] }, false), null);
  assert.equal(topLevelUrlOfFrame({ href: "about:blank" }, false), null);
});

test("the popup has exactly one switch per tweak", () => {
  const popupHtml = fs.readFileSync(path.join(repositoryRoot, "popup.html"), "utf8");
  const switchTweakIds = [...popupHtml.matchAll(/role="switch" data-tweak-id="([^"]+)"/g)].map(
    (match) => match[1]
  );
  assert.deepEqual(switchTweakIds.sort(), [...TWEAK_IDS].sort());
});

test("the manifest declares 1.4.0, the popup, and loads site-settings.js first", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "1.4.0");
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.ok(manifest.description.length <= 132);
  assert.deepEqual(manifest.content_scripts[0].js, [
    "site-settings.js",
    "ctrl-wheel-guard.js",
    "content.js",
  ]);
});
