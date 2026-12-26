import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Cache, closeMainWindow, getFrontmostApplication, showHUD } from "@raycast/api";

const execFileAsync = promisify(execFile);
const windowIndexCacheKey = "last-high-index";
let windowIndexCache: Cache | undefined;
try {
  windowIndexCache = new Cache({ namespace: "window-index-hint" });
} catch {
  // Cache is an optional speed hint; switching remains correct without it.
}

function readWindowIndexHint(): string {
  try {
    const value = windowIndexCache?.get(windowIndexCacheKey);
    const index = Number(value);
    return Number.isInteger(index) && index > 1024 && index <= 25000 ? String(index) : "";
  } catch {
    return "";
  }
}

// JXA combines public window metadata with existing Space metadata. AX
// references target a selected window directly, including across Spaces.
const cycleScript = String.raw`
function run(argv) {
  var bundleID = argv[0];
  var cachedWindowIndex = Number(argv[1]);
  if (!Number.isInteger(cachedWindowIndex) || cachedWindowIndex <= 1024 || cachedWindowIndex > 25000) {
    cachedWindowIndex = -1;
  }
  function frontmostInfo() {
    try {
      var app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      if (!app) return null;
      return {
        bundleID: ObjC.unwrap(app.bundleIdentifier),
        pid: Number(ObjC.unwrap(app.processIdentifier)),
      };
    } catch (e) { return null; }
  }
  ObjC.import("AppKit");
  ObjC.import("ApplicationServices");
  ObjC.import("CoreFoundation");
  function pumpRunLoop(seconds) {
    var deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
    }
  }
  var active = frontmostInfo();
  if (!active) return "APP_CHANGED";
  var raycastWasFrontmost = active.bundleID === "com.raycast.macos";
  var needsForegroundRecovery = false;
  var targetRunningApplication = null;
  var pid;
  if (active.bundleID !== bundleID) {
    if (!raycastWasFrontmost) return "APP_CHANGED";
    var handoffDeadline = Date.now() + 50;
    while (Date.now() < handoffDeadline) {
      pumpRunLoop(0.05);
      active = frontmostInfo();
      if (!active) return "APP_CHANGED";
      if (active.bundleID === bundleID) break;
      if (active.bundleID !== "com.raycast.macos") return "APP_CHANGED";
    }
    if (active && active.bundleID === bundleID) {
      pid = active.pid;
      targetRunningApplication = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    } else {
      var matches = $.NSRunningApplication.runningApplicationsWithBundleIdentifier($(bundleID));
      if (!matches || Number(matches.count) !== 1) return "APP_CHANGED";
      targetRunningApplication = matches.objectAtIndex(0);
      pid = Number(ObjC.unwrap(targetRunningApplication.processIdentifier));
      needsForegroundRecovery = true;
    }
  } else {
    pid = active.pid;
    targetRunningApplication = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  }
  function isTargetFrontmost() {
    var current = frontmostInfo();
    return Boolean(current && current.bundleID === bundleID && current.pid === pid);
  }
  function isRaycastFrontmost() {
    var current = frontmostInfo();
    return Boolean(current && current.bundleID === "com.raycast.macos");
  }
  function loadSkyLight() {
    var bundle = $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/SkyLight.framework");
    if (!bundle || !bundle.load) return false;
    ObjC.bindFunction("SLSMainConnectionID", ["int", []]);
    ObjC.bindFunction("SLSCopyManagedDisplaySpaces", ["id", ["int"]]);
    ObjC.bindFunction("SLSCopySpacesForWindows", ["id", ["int", "int", "id"]]);
    ObjC.bindFunction("_AXUIElementGetData", ["int", ["id", "id *", "unsigned int *"]]);
    ObjC.bindFunction("_AXUIElementCreateWithDataAndPid", ["id", ["id", "unsigned int", "int", "int"]]);
    ObjC.bindFunction("_AXUIElementGetWindow", ["int", ["id", "unsigned int *"]]);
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
  var appElement = $.AXUIElementCreateApplication(pid);
  function axValue(element, attribute) {
    var valueOut = Ref();
    if ($.AXUIElementCopyAttributeValue(element, $(attribute), valueOut) !== 0 || !valueOut[0]) return null;
    return ObjC.unwrap(ObjC.castRefToObject(valueOut[0]));
  }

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
  var focusedID = -1;
  try {
    var axWindowsOut = Ref();
    var windowsStatus = $.AXUIElementCopyAttributeValue(appElement, $("AXWindows"), axWindowsOut);
    if (windowsStatus === 0 && axWindowsOut[0]) {
      var axWindows = ObjC.castRefToObject(axWindowsOut[0]);
      for (var j = 0; j < Number(axWindows.count); j++) {
        var axWindow = axWindows.objectAtIndex(j);
        var axIDOut = Ref();
        var axID = null;
        if ($._AXUIElementGetWindow(axWindow, axIDOut) === 0) {
          axID = Number(axIDOut[0]);
        } else {
          var fallbackID = axValue(axWindow, "AXWindowNumber");
          if (fallbackID !== null && Number.isFinite(Number(fallbackID))) axID = Number(fallbackID);
        }
        if (axID === null || !Number.isFinite(axID) ||
            axValue(axWindow, "AXRole") !== "AXWindow" ||
            axValue(axWindow, "AXSubrole") !== "AXStandardWindow") continue;
        var minimizedValue = axValue(axWindow, "AXMinimized");
        if (minimizedValue === null) continue;
        axByWindowID[axID] = {minimized: Boolean(minimizedValue), object: axWindow};
      }
    }
    var focusedOut = Ref();
    if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), focusedOut) === 0 && focusedOut[0]) {
      var focusedElement = ObjC.castRefToObject(focusedOut[0]);
      var focusedIDOut = Ref();
      if ($._AXUIElementGetWindow(focusedElement, focusedIDOut) === 0) focusedID = Number(focusedIDOut[0]);
      else {
        var fallbackFocusedID = axValue(focusedElement, "AXWindowNumber");
        if (fallbackFocusedID !== null && Number.isFinite(Number(fallbackFocusedID))) focusedID = Number(fallbackFocusedID);
      }
      if (focusedID >= 0 && !axByWindowID[focusedID] &&
          axValue(focusedElement, "AXRole") === "AXWindow" &&
          axValue(focusedElement, "AXSubrole") === "AXStandardWindow") {
        var focusedMinimized = axValue(focusedElement, "AXMinimized");
        if (focusedMinimized !== null) {
          axByWindowID[focusedID] = {minimized: Boolean(focusedMinimized), object: focusedElement};
        }
      }
    }
  } catch (e) {}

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
  // Window-server IDs provide a stable cycle order when macOS reorders Spaces
  // automatically. Space order remains separately available for navigation.
  candidates.sort(function(a, b) { return a.id - b.id; });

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
  var targetIndex = (focusedIndex + 1) % candidates.length;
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

  if (needsForegroundRecovery) {
    // Raycast can remain the system frontmost app after its window is closed.
    // Recover only when the intended app already owns a visible standard
    // window on its display's current Space and Raycast still owns focus.
    if (!isRaycastFrontmost()) return "APP_CHANGED";
    var sourceWindow = candidates[focusedIndex];
    var sourceDisplay = sourceWindow && displaySpaces.filter(function(display) {
      return String(display["Display Identifier"]) === sourceWindow.displayID;
    })[0];
    var sourceAX = null;
    var sourceAXIsStandard = false;
    if (sourceWindow) {
      var sourceAppElement = $.AXUIElementCreateApplication(pid);
      var sourceFocusedOut = Ref();
      if ($.AXUIElementCopyAttributeValue(sourceAppElement, $("AXFocusedWindow"), sourceFocusedOut) === 0 && sourceFocusedOut[0]) {
        var sourceFocusedElement = ObjC.castRefToObject(sourceFocusedOut[0]);
        var sourceWindowIDOut = Ref();
        if ($._AXUIElementGetWindow(sourceFocusedElement, sourceWindowIDOut) === 0 &&
            Number(sourceWindowIDOut[0]) === sourceWindow.id) {
          function sourceAXValue(attribute) {
            var valueOut = Ref();
            if ($.AXUIElementCopyAttributeValue(sourceFocusedElement, $(attribute), valueOut) !== 0 || !valueOut[0]) return null;
            return ObjC.unwrap(ObjC.castRefToObject(valueOut[0]));
          }
          sourceAXIsStandard = sourceAXValue("AXRole") === "AXWindow" &&
            sourceAXValue("AXSubrole") === "AXStandardWindow" && sourceAXValue("AXMinimized") === false;
          sourceAX = sourceFocusedElement;
        }
      }
    }
    if (!sourceWindow || !sourceAX || !sourceAXIsStandard || !sourceWindow.onscreen || !sourceDisplay ||
        Number(sourceDisplay["Current Space"].ManagedSpaceID) !== Number(sourceWindow.spaceID) ||
        frontWindowID() !== sourceWindow.id) return "APP_CHANGED";
    targetRunningApplication.activateWithOptions(0);
    var activationDeadline = Date.now() + 1200;
    while (Date.now() < activationDeadline) {
      pumpRunLoop(0.05);
      active = frontmostInfo();
      if (active && active.bundleID === bundleID && active.pid === pid) break;
      if (!active || active.bundleID !== "com.raycast.macos") return "APP_CHANGED";
    }
    if (!isTargetFrontmost()) return "APP_CHANGED";
    needsForegroundRecovery = false;
  }

  // Check the app again immediately before creating and raising an AX ref so
  // stale frontmost-app information can never target another app.
  if (!isTargetFrontmost()) return "APP_CHANGED";
  try {
    var targetDisplay = displaySpaces.filter(function(display) {
      return String(display["Display Identifier"]) === target.displayID;
    })[0];
    var activeWindow = candidates[focusedIndex];
    if (!targetDisplay || !activeWindow || activeWindow.displayID !== target.displayID) {
      return "CROSS_DISPLAY_UNSUPPORTED";
    }
    var targetSpace = Number(target.spaceID);
    var sameSpace = Number(targetDisplay["Current Space"].ManagedSpaceID) === targetSpace;
    var targetElement = target.axObject || null;
    var targetElementIndex = -1;
    if (!sameSpace || !targetElement) {
      // AX element indices are distinct from CGWindowIDs. Generate short-lived
      // references from the target PID's focused-window data type, then accept
      // only the candidate that resolves back to the exact server window ID.
      var focusedOut = Ref();
      if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), focusedOut) !== 0 || !focusedOut[0]) {
        return "FOCUS_FAILED";
      }
      var focusedElement = ObjC.castRefToObject(focusedOut[0]);
      var seedDataOut = Ref();
      var seedTypeOut = Ref();
      if ($._AXUIElementGetData(focusedElement, seedDataOut, seedTypeOut) !== 0 ||
          !seedDataOut[0] || Number(seedDataOut[0].length) !== 8) {
        return "FOCUS_FAILED";
      }
      var seedType = Number(seedTypeOut[0]);
      function elementIndexFromData(data) {
        if (!data || Number(data.length) !== 8) return -1;
        var encoded = ObjC.unwrap(data.base64EncodedStringWithOptions(0));
        if (typeof encoded !== "string" || encoded.length !== 12 || encoded.slice(3) !== "AAAAAAAA=") return -1;
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var first = alphabet.indexOf(encoded.charAt(0));
        var second = alphabet.indexOf(encoded.charAt(1));
        var third = alphabet.indexOf(encoded.charAt(2));
        if (first < 0 || second < 0 || third < 0 || (third & 3) !== 0) return -1;
        var byte0 = (first << 2) | (second >> 4);
        var byte1 = ((second & 15) << 4) | (third >> 2);
        return byte0 + byte1 * 256;
      }
      function resolveElementIndex(elementIndex) {
        var targetBytes = $.NSMutableData.dataWithLength(8);
        $.NSNumber.numberWithUnsignedLongLong(elementIndex).getValue(targetBytes.mutableBytes);
        if (Number(targetBytes.length) !== 8) return null;
        var possibleElement = $._AXUIElementCreateWithDataAndPid(targetBytes, seedType, pid, 0);
        if (!possibleElement) return null;
        var resolvedWindowID = Ref();
        if ($._AXUIElementGetWindow(possibleElement, resolvedWindowID) !== 0 ||
            Number(resolvedWindowID[0]) !== target.id) return null;
        var resolvedPID = Ref();
        if ($.AXUIElementGetPid(possibleElement, resolvedPID) !== 0 || Number(resolvedPID[0]) !== pid) return null;
        // A window can have child AX elements with the same server ID. Accept
        // only the exact standard, non-minimized window element.
        var possibleMinimized = axValue(possibleElement, "AXMinimized");
        if (axValue(possibleElement, "AXRole") !== "AXWindow" ||
            axValue(possibleElement, "AXSubrole") !== "AXStandardWindow" ||
            possibleMinimized !== false) return null;
        return possibleElement;
      }
      if (Number.isInteger(cachedWindowIndex) && cachedWindowIndex > 1024 && cachedWindowIndex <= 25000) {
        targetElement = resolveElementIndex(cachedWindowIndex);
        if (targetElement) targetElementIndex = cachedWindowIndex;
      }
      var lookupDeadline = Date.now() + 4000;
      var triedIndices = {};
      if (cachedWindowIndex > 1024) triedIndices[cachedWindowIndex] = true;
      function tryIndex(elementIndex) {
        if (targetElement || Date.now() >= lookupDeadline || elementIndex < 1 || elementIndex > 25000 || triedIndices[elementIndex]) return;
        triedIndices[elementIndex] = true;
        targetElement = resolveElementIndex(elementIndex);
        if (targetElement) targetElementIndex = elementIndex;
      }
      // Keep the short low-index path first; it handles many apps quickly.
      for (var lowIndex = 1; lowIndex <= 128 && !targetElement && Date.now() < lookupDeadline; lowIndex++) {
        tryIndex(lowIndex);
      }
      if (!targetElement && Date.now() < lookupDeadline) {
        var contextIndices = [];
        function rememberElementIndex(element) {
          if (!element) return;
          try {
            var dataOut = Ref();
            var dataTypeOut = Ref();
            if ($._AXUIElementGetData(element, dataOut, dataTypeOut) !== 0) return;
            var index = elementIndexFromData(dataOut[0]);
            if (index > 0 && index <= 25000 && contextIndices.indexOf(index) < 0) contextIndices.push(index);
          } catch (e) {}
        }
        if (bundleID === "com.google.Chrome") {
          rememberElementIndex(focusedElement);
          try {
            var focusedUIOut = Ref();
            if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedUIElement"), focusedUIOut) === 0 && focusedUIOut[0]) {
              rememberElementIndex(ObjC.castRefToObject(focusedUIOut[0]));
            }
          } catch (e) {}
          ["AXCloseButton", "AXMinimizeButton", "AXZoomButton"].forEach(function(attribute) {
            try {
              var controlOut = Ref();
              if ($.AXUIElementCopyAttributeValue(focusedElement, $(attribute), controlOut) === 0 && controlOut[0]) {
                rememberElementIndex(ObjC.castRefToObject(controlOut[0]));
              }
            } catch (e) {}
          });
        }
        for (var distance = 0; distance <= 192 && !targetElement && Date.now() < lookupDeadline; distance++) {
          for (var centerIndex = 0; centerIndex < contextIndices.length && !targetElement; centerIndex++) {
            var center = contextIndices[centerIndex];
            if (distance === 0) {
              tryIndex(center);
            } else {
              tryIndex(center + distance);
              tryIndex(center - distance);
            }
          }
        }
      }
      // Complete the bounded fallback when locality hints did not find a match.
      for (var elementIndex = 129; !targetElement && elementIndex <= 25000 && Date.now() < lookupDeadline; elementIndex++) {
        tryIndex(elementIndex);
      }
      if (!targetElement) return "WINDOW_REFERENCE_FAILED";
    }

    // Same-Space windows already in AXWindows use the fast accessibility path.
    // Off-Space references are explicitly made main before raising.
    if (!sameSpace && targetElement) {
      if (!isTargetFrontmost()) return "APP_CHANGED";
      $.AXUIElementSetAttributeValue(targetElement, $("AXMain"), $.kCFBooleanTrue);
    }
    if (!isTargetFrontmost()) return "APP_CHANGED";
    if (target.axObject && sameSpace) {
      if ($.AXUIElementPerformAction(target.axObject, $("AXRaise")) !== 0) return "FOCUS_FAILED";
    } else if ($.AXUIElementPerformAction(targetElement, $("AXRaise")) !== 0) {
      return "FOCUS_FAILED";
    }

    // Confirm both AX focus and server visibility for the exact target ID.
    for (var attempt = 0; attempt < 23; attempt++) {
      if (!isTargetFrontmost()) return "APP_CHANGED";
      var focusedAgainOut = Ref();
      if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), focusedAgainOut) === 0 && focusedAgainOut[0]) {
        var focusedAgainID = Ref();
        if ($._AXUIElementGetWindow(ObjC.castRefToObject(focusedAgainOut[0]), focusedAgainID) === 0 &&
            Number(focusedAgainID[0]) === target.id && frontWindowID() === target.id) {
          return targetElementIndex > 1024 ? "OK:" + targetElementIndex : "OK";
        }
      }
      $.NSThread.sleepForTimeInterval(0.08);
    }
    return "FOCUS_FAILED";
  } catch (e) {
    return "FOCUS_FAILED";
  }
}
`;

export async function cycleWindows(): Promise<void> {
  try {
    const frontmost = await getFrontmostApplication();
    if (!frontmost.bundleId) {
      await showHUD("Could not identify the frontmost app");
      return;
    }
    await closeMainWindow();
    const { stdout } = await execFileAsync(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", cycleScript, frontmost.bundleId, readWindowIndexHint()],
      { timeout: 25000, maxBuffer: 1024 * 1024 },
    );
    const [result, indexHint] = stdout.trim().split(":");
    const parsedHint = Number(indexHint);
    if (result === "OK" && Number.isInteger(parsedHint) && parsedHint > 1024) {
      try {
        windowIndexCache?.set(windowIndexCacheKey, String(parsedHint));
      } catch {
        // Cache failures never affect a verified window switch.
      }
    }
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
    } else if (result === "WINDOW_REFERENCE_FAILED") {
      await showHUD("Could not resolve the selected window safely");
    } else if (result === "CROSS_DISPLAY_UNSUPPORTED") {
      await showHUD("Window is on another display; move to that display first");
    }
  } catch {
    await showHUD("Window switching failed; check Accessibility access");
  }
}
