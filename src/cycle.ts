import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getFrontmostApplication, showHUD } from "@raycast/api";

const execFileAsync = promisify(execFile);

// JXA combines the public all-window metadata list with a window-targeted
// SkyLight activation call. AX is used only to identify the current/focused
// window and to filter minimized windows when the app exposes that state.
const cycleScript = String.raw`
function run(argv) {
  var bundleID = argv[0];
  var step = Number(argv[1]);
  var systemEvents = Application("System Events");
  function targetProcess() {
    try {
      var matches = systemEvents.processes.whose({bundleIdentifier: bundleID})();
      if (matches.length !== 1 || !matches[0].frontmost()) return null;
      return matches[0];
    } catch (e) {
      if (/(-1743|not authorized|not allowed)/i.test(String(e))) return "AUTOMATION_DENIED";
      return null;
    }
  }
  var process = targetProcess();
  if (process === "AUTOMATION_DENIED") return "AUTOMATION_DENIED";
  if (!process) return "APP_CHANGED";
  var pid = process.unixId();

  var windows = [];
  try {
    ObjC.import("CoreGraphics");
    ObjC.import("AppKit");
    var infos = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID));
    for (var i = 0; i < infos.length; i++) {
      var info = infos[i];
      if (Number(info.kCGWindowOwnerPID) === pid && Number(info.kCGWindowLayer) === 0) {
        windows.push({
          id: Number(info.kCGWindowNumber),
          onscreen: Boolean(info.kCGWindowIsOnscreen),
          bounds: info.kCGWindowBounds,
          serverOrder: i,
        });
      }
    }
  } catch (e) { return "WINDOW_LIST_FAILED"; }
  if (windows.length === 0) return "NO_WINDOWS";
  windows.sort(function(a, b) { return a.id - b.id; });

  var axByWindowID = {};
  var axDescriptors = [];
  var focusedID = -1;
  try {
    var axWindows = process.windows();
    for (var j = 0; j < axWindows.length; j++) {
      var axWindow = axWindows[j];
      try {
        if (axWindow.attributes.byName("AXSubrole").value() !== "AXStandardWindow") continue;
        var minimized = Boolean(axWindow.attributes.byName("AXMinimized").value());
        var axID = null;
        try {
          var rawID = axWindow.attributes.byName("AXWindowNumber").value();
          if (rawID !== null && rawID !== undefined && rawID !== "") axID = Number(rawID);
        } catch (e) {}
        var isMain = false;
        try { isMain = Boolean(axWindow.attributes.byName("AXMain").value()); } catch (e) {}
        if (axID !== null && Number.isFinite(axID) && axID >= 0) {
          axByWindowID[axID] = {minimized: minimized, object: axWindow};
        } else {
          var position = axWindow.position();
          var size = axWindow.size();
          axDescriptors.push({
            minimized: minimized,
            object: axWindow,
            main: isMain,
            x: Number(position[0]), y: Number(position[1]),
            width: Number(size[0]), height: Number(size[1]),
          });
        }
      } catch (e) {}
    }
    try {
      var focused = process.attributes.byName("AXFocusedWindow").value();
      var rawFocusedID = focused.attributes.byName("AXWindowNumber").value();
      if (rawFocusedID !== null && rawFocusedID !== undefined && rawFocusedID !== "") {
        focusedID = Number(rawFocusedID);
      }
    } catch (e) {}
  } catch (e) {}

  // AXWindowNumber is not consistently exposed. Associate an Accessibility
  // window only when its position and size match one unique server window.
  for (var d = 0; d < axDescriptors.length; d++) {
    var descriptor = axDescriptors[d];
    var matches = windows.filter(function(window) {
      return Math.abs(Number(window.bounds.X) - descriptor.x) <= 1 &&
        Math.abs(Number(window.bounds.Y) - descriptor.y) <= 1 &&
        Math.abs(Number(window.bounds.Width) - descriptor.width) <= 1 &&
        Math.abs(Number(window.bounds.Height) - descriptor.height) <= 1;
    });
    if (matches.length === 1) {
      axByWindowID[matches[0].id] = {minimized: descriptor.minimized, object: descriptor.object};
      if (descriptor.main && focusedID < 0) focusedID = matches[0].id;
    }
  }

  function likelyFullScreen(window) {
    try {
      var screens = $.NSScreen.screens;
      for (var n = 0; n < Number(screens.count); n++) {
        var frame = screens.objectAtIndex(n).frame;
        var width = Number(frame.size.width);
        var height = Number(frame.size.height);
        if (width > 0 && height > 0 &&
            Number(window.bounds.Width) >= width * 0.98 &&
            Number(window.bounds.Height) >= height * 0.98) return true;
      }
    } catch (e) {}
    return false;
  }

  var candidates = [];
  for (var k = 0; k < windows.length; k++) {
    var item = windows[k];
    var ax = axByWindowID[item.id];
    if (ax) {
      if (ax.minimized) continue;
      item.axObject = ax.object;
    } else if (!likelyFullScreen(item)) {
      // The CG list can contain offscreen and minimized windows. Unknown AX
      // entries are only eligible when their bounds strongly match a display.
      continue;
    }
    candidates.push(item);
  }
  if (candidates.length === 0) return "NO_WINDOWS";

  var focusedIndex = candidates.findIndex(function(item) { return item.id === focusedID; });
  if (focusedIndex < 0) {
    // Preserve original CGWindowList front-to-back ordering for the current
    // Space fallback and use the first eligible onscreen window.
    var onscreen = candidates.filter(function(item) { return item.onscreen; })
      .sort(function(a, b) { return a.serverOrder - b.serverOrder; });
    if (onscreen.length) focusedIndex = candidates.indexOf(onscreen[0]);
  }
  if (focusedIndex < 0) return "AMBIGUOUS_FOCUS";
  if (candidates.length === 1) return "ONLY_WINDOW";
  var targetIndex = (focusedIndex + step + candidates.length) % candidates.length;
  var target = candidates[targetIndex];
  var candidateIDs = {};
  candidates.forEach(function(item) { candidateIDs[item.id] = true; });

  function frontWindowID() {
    var onScreenInfos = ObjC.deepUnwrap(
      $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID),
    );
    for (var v = 0; v < onScreenInfos.length; v++) {
      var visibleID = Number(onScreenInfos[v].kCGWindowNumber);
      if (Number(onScreenInfos[v].kCGWindowOwnerPID) === pid &&
          Number(onScreenInfos[v].kCGWindowLayer) === 0 && candidateIDs[visibleID]) {
        return visibleID;
      }
    }
    return null;
  }

  // Check the app again immediately before activating a window so stale
  // frontmost-app information can never target another app.
  process = targetProcess();
  if (process === "AUTOMATION_DENIED") return "AUTOMATION_DENIED";
  if (!process || process.unixId() !== pid) return "APP_CHANGED";
  try {
    if (target.axObject) {
      try { target.axObject.actions.byName("AXRaise").perform(); } catch (e) {}
    }
    // AXRaise is preferred when a window is exposed. The private fallback is
    // window-targeted and does not change Space membership or visibility.
    if (frontWindowID() !== target.id) {
      process = targetProcess();
      if (process === "AUTOMATION_DENIED") return "AUTOMATION_DENIED";
      if (!process || process.unixId() !== pid) return "APP_CHANGED";
      var skyLightBundle = $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/SkyLight.framework");
      if (!skyLightBundle || !skyLightBundle.load) return "FOCUS_FAILED";
      ObjC.bindFunction("SLSMainConnectionID", ["int", []]);
      ObjC.bindFunction("SLSSetFrontWindow", ["int", ["int", "int"]]);
      $.SLSSetFrontWindow($.SLSMainConnectionID(), target.id);
    }

    // The private function's return value does not confirm a Space transition.
    // Poll only this target for a short bounded interval, then fail closed.
    for (var attempt = 0; attempt < 5; attempt++) {
      process = targetProcess();
      if (process === "AUTOMATION_DENIED") return "AUTOMATION_DENIED";
      if (!process || process.unixId() !== pid) return "APP_CHANGED";
      if (frontWindowID() === target.id) return "OK";
      $.NSThread.sleepForTimeInterval(0.08);
    }
    return "FOCUS_FAILED";
  } catch (e) {
    return "FOCUS_FAILED";
  }
}
`;

export async function cycleWindows(step: 1 | -1): Promise<void> {
  try {
    const frontmost = await getFrontmostApplication();
    if (!frontmost.bundleId) {
      await showHUD("Could not identify the frontmost app");
      return;
    }
    const { stdout } = await execFileAsync(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", cycleScript, frontmost.bundleId, String(step)],
      { timeout: 5000, maxBuffer: 1024 * 1024 },
    );
    const result = stdout.trim();
    if (result === "NO_WINDOWS") {
      await showHUD("No eligible windows in the frontmost app");
    } else if (result === "FOCUS_FAILED") {
      await showHUD("Could not focus the selected window");
    } else if (result === "APP_CHANGED") {
      await showHUD("Frontmost app changed; try again");
    } else if (result === "WINDOW_LIST_FAILED") {
      await showHUD("Could not read the window list");
    } else if (result === "AMBIGUOUS_FOCUS") {
      await showHUD("Could not identify the current window safely");
    } else if (result === "AUTOMATION_DENIED") {
      await showHUD("Allow WindowCycle to control System Events in Privacy & Security");
    }
  } catch {
    await showHUD("Window switching failed; check Accessibility access");
  }
}
