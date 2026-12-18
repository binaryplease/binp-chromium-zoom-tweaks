# binp-chromium-zoom-tweaks

A small Chromium extension (Manifest V3) that fixes two annoyances with page
zoom and keeps two tabs from playing audio at the same time. Works in any
Chromium-based browser — Chrome, Brave, Edge, Vivaldi, Opera, Arc:

- **No Ctrl/Cmd + scroll zoom** — cancels accidental page zoom from
  `Ctrl`/`Cmd` + mouse-wheel (and touchpad pinch, which Chromium delivers as
  `Ctrl` + wheel). Websites that handle Ctrl+scroll themselves keep it; see
  below. The native `Ctrl` `+`/`-` keyboard shortcuts still work.
- **Per-tab zoom** — scopes zoom to the individual tab instead of the whole
  origin, so zooming one tab no longer changes every other tab on the same
  domain.
- **Audio focus** — when a tab plays audio and another tab plays longer than
  a threshold (3 seconds by default), the extension mutes the first tab. When the other tab stops (paused,
  ended, navigated away, muted by hand, or closed), the first tab is unmuted
  again. See below.

All three tweaks are on for every website by default. Each one can be
switched off for a single website; see "Per-site switches".

## Per-site switches

Since 1.4.0 the extension's toolbar button opens a popup for the website in
the active tab. The popup shows the website's hostname and one on/off switch
per tweak. Pin the extension in the browser's extensions menu to keep the
button in the toolbar.

- A website is the hostname of the page in the address bar.
  `www.example.com` and `example.com` are two websites, and a switch applies
  to every page of its hostname. There are no settings per path.
- The switches of one website are independent of each other and of every
  other website. Switching a tweak back on for a website restores the
  default for it.
- Frames (embedded videos, maps, ads) follow the website in the address bar,
  not their own origin.
- Pages without a hostname (`chrome://` pages, the new-tab page, `file://`
  without a host) are not a website. The popup shows the switches disabled
  there, with the reason.
- The settings are stored in `chrome.storage.local` on this device. They
  survive a browser restart and are not synced to other devices.
- A change applies to open tabs of the website right away; reloading is not
  needed.
- The popup also has the audio focus threshold, below the switches. It is one
  value for all websites; see "Audio focus".

What each switch does when it is off for a website:

- **No Ctrl/Cmd + scroll zoom** off: Ctrl/Cmd + wheel zooms the page, as it
  does without the extension.
- **Per-tab zoom** off: the website's tabs use Chromium's default zoom scope
  (per origin), so zooming one of its tabs zooms all of them.
- **Audio focus** off: the website's tabs are left out of audio focus. The
  extension does not mute them, and their audio does not mute other tabs. A
  tab of the website that the extension muted before is unmuted.

## Audio focus

Since 1.3.0 only the tab whose audio started last is heard. The feature is
on for every website unless you switch "Audio focus" off for a website in the
popup (see "Per-site switches").

Since 1.5.0 a tab is muted only after the other tab has played for a
threshold. Until then both tabs are heard.

- The default is 3 seconds. Set your own value in the popup under "Audio
  focus threshold", in seconds, for example `3.5` (`3,5` works too). The field
  accepts 0 to 86400. With 0 the tab is muted as soon as the other tab starts.
- A tab that Chromium reports as quiet before the threshold mutes nothing. If
  it plays again, its time counts from zero.
- Chromium reports a tab as playing for about 2 seconds after its sound ends,
  and the extension cannot see the end earlier. These 2 seconds count towards
  the threshold: with 3 seconds, sounds up to about 1 second never mute another
  tab. To ignore sounds of up to 3 seconds, set the threshold to 5.
- A new threshold applies right away, also to a tab that is already playing.

- The extension mutes the tab. It does not pause the media: the muted tab
  keeps playing silently, and it continues with sound at its current
  position when it is unmuted.
- With more than two tabs, the muted tabs form a stack. When the newest
  audio stops, the tab muted last is unmuted first.
- The extension only unmutes tabs it muted itself. A tab you muted by hand
  stays muted, also when you mute it by hand after the extension muted it.
- Unmuting a muted tab by hand counts as starting audio there: the tab that
  was playing is muted instead, after the threshold.
- Chromium reports a tab as quiet a few seconds after its audio stops, so
  the muted tab comes back after that delay.

Known limit: a tab the extension muted that you resume by hand stays muted
while the other tab still plays. Unmute it by hand from the tab strip to
switch to it.

## Websites with their own Ctrl+scroll

Since 1.2.0 the extension detects automatically whether a website handles
Ctrl+scroll itself and leaves the gesture to that website. Canvas apps, maps,
whiteboards and design tools keep their own Ctrl+scroll zoom without any
setting. For a website where the detection does not help, switch "No Ctrl/Cmd
+ scroll zoom" off in the popup (see "Per-site switches").

**Feature detection.** Detection works from an MV3 content script:

- A website that implements Ctrl+scroll has to call `preventDefault()` on the
  wheel event, otherwise the browser zooms the page on top of the website's
  own zoom. That call sets the event's `defaultPrevented` flag.
- Content scripts share DOM events with the page, so the extension reads the
  page's `defaultPrevented` flag directly.
- The extension inspects the event in a `window` bubble-phase listener that
  runs after all page listeners. It cancels the browser zoom only if the page
  left the event uncancelled. A capture-phase listener re-queues that blocker
  at the end of the `window` listener list on every Ctrl/Cmd + wheel event, so
  it also runs after `window` listeners the page registers later.
- Version 1.1.0 called `stopPropagation()` in the capture phase, so page
  handlers never received Ctrl+wheel events. 1.2.0 no longer stops
  propagation.

Known limit: a page handler that calls `stopPropagation()` on a Ctrl+wheel
event without calling `preventDefault()` keeps the event from reaching the
extension's `window` listener. On such a page the browser zooms, as it would
without the extension.

Before the per-site setting is read from storage, which takes a few
milliseconds after the page starts loading, the guard runs with its default
(on).

## Install (unpacked)

1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this directory.

## Files

- `manifest.json` — MV3 manifest.
- `site-settings.js` — the per-site switches: which hostname is a website,
  the storage format (one `chrome.storage.local` item `site:<hostname>` per
  website with a tweak off), and the on/off lookup. Loaded by the service
  worker, the content scripts and the popup.
- `audio-focus-settings.js` — the audio focus threshold: the default, the
  storage format (the `chrome.storage.local` item
  `audioFocusThresholdSeconds`), and the check of the input text. Loaded by the
  service worker and the popup.
- `popup.html`, `popup.css`, `popup.js` — the toolbar popup with the switches
  for the active tab's website and the audio focus threshold.
- `ctrl-wheel-guard.js` — decides per Ctrl/Cmd + wheel event whether the
  browser zoom is blocked (the feature detection described above).
- `content.js` — installs the guard on `window` at `document_start` and turns
  it off when the switch for the tab's website is off.
- `zoom-scope.js` — the zoom settings for a tab: per-tab, or per-origin when
  the switch is off.
- `background.js` — service worker that reapplies the zoom scope on every
  navigation, for pre-existing tabs and on a switch change, and applies the
  audio focus decisions on tab audio, mute, URL, close and settings events. It
  checks the threshold with a timer, and with an alarm (permission `alarms`)
  for a check that is due after the service worker has stopped.
- `audio-focus.js` — decides which tabs to mute and unmute for audio focus.
  The service worker loads it with `importScripts`. The stack of muted tabs
  and the start times of the playing tabs are kept in `chrome.storage.session`
  (permission `storage`), because the service worker stops while audio plays.
- `test/ctrl-wheel-guard.test.js` — tests for the guard, run with
  `node --test` (Node 18+, no dependencies).
- `test/audio-focus.test.js` — tests for the audio focus decisions, run with
  `node --test`.
- `test/audio-focus-threshold.test.js` — tests for the threshold: the input
  text, the stored value, and the service worker's timing with a simulated
  clock and simulated tabs.
- `test/site-settings.test.js` — tests for the website lookup and the stored
  switches.
- `test/per-site-tweaks.test.js` — tests that each tweak is on by default and
  that switching it off for one website leaves other websites on.
