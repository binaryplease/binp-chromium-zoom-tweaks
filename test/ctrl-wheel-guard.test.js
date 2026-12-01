const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  isZoomGesture,
  shouldBlockBrowserZoom,
  installCtrlWheelGuard,
} = require("../ctrl-wheel-guard.js");

// Minimal stand-in for a DOM wheel event: records who cancelled it.
function createWheelEvent({ ctrlKey = false, metaKey = false } = {}) {
  return {
    type: "wheel",
    ctrlKey,
    metaKey,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefaultCallers: [],
    currentCaller: null,
    preventDefault() {
      this.defaultPrevented = true;
      this.preventDefaultCallers.push(this.currentCaller);
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
}

// Window stand-in that follows the DOM dispatch rules the guard relies on:
// window capture listeners run first, then listeners on the page element,
// then window bubble listeners. The listener list is cloned per phase, a
// listener removed mid-dispatch is skipped, and stopPropagation() ends the
// dispatch after the current target.
function createFakeWindow() {
  const listeners = [];

  function findListenerIndex(type, callback, capture) {
    return listeners.findIndex(
      (entry) => entry.type === type && entry.callback === callback && entry.capture === capture
    );
  }

  return {
    addEventListener(type, callback, options = {}) {
      const capture = Boolean(options.capture);
      if (findListenerIndex(type, callback, capture) !== -1) {
        return;
      }
      listeners.push({ type, callback, capture, removed: false, owner: options.owner ?? "extension" });
    },
    removeEventListener(type, callback, options = {}) {
      const listenerIndex = findListenerIndex(type, callback, Boolean(options.capture));
      if (listenerIndex !== -1) {
        listeners[listenerIndex].removed = true;
        listeners.splice(listenerIndex, 1);
      }
    },
    invokePhase(wheelEvent, capture) {
      const phaseListeners = listeners.filter(
        (entry) => entry.type === wheelEvent.type && entry.capture === capture
      );
      for (const entry of phaseListeners) {
        if (entry.removed) {
          continue;
        }
        wheelEvent.currentCaller = entry.owner;
        entry.callback(wheelEvent);
      }
    },
    dispatchWheel(wheelEvent, elementListeners = []) {
      this.invokePhase(wheelEvent, true);
      if (wheelEvent.propagationStopped) {
        return wheelEvent;
      }
      for (const elementListener of elementListeners) {
        wheelEvent.currentCaller = "page-element";
        elementListener(wheelEvent);
      }
      if (wheelEvent.propagationStopped) {
        return wheelEvent;
      }
      this.invokePhase(wheelEvent, false);
      return wheelEvent;
    },
  };
}

function cancelEvent(wheelEvent) {
  wheelEvent.preventDefault();
}

test("Ctrl or Cmd marks a wheel event as a zoom gesture", () => {
  assert.equal(isZoomGesture(createWheelEvent({ ctrlKey: true })), true);
  assert.equal(isZoomGesture(createWheelEvent({ metaKey: true })), true);
  assert.equal(isZoomGesture(createWheelEvent()), false);
});

test("an uncancelled Ctrl+wheel event is blocked, a cancelled one is left to the page", () => {
  const unhandledEvent = createWheelEvent({ ctrlKey: true });
  assert.equal(shouldBlockBrowserZoom(unhandledEvent), true);

  const handledEvent = createWheelEvent({ ctrlKey: true });
  handledEvent.preventDefault();
  assert.equal(shouldBlockBrowserZoom(handledEvent), false);

  assert.equal(shouldBlockBrowserZoom(createWheelEvent()), false);
});

test("the guard blocks Ctrl+wheel zoom on a page without its own handler", () => {
  const fakeWindow = createFakeWindow();
  installCtrlWheelGuard(fakeWindow);

  const wheelEvent = fakeWindow.dispatchWheel(createWheelEvent({ ctrlKey: true }));

  assert.equal(wheelEvent.defaultPrevented, true);
  assert.deepEqual(wheelEvent.preventDefaultCallers, ["extension"]);
});

test("the guard leaves plain scrolling alone", () => {
  const fakeWindow = createFakeWindow();
  installCtrlWheelGuard(fakeWindow);

  const wheelEvent = fakeWindow.dispatchWheel(createWheelEvent());

  assert.equal(wheelEvent.defaultPrevented, false);
});

test("the guard yields when an element handler (canvas app) cancels Ctrl+wheel", () => {
  const fakeWindow = createFakeWindow();
  installCtrlWheelGuard(fakeWindow);
  const receivedEvents = [];

  const wheelEvent = fakeWindow.dispatchWheel(createWheelEvent({ ctrlKey: true }), [
    (event) => {
      receivedEvents.push(event);
      cancelEvent(event);
    },
  ]);

  assert.equal(receivedEvents.length, 1, "the page handler receives the event");
  assert.deepEqual(wheelEvent.preventDefaultCallers, ["page-element"]);
});

test("the guard yields to a window bubble listener the page adds after the guard", () => {
  const fakeWindow = createFakeWindow();
  installCtrlWheelGuard(fakeWindow);
  fakeWindow.addEventListener("wheel", cancelEvent, { passive: false, owner: "page-window" });

  const wheelEvent = fakeWindow.dispatchWheel(createWheelEvent({ metaKey: true }));

  assert.deepEqual(wheelEvent.preventDefaultCallers, ["page-window"]);
});

test("the guard still blocks when a later page window listener ignores Ctrl+wheel", () => {
  const fakeWindow = createFakeWindow();
  installCtrlWheelGuard(fakeWindow);
  const seenByPage = [];
  fakeWindow.addEventListener("wheel", (event) => seenByPage.push(event.defaultPrevented), {
    owner: "page-window",
  });

  const wheelEvent = fakeWindow.dispatchWheel(createWheelEvent({ ctrlKey: true }));

  assert.deepEqual(seenByPage, [false], "the page sees the event before the guard decides");
  assert.deepEqual(wheelEvent.preventDefaultCallers, ["extension"]);
});

test("the guard keeps a single blocker across repeated gestures", () => {
  const fakeWindow = createFakeWindow();
  installCtrlWheelGuard(fakeWindow);

  for (let gestureCount = 0; gestureCount < 3; gestureCount += 1) {
    const wheelEvent = fakeWindow.dispatchWheel(createWheelEvent({ ctrlKey: true }));
    assert.deepEqual(wheelEvent.preventDefaultCallers, ["extension"]);
  }
});
