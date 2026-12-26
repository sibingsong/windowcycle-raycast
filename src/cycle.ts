import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getFrontmostApplication, showHUD } from "@raycast/api";

const execFileAsync = promisify(execFile);

// JXA combines public window metadata with existing Space metadata. Native
// Control+Arrow navigation changes Spaces; SkyLight targets a window only
// after its existing Space becomes current. AX identifies focused windows.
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

  ObjC.import("AppKit");
  function loadSkyLight() {
    var bundle = $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/SkyLight.framework");
    if (!bundle || !bundle.load) return false;
    ObjC.bindFunction("SLSMainConnectionID", ["int", []]);
    ObjC.bindFunction("SLSCopyManagedDisplaySpaces", ["id", ["int"]]);
    ObjC.bindFunction("SLSCopySpacesForWindows", ["id", ["int", "int", "id"]]);
    ObjC.bindFunction("SLSSetFrontWindow", ["int", ["int", "int"]]);
    return true;
  }
  function asArray(ref) {
    if (!ref) return [];
    return ObjC.deepUnwrap(ref);
  }
  function cgArray(ref) {
    if (!ref) return [];
    return ObjC.deepUnwrap(ObjC.castRefToObject(ref));
  }
  if (!loadSkyLight()) return "SPACE_API_UNAVAILABLE";
  var connectionID = $.SLSMainConnectionID();

  var windows = [];
  try {
    ObjC.import("CoreGraphics");
    var infos = cgArray($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID));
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

  var displaySpaces;
  var spaceInfo = {};
  try {
    displaySpaces = asArray($.SLSCopyManagedDisplaySpaces(connectionID));
    for (var ds = 0; ds < displaySpaces.length; ds++) {
      var display = displaySpaces[ds];
      var displayID = String(display["Display Identifier"]);
      var spaces = display.Spaces || [];
      for (var si = 0; si < spaces.length; si++) {
        var space = spaces[si];
        spaceInfo[String(space.ManagedSpaceID)] = {
          id: Number(space.ManagedSpaceID),
          type: Number(space.type),
          displayID: displayID,
          order: si,
        };
      }
    }
  } catch (e) { return "SPACE_LIST_FAILED"; }

  // Obtain existing Space membership for each server window. A window with no
  // managed Space is minimized, transient, or otherwise not cycleable.
  for (var wi = 0; wi < windows.length; wi++) {
    try {
      var ids = asArray($.SLSCopySpacesForWindows(connectionID, 7, $([windows[wi].id])));
      windows[wi].spaceIDs = ids.map(function(value) { return Number(value); })
        .filter(function(value) { return Boolean(spaceInfo[String(value)]); });
    } catch (e) {
      windows[wi].spaceIDs = [];
    }
  }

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

  // Treat a native full-screen Space as one window from the selected app.
  // Chromium can expose helper windows in that Space, so keep the largest
  // normal-layer window there and reject smaller companions.
  var largestByFullScreenSpace = {};
  windows.forEach(function(window) {
    window.spaceIDs.forEach(function(spaceID) {
      if (!spaceInfo[String(spaceID)] || spaceInfo[String(spaceID)].type !== 4) return;
      var area = Number(window.bounds.Width) * Number(window.bounds.Height);
      if (!largestByFullScreenSpace[spaceID] || area > largestByFullScreenSpace[spaceID].area) {
        largestByFullScreenSpace[spaceID] = {id: window.id, area: area};
      }
    });
  });

  var candidates = [];
  for (var k = 0; k < windows.length; k++) {
    var item = windows[k];
    var ax = axByWindowID[item.id];
    if (!item.spaceIDs.length) continue;
    if (ax) {
      if (ax.minimized) continue;
      item.axObject = ax.object;
    }
    var fullScreenSpaceIDs = item.spaceIDs.filter(function(spaceID) {
      return spaceInfo[String(spaceID)] && spaceInfo[String(spaceID)].type === 4;
    });
    if (fullScreenSpaceIDs.length) {
      var isLargest = fullScreenSpaceIDs.some(function(spaceID) {
        return largestByFullScreenSpace[spaceID] && largestByFullScreenSpace[spaceID].id === item.id;
      });
      if (!isLargest) continue;
      item.spaceID = fullScreenSpaceIDs[0];
      item.displayID = spaceInfo[String(item.spaceID)].displayID;
    } else {
      // Only Accessibility-confirmed standard windows are eligible in normal
      // Spaces. Layer-zero utilities can be present in the CG window list.
      if (!ax) continue;
      var normalIDs = item.spaceIDs.filter(function(spaceID) {
        return spaceInfo[String(spaceID)] && spaceInfo[String(spaceID)].type !== 4;
      });
      item.spaceID = normalIDs.sort(function(a, b) {
        return spaceInfo[String(a)].order - spaceInfo[String(b)].order;
      })[0];
      if (item.spaceID === undefined) continue;
      item.displayID = spaceInfo[String(item.spaceID)].displayID;
    }
    item.spaceOrder = spaceInfo[String(item.spaceID)].order;
    candidates.push(item);
  }
  if (candidates.length === 0) return "NO_WINDOWS";
  candidates.sort(function(a, b) {
    return a.displayID.localeCompare(b.displayID) || a.spaceOrder - b.spaceOrder || a.id - b.id;
  });

  var focusedIndex = candidates.findIndex(function(item) { return item.id === focusedID; });
  if (focusedIndex < 0) {
    // Prefer the front-to-back app window assigned to its display's active
    // managed Space; only then use the onscreen list as a fallback.
    var activeSpaceCandidates = candidates.filter(function(item) {
      var display = displaySpaces.filter(function(candidateDisplay) {
        return String(candidateDisplay["Display Identifier"]) === item.displayID;
      })[0];
      return display && Number(display["Current Space"].ManagedSpaceID) === item.spaceID;
    }).sort(function(a, b) { return a.serverOrder - b.serverOrder; });
    if (activeSpaceCandidates.length) focusedIndex = candidates.indexOf(activeSpaceCandidates[0]);
    var onscreen = candidates.filter(function(item) { return item.onscreen; })
      .sort(function(a, b) { return a.serverOrder - b.serverOrder; });
    if (focusedIndex < 0 && onscreen.length) focusedIndex = candidates.indexOf(onscreen[0]);
  }
  if (focusedIndex < 0) return "AMBIGUOUS_FOCUS";
  if (candidates.length === 1) return "ONLY_WINDOW";
  var targetIndex = (focusedIndex + step + candidates.length) % candidates.length;
  var target = candidates[targetIndex];
  var candidateIDs = {};
  candidates.forEach(function(item) { candidateIDs[item.id] = true; });

  function frontWindowID() {
    var onScreenInfos = cgArray(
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
    var targetDisplay = displaySpaces.filter(function(display) {
      return String(display["Display Identifier"]) === target.displayID;
    })[0];
    if (!targetDisplay) return "SPACE_LIST_FAILED";
    var activeWindow = candidates[focusedIndex];
    if (!activeWindow || activeWindow.displayID !== target.displayID) return "CROSS_DISPLAY_UNSUPPORTED";
    var currentSpace = Number(targetDisplay["Current Space"].ManagedSpaceID);
    var targetSpace = Number(target.spaceID);
    var startedInTargetSpace = currentSpace === targetSpace;
    var displaySpaceList = targetDisplay.Spaces || [];
    var currentSpaceIndex = displaySpaceList.findIndex(function(space) {
      return Number(space.ManagedSpaceID) === currentSpace;
    });
    var targetSpaceIndex = displaySpaceList.findIndex(function(space) {
      return Number(space.ManagedSpaceID) === targetSpace;
    });
    if (currentSpaceIndex < 0 || targetSpaceIndex < 0) return "SPACE_LIST_FAILED";
    if (currentSpace !== targetSpace) {
      var preferences = $.NSUserDefaults.standardUserDefaults
        .persistentDomainForName("com.apple.symbolichotkeys");
      var hotkeys = preferences && ObjC.deepUnwrap(preferences).AppleSymbolicHotKeys;
      if (!hotkeys) return "SPACE_HOTKEY_UNAVAILABLE";
      function expectedSpaceHotkey(id, arrowCode) {
        var entry = hotkeys[String(id)];
        var params = entry && entry.value && entry.value.parameters;
        if (!entry || Number(entry.enabled) !== 1) return false;
        // macOS commonly stores only the enabled flag for default shortcuts.
        // If customized parameters are present, require the expected arrow
        // key and Control modifier (NSEventModifierFlagControl = 262144).
        return !params || (Number(params[1]) === arrowCode && Number(params[2]) === 262144);
      }
      if (!expectedSpaceHotkey(79, 123) || !expectedSpaceHotkey(81, 124)) {
        return "SPACE_HOTKEY_CUSTOMIZED";
      }
      var direction = targetSpaceIndex > currentSpaceIndex ? 1 : -1;
      var numberOfSteps = Math.abs(targetSpaceIndex - currentSpaceIndex);
      if (numberOfSteps > 8) return "SPACE_DISTANCE_UNSUPPORTED";
      for (var nav = 0; nav < numberOfSteps; nav++) {
        var beforeDisplays = asArray($.SLSCopyManagedDisplaySpaces(connectionID));
        var beforeDisplay = beforeDisplays.filter(function(display) {
          return String(display["Display Identifier"]) === target.displayID;
        })[0];
        if (!beforeDisplay) return "SPACE_LIST_FAILED";
        var beforeSpaces = beforeDisplay.Spaces || [];
        if (beforeSpaces.length !== displaySpaceList.length ||
            Number(beforeDisplay["Current Space"].ManagedSpaceID) !== currentSpace ||
            Number(beforeSpaces[targetSpaceIndex].ManagedSpaceID) !== targetSpace) {
          return "SPACE_ORDER_CHANGED";
        }
        var expectedIndex = currentSpaceIndex + direction;
        var expectedSpaceID = Number(beforeSpaces[expectedIndex].ManagedSpaceID);
        try {
          systemEvents.keyCode(direction > 0 ? 124 : 123, {using: "control down"});
        } catch (e) {
          if (/(-1743|not authorized|not allowed)/i.test(String(e))) return "AUTOMATION_DENIED";
          return "SPACE_SWITCH_FAILED";
        }
        var moved = false;
        for (var wait = 0; wait < 25; wait++) {
          var currentDisplays = asArray($.SLSCopyManagedDisplaySpaces(connectionID));
          var currentDisplayState = currentDisplays.filter(function(display) {
            return String(display["Display Identifier"]) === target.displayID;
          })[0];
          if (!currentDisplayState) return "SPACE_LIST_FAILED";
          var observedSpaceID = Number(currentDisplayState["Current Space"].ManagedSpaceID);
          if (observedSpaceID === expectedSpaceID) {
            moved = true;
            currentSpace = observedSpaceID;
            currentSpaceIndex = expectedIndex;
            targetDisplay = currentDisplayState;
            displaySpaceList = currentDisplayState.Spaces || displaySpaceList;
            break;
          }
          if (observedSpaceID !== currentSpace) return "SPACE_ORDER_CHANGED";
          $.NSThread.sleepForTimeInterval(0.08);
        }
        if (!moved) return "SPACE_SWITCH_FAILED";
        // Let Mission Control finish the transition before the next key or
        // foreground-app check. Intermediate Spaces may foreground other apps.
        $.NSThread.sleepForTimeInterval(0.25);
        var settledDisplays = asArray($.SLSCopyManagedDisplaySpaces(connectionID));
        var settledDisplay = settledDisplays.filter(function(display) {
          return String(display["Display Identifier"]) === target.displayID;
        })[0];
        if (!settledDisplay || Number(settledDisplay["Current Space"].ManagedSpaceID) !== currentSpace) {
          return "SPACE_ORDER_CHANGED";
        }
        targetDisplay = settledDisplay;
        displaySpaceList = settledDisplay.Spaces || displaySpaceList;
      }
    }

    process = targetProcess();
    if (process === "AUTOMATION_DENIED") return "AUTOMATION_DENIED";
    if (!process || process.unixId() !== pid) return "APP_CHANGED";
    if (target.axObject) {
      try { target.axObject.actions.byName("AXRaise").perform(); } catch (e) {}
    }
    // AXRaise is preferred when a window is exposed. The private fallback is
    // window-targeted and does not change Space membership or visibility.
    if (frontWindowID() !== target.id && startedInTargetSpace) {
      process = targetProcess();
      if (process === "AUTOMATION_DENIED") return "AUTOMATION_DENIED";
      if (!process || process.unixId() !== pid) return "APP_CHANGED";
      $.SLSSetFrontWindow($.SLSMainConnectionID(), target.id);
    }
    if (!startedInTargetSpace && frontWindowID() !== target.id) return "FOCUS_FAILED";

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
      { timeout: 25000, maxBuffer: 1024 * 1024 },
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
    } else if (result === "SPACE_API_UNAVAILABLE" || result === "SPACE_LIST_FAILED") {
      await showHUD("Could not read the app's Spaces");
    } else if (result === "SPACE_SWITCH_FAILED") {
      await showHUD("Could not switch to the selected window's Space");
    } else if (result === "CROSS_DISPLAY_UNSUPPORTED") {
      await showHUD("Window is on another display; move to that display first");
    } else if (result === "SPACE_HOTKEY_UNAVAILABLE" || result === "SPACE_HOTKEY_CUSTOMIZED") {
      await showHUD("Enable the default Control Arrow Space shortcuts");
    } else if (result === "SPACE_DISTANCE_UNSUPPORTED") {
      await showHUD("Selected window is too many Spaces away");
    } else if (result === "SPACE_ORDER_CHANGED") {
      await showHUD("Spaces changed during switching; try again");
    }
  } catch {
    await showHUD("Window switching failed; check Accessibility access");
  }
}
