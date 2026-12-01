// Cancel Ctrl/Cmd + mouse-wheel zoom unless the website handles Ctrl+scroll
// itself. The decision logic lives in `ctrl-wheel-guard.js`, which the manifest
// loads into the same isolated world before this file, at document_start.
installCtrlWheelGuard(window);
