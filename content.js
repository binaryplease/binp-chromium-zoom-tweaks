// Cancel Ctrl/Cmd + mouse-wheel zoom before the browser acts on it.
// Registered at document_start, capture phase, non-passive so preventDefault works.
window.addEventListener(
  "wheel",
  function (e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  { passive: false, capture: true }
);
