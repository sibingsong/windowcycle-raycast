import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Cache, closeMainWindow, confirmAlert, getFrontmostApplication, open, showHUD } from "@raycast/api";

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
  ObjC.import("AppKit");
  ObjC.import("CoreGraphics");
  ObjC.import("ApplicationServices");
  ObjC.import("CoreFoundation");
  function trusted() {
    return $.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionTargetBundleIdentifier: bundleID }));
  }
  if (!trusted()) return "ACCESS_DENIED";
  try {
    var result = switchWindow(bundleID, cachedWindowIndex, trusted);
    if (result.indexOf("OK") !== 0 && result !== "ONLY_WINDOW" && !trusted()) return "ACCESS_DENIED";
    return result;
  } catch (error) {
    return trusted() ? "SYSTEM_ERROR" : "ACCESS_DENIED";
  }
}

function switchWindow(bundleID, cachedWindowIndex, trusted) {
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
      if (!matches || !Number(matches.count)) return "APP_CHANGED";
      if (Number(matches.count) === 1) {
        targetRunningApplication = matches.objectAtIndex(0);
      } else {
        // Some apps have multiple processes with the same bundle ID. Only
        // recover a unique visible owner, then verify its focused AX window.
        var visibleOwners = cgArray($.CGWindowListCopyWindowInfo(
          $.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID
        )).filter(function(row) {
          return row.kCGWindowIsOnscreen && Number(row.kCGWindowLayer) === 0;
        }).map(function(row) { return Number(row.kCGWindowOwnerPID); });
        for (var m = 0; m < Number(matches.count); m++) {
          var match = matches.objectAtIndex(m);
          if (visibleOwners.indexOf(Number(ObjC.unwrap(match.processIdentifier))) < 0) continue;
          if (targetRunningApplication) return "AMBIGUOUS_FOCUS";
          targetRunningApplication = match;
        }
        if (!targetRunningApplication) return "APP_CHANGED";
      }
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
  function loadSpaces() {
    var bundle = $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/SkyLight.framework");
    if (!bundle || !bundle.load) return false;
    ObjC.bindFunction("SLSMainConnectionID", ["int", []]);
    ObjC.bindFunction("SLSCopyManagedDisplaySpaces", ["id", ["int"]]);
    ObjC.bindFunction("SLSCopySpacesForWindows", ["id", ["int", "int", "id"]]);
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
  var canReadID = false;
  try {
    ObjC.bindFunction("_AXUIElementGetWindow", ["int", ["id", "unsigned int *"]]);
    canReadID = true;
  } catch (error) { /* Try AXWindowNumber for visible windows. */ }
  function windowID(element) {
    var id = Ref();
    if (canReadID && $._AXUIElementGetWindow(element, id) === 0) return Number(id[0]);
    return Number(axValue(element, "AXWindowNumber")) || -1;
  }
  function sourceStillFocused() {
    var out = Ref();
    return $.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), out) === 0 &&
      out[0] && windowID(ObjC.castRefToObject(out[0])) === focusedID;
  }
  var appElement = $.AXUIElementCreateApplication(pid);
  function axValue(element, attribute) {
    var valueOut = Ref();
    if ($.AXUIElementCopyAttributeValue(element, $(attribute), valueOut) !== 0 || !valueOut[0]) return null;
    return ObjC.unwrap(ObjC.castRefToObject(valueOut[0]));
  }

  var windows = [];
  try {
    var infos = cgArray($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID));
    for (var i = 0; i < infos.length; i++) {
      var info = infos[i];
      if (Number(info.kCGWindowOwnerPID) === pid && Number(info.kCGWindowLayer) === 0) {
        windows.push({
          id: Number(info.kCGWindowNumber),
          onscreen: Boolean(info.kCGWindowIsOnscreen),
          bounds: info.kCGWindowBounds,
          transparent: Number(info.kCGWindowAlpha) === 0,
        });
      }
    }
  } catch (e) { return "WINDOW_LIST_FAILED"; }
  if (windows.length === 0) return "NO_WINDOWS";
  windows.sort(function(a, b) { return a.id - b.id; });

  var displaySpaces;
  var spaceInfo = {};
  try {
    if (!canReadID || !loadSpaces()) throw new Error("Space metadata unavailable");
    var connectionID = $.SLSMainConnectionID();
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
          current: Number(display["Current Space"].ManagedSpaceID) === Number(space.ManagedSpaceID),
        };
      }
    }
    if (!displaySpaces.length || !Object.keys(spaceInfo).length) throw new Error("Empty Space list");
    windows.forEach(function(item) {
      var membership = $.SLSCopySpacesForWindows(connectionID, 7, $([item.id]));
      if (!membership) throw new Error("Missing Space metadata");
      item.spaceIDs = asArray(membership).map(Number).filter(function(id) { return !!spaceInfo[id]; });
    });
    if (!windows.some(function(item) { return item.onscreen && item.spaceIDs.length; })) {
      throw new Error("No active Space");
    }
  } catch (error) {
    displaySpaces = null;
  }

  function standardWindow(element) {
    if (axValue(element, "AXRole") !== "AXWindow" ||
        axValue(element, "AXSubrole") !== "AXStandardWindow") return null;
    var minimized = axValue(element, "AXMinimized");
    return typeof minimized === "boolean" ? {minimized: minimized, object: element} : null;
  }

  var focusedID = -1;
  try {
    var focusedOut = Ref();
    if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), focusedOut) !== 0 || !focusedOut[0]) {
      return "AX_READ_FAILED";
    }
    var focusedElement = ObjC.castRefToObject(focusedOut[0]);
    focusedID = windowID(focusedElement);
    if (focusedID <= 0) return "AX_READ_FAILED";
    var source = standardWindow(focusedElement);
    if (!source || source.minimized) return "AMBIGUOUS_FOCUS";
  } catch (e) { return "AX_READ_FAILED"; }

  function readAXWindows() {
    try {
      var out = Ref();
      if ($.AXUIElementCopyAttributeValue(appElement, $("AXWindows"), out) !== 0 || !out[0]) return null;
      var list = ObjC.castRefToObject(out[0]);
      var byID = {};
      for (var j = 0; j < Number(list.count); j++) {
        var element = list.objectAtIndex(j);
        var id = windowID(element);
        if (id > 0 && id !== focusedID && !byID[id]) byID[id] = standardWindow(element);
      }
      return byID;
    } catch (e) { return null; }
  }
  var axByWindowID = readAXWindows();
  if (!axByWindowID) return "WINDOW_LIST_FAILED";
  axByWindowID[focusedID] = source;

  // Without trustworthy Space metadata, never infer off-screen membership.
  var localOnly = !displaySpaces;
  if (localOnly) {
    if (Number($.NSScreen.screens.count) !== 1) return "SPACE_API_UNAVAILABLE";
    windows = windows.filter(function(item) {
      var ax = axByWindowID[item.id];
      return item.onscreen && ax && !ax.minimized && axValue(ax.object, "AXFullScreen") === false;
    });
    if (windows.length < 2) return "SPACE_API_UNAVAILABLE";
  }

  // The largest window identifies the full-screen host. Smaller windows
  // may be Chromium helpers or independent standard windows.
  var largestByFullScreenSpace = {};
  if (!localOnly) windows.forEach(function(window) {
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
    if (localOnly) {
      item.axObject = ax.object;
      candidates.push(item);
      continue;
    }
    if (!item.spaceIDs.length || ax === null) continue;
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
      if (!isLargest && (!ax || !item.onscreen || item.transparent ||
          axValue(ax.object, "AXFullScreen") !== false)) continue;
      item.spaceID = fullScreenSpaceIDs[0];
      item.displayID = spaceInfo[String(item.spaceID)].displayID;
    } else {
      // AXWindows may list only the active Space. Offscreen desktop entries
      // are provisional until the exact non-minimized AX window is resolved.
      if (!ax) {
        var desktop = spaceInfo[String(item.spaceIDs[0])];
        if (item.onscreen || item.transparent || item.spaceIDs.length !== 1 ||
            desktop.type !== 0 || desktop.current) continue;
      }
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
  // automatically.
  candidates.sort(function(a, b) { return a.id - b.id; });

  var focusedIndex = candidates.findIndex(function(item) { return item.id === focusedID; });
  if (focusedIndex < 0) return "AMBIGUOUS_FOCUS";
  var candidateIDs = {};
  candidates.forEach(function(item) { candidateIDs[item.id] = true; });
  var sourceWindow = candidates[focusedIndex];
  // 量子密信 pins its ordinary companion above the native full-screen
  // host. AXRaise on the host changes focus but cannot uncover it.
  function pinnedPair() {
    if (bundleID !== "com.zdxlz.app" || localOnly || !sourceWindow.onscreen) return null;
    var space = spaceInfo[sourceWindow.spaceID];
    if (!space.current || space.type !== 4) return null;
    var pair = windows.filter(function(item) {
      return item.spaceIDs.length === 1 && item.spaceIDs[0] === space.id &&
        !item.transparent && axByWindowID[item.id];
    });
    if (pair.length !== 2 || pair.indexOf(sourceWindow) < 0) return null;
    if (candidates.some(function(item) {
      return pair.indexOf(item) < 0 && (item.axObject || spaceInfo[item.spaceID].type === 4);
    })) return null;
    var host = pair.find(function(item) {
      return item.onscreen && item.axObject && axValue(item.axObject, "AXFullScreen") === true;
    });
    if (!host) return null;
    var companion = host === pair[0] ? pair[1] : pair[0];
    var ax = axByWindowID[companion.id];
    if (axValue(ax.object, "AXFullScreen") !== false || ax.minimized === companion.onscreen) return null;
    return {host: host, companion: companion, element: ax.object, minimized: ax.minimized};
  }
  var pinned = pinnedPair();
  if (!pinned && candidates.length === 1) return "ONLY_WINDOW";
  if (pinned) candidateIDs[pinned.companion.id] = true;
  var fullScreenSiblings = candidates.filter(function(item) {
    return !localOnly && item.id !== focusedID && item.spaceID === sourceWindow.spaceID &&
      spaceInfo[item.spaceID].type === 4 && item.axObject && item.onscreen && !item.transparent;
  });

  function visibleCandidates() {
    var onScreenInfos = cgArray(
      $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID),
    );
    return onScreenInfos.filter(function(row) {
      return Number(row.kCGWindowOwnerPID) === pid && Number(row.kCGWindowLayer) === 0 &&
        candidateIDs[Number(row.kCGWindowNumber)];
    });
  }
  function frontWindowID() {
    var front = visibleCandidates()[0];
    return front ? Number(front.kCGWindowNumber) : null;
  }

  if (needsForegroundRecovery) {
    // Raycast can remain the system frontmost app after its window is closed.
    // Recover only when the intended app already owns a visible standard
    // window on its display's current Space and Raycast still owns focus.
    if (!isRaycastFrontmost()) return "APP_CHANGED";
    var sourceDisplay = !localOnly && displaySpaces.find(function(display) {
      return String(display["Display Identifier"]) === sourceWindow.displayID;
    });
    if (!localOnly && (!sourceDisplay ||
        Number(sourceDisplay["Current Space"].ManagedSpaceID) !== sourceWindow.spaceID)) return "APP_CHANGED";
    if (!trusted()) return "ACCESS_DENIED";
    var frontID = frontWindowID();
    // A smaller standard window can remain above the focused full-screen host.
    if (frontID !== sourceWindow.id && !fullScreenSiblings.some(function(item) {
      return item.id === frontID;
    })) return "APP_CHANGED";
    if (!sourceWindow.axObject || !sourceWindow.onscreen || !sourceStillFocused() ||
        !isRaycastFrontmost()) return "APP_CHANGED";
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

  function sameFrame(a, b) {
    return a && b && a.Width > 0 && a.Height > 0 && ["X", "Y", "Width", "Height"].every(function(key) {
      return Number.isFinite(a[key]) && a[key] === b[key];
    });
  }

  function togglePinnedCompanion(pair) {
    var element = pair.element;
    var current = standardWindow(element);
    if (!current || current.minimized !== pair.minimized || windowID(element) !== pair.companion.id ||
        windowID(pair.host.axObject) !== pair.host.id) return "WINDOW_REFERENCE_FAILED";
    var expected = pair.minimized ? pair.companion.id : pair.host.id;
    // The minimized CG window retains its pre-minimize frame. AXRaise
    // can reset a zoomed companion to its ordinary size.
    var restoreZoom = pair.minimized && sameFrame(pair.companion.bounds, pair.host.bounds);
    var hostPosition = Ref();
    var hostSize = Ref();
    if (restoreZoom) {
      // Reuse native AX values. Pressing AXZoomButton would animate from
      // the app's default size after the Dock has already restored it.
      if ($.AXUIElementCopyAttributeValue(pair.host.axObject, $("AXPosition"), hostPosition) !== 0 ||
          $.AXUIElementCopyAttributeValue(pair.host.axObject, $("AXSize"), hostSize) !== 0 ||
          !hostPosition[0] || !hostSize[0]) return "ZOOM_FAILED";
    }
    var matchingFrames = 0;
    var button = Ref();
    if (!pair.minimized && ($.AXUIElementCopyAttributeValue(element, $("AXMinimizeButton"), button) !== 0 ||
        !button[0])) return "WINDOW_OBSCURED";
    if (!trusted()) return "ACCESS_DENIED";
    if (!isTargetFrontmost() || !sourceStillFocused() ||
        frontWindowID() !== (pair.minimized ? pair.host.id : pair.companion.id)) return "APP_CHANGED";
    // Setting AXMinimized can report success without hiding the window.
    var result = pair.minimized ? $.AXUIElementPerformAction(element, $("AXRaise")) :
      $.AXUIElementPerformAction(ObjC.castRefToObject(button[0]), $("AXPress"));
    if (result !== 0) return "FOCUS_FAILED";
    if (restoreZoom) {
      // AX already reports the app's reset while the window server may
      // still show the last frame of the Dock animation. Don't wait for CG.
      var position = Ref();
      var size = Ref();
      if ($.AXUIElementCopyAttributeValue(element, $("AXPosition"), position) !== 0 || !position[0] ||
          $.AXUIElementCopyAttributeValue(element, $("AXSize"), size) !== 0 || !size[0]) return "ZOOM_FAILED";
      var origin = ObjC.castRefToObject(hostPosition[0]);
      var dimensions = ObjC.castRefToObject(hostSize[0]);
      if (!$.CFEqual(ObjC.castRefToObject(position[0]), origin) ||
          !$.CFEqual(ObjC.castRefToObject(size[0]), dimensions)) {
        if (!trusted()) return "ACCESS_DENIED";
        if (!isTargetFrontmost() || windowID(element) !== expected) return "APP_CHANGED";
        if ($.AXUIElementSetAttributeValue(element, $("AXPosition"), origin) !== 0 ||
            $.AXUIElementSetAttributeValue(element, $("AXSize"), dimensions) !== 0) {
          return "ZOOM_FAILED";
        }
      }
    }
    for (var attempt = 0; attempt < 23; attempt++) {
      if (!isTargetFrontmost()) return "APP_CHANGED";
      var focus = Ref();
      if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), focus) === 0 && focus[0] &&
          windowID(ObjC.castRefToObject(focus[0])) === expected && axValue(element, "AXMinimized") === !pair.minimized) {
        var visible = visibleCandidates();
        if (visible.length && Number(visible[0].kCGWindowNumber) === expected) {
          if (!pair.minimized) {
            if (!visible.some(function(row) { return Number(row.kCGWindowNumber) === pair.companion.id; })) return "OK";
          } else if (!restoreZoom) {
            return "OK";
          } else if (sameFrame(visible[0].kCGWindowBounds, pair.companion.bounds)) {
            // The first visible frame may precede the app's size reset.
            if (++matchingFrames >= 2) return "OK";
          } else {
            matchingFrames = 0;
          }
        }
      }
      $.NSThread.sleepForTimeInterval(0.08);
    }
    return restoreZoom ? "ZOOM_FAILED" : "FOCUS_FAILED";
  }
  if (pinned) return togglePinnedCompanion(pinned);

  // All provisional candidates share one lookup budget. A confirmed panel
  // or minimized window must not prevent cycling to the next standard window.
  var lookupDeadline = Date.now() + 4000;
  try {
    var unresolvedDesktop = false;
    for (var offset = 1; offset < candidates.length; offset++) {
      var target = candidates[(focusedIndex + offset) % candidates.length];
      // A stale desktop entry may precede a visible sibling. Once lookup
      // fails, never cross Spaces or infer another window's identity.
      if (unresolvedDesktop && (!target.axObject || !target.onscreen ||
          target.spaceID !== candidates[focusedIndex].spaceID)) continue;
      var status = tryTarget(target);
      if (status === "UNRESOLVED_DESKTOP") {
        unresolvedDesktop = true;
        continue;
      }
      if (status !== "INELIGIBLE") return status;
      delete candidateIDs[target.id];
    }
    return unresolvedDesktop ? "WINDOW_REFERENCE_FAILED" : "ONLY_WINDOW";
  } catch (e) { return "FOCUS_FAILED"; }

  function tryTarget(target) {
    if (!isTargetFrontmost()) return "APP_CHANGED";
    var targetDisplay = !localOnly && displaySpaces.filter(function(display) {
      return String(display["Display Identifier"]) === target.displayID;
    })[0];
    var activeWindow = candidates[focusedIndex];
    if (!localOnly && (!targetDisplay || !activeWindow || activeWindow.displayID !== target.displayID)) {
      return "CROSS_DISPLAY_UNSUPPORTED";
    }
    var targetSpace = Number(target.spaceID);
    var sameSpace = localOnly || Number(targetDisplay["Current Space"].ManagedSpaceID) === targetSpace;
    var targetElement = target.axObject || null;
    var targetElementIndex = -1;
    if (!targetElement) {
      try {
        ObjC.bindFunction("_AXUIElementGetData", ["int", ["id", "id *", "unsigned int *"]]);
        ObjC.bindFunction("_AXUIElementCreateWithDataAndPid", ["id", ["id", "unsigned int", "int", "int"]]);
      } catch (error) { return "DIRECT_UNAVAILABLE"; }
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
      var rejectedTarget = false;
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
        if (axValue(possibleElement, "AXRole") !== "AXWindow") return null;
        var subrole = axValue(possibleElement, "AXSubrole");
        var minimized = axValue(possibleElement, "AXMinimized");
        if (minimized === true || (subrole && subrole !== "AXStandardWindow")) rejectedTarget = true;
        if (subrole !== "AXStandardWindow" || minimized !== false) return null;
        return possibleElement;
      }
      if (Number.isInteger(cachedWindowIndex) && cachedWindowIndex > 1024 && cachedWindowIndex <= 25000) {
        targetElement = resolveElementIndex(cachedWindowIndex);
        if (targetElement) targetElementIndex = cachedWindowIndex;
      }
      var triedIndices = {};
      if (cachedWindowIndex > 1024) triedIndices[cachedWindowIndex] = true;
      function tryIndex(elementIndex) {
        if (targetElement || rejectedTarget || Date.now() >= lookupDeadline || elementIndex < 1 || elementIndex > 25000 || triedIndices[elementIndex]) return;
        triedIndices[elementIndex] = true;
        targetElement = resolveElementIndex(elementIndex);
        if (targetElement) targetElementIndex = elementIndex;
      }
      // Keep the short low-index path first; it handles many apps quickly.
      for (var lowIndex = 1; lowIndex <= 128 && !targetElement && !rejectedTarget && Date.now() < lookupDeadline; lowIndex++) {
        tryIndex(lowIndex);
      }
      // AppKit may publish a window after the first AX snapshot. Re-read
      // before spending the remaining search budget on higher indices.
      if (!targetElement && !rejectedTarget) {
        var refreshed = readAXWindows();
        if (!refreshed) return "WINDOW_LIST_FAILED";
        var match = refreshed[target.id];
        if (match === null || (match && match.minimized)) rejectedTarget = true;
        else if (match) targetElement = match.object;
      }
      if (rejectedTarget) return "INELIGIBLE";
      // A missing desktop reference can consume the entire four-second
      // search. Keep the hint, low indices and refresh when a verified
      // sibling is already available in the current full-screen Space.
      if (!targetElement && spaceInfo[targetSpace].type === 0 && fullScreenSiblings.length) {
        return "UNRESOLVED_DESKTOP";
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
        for (var distance = 0; distance <= 192 && !targetElement && !rejectedTarget && Date.now() < lookupDeadline; distance++) {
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
      for (var elementIndex = 129; !targetElement && !rejectedTarget && elementIndex <= 25000 && Date.now() < lookupDeadline; elementIndex++) {
        tryIndex(elementIndex);
      }
      if (rejectedTarget) return "INELIGIBLE";
      if (!targetElement) return spaceInfo[targetSpace].type === 0 ? "UNRESOLVED_DESKTOP" : "WINDOW_REFERENCE_FAILED";
    }

    if (!trusted()) return "ACCESS_DENIED";
    if (!isTargetFrontmost() || !sourceStillFocused()) return "APP_CHANGED";
    var verified = standardWindow(targetElement);
    if (!verified || verified.minimized || windowID(targetElement) !== target.id)
      return "WINDOW_REFERENCE_FAILED";
    function targetVisible() {
      var visible = cgArray($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID));
      return visible.some(function(row) {
        return Number(row.kCGWindowOwnerPID) === pid && Number(row.kCGWindowNumber) === target.id &&
          Number(row.kCGWindowLayer) === 0 && Boolean(row.kCGWindowIsOnscreen);
      });
    }
    if (localOnly || unresolvedDesktop) {
      if (!targetVisible()) return localOnly ? "SPACE_API_UNAVAILABLE" : "WINDOW_REFERENCE_FAILED";
      if (localOnly && axValue(targetElement, "AXFullScreen") !== false) return "SPACE_API_UNAVAILABLE";
    }
    if (!isTargetFrontmost()) return "APP_CHANGED";
    // Raising a full-screen host alone may leave focus on its smaller sibling.
    var sharedFullScreen = sameSpace && !localOnly && spaceInfo[targetSpace].type === 4;
    if (!sameSpace || sharedFullScreen) {
      $.AXUIElementSetAttributeValue(targetElement, $("AXMain"), $.kCFBooleanTrue);
      if (!isTargetFrontmost()) return "APP_CHANGED";
    }
    if ($.AXUIElementPerformAction(targetElement, $("AXRaise")) !== 0) return "FOCUS_FAILED";

    // An on-screen window can be completely covered by a pinned sibling.
    var obscured = false;
    for (var attempt = 0; attempt < 23; attempt++) {
      if (!isTargetFrontmost()) return "APP_CHANGED";
      var focusedAgainOut = Ref();
      if ($.AXUIElementCopyAttributeValue(appElement, $("AXFocusedWindow"), focusedAgainOut) === 0 && focusedAgainOut[0]) {
        if (windowID(ObjC.castRefToObject(focusedAgainOut[0])) === target.id) {
          var frontID = frontWindowID();
          if (frontID === target.id) return targetElementIndex > 1024 ? "OK:" + targetElementIndex : "OK";
          obscured = sharedFullScreen && frontID === activeWindow.id;
        }
      }
      $.NSThread.sleepForTimeInterval(0.08);
    }
    return obscured ? "WINDOW_OBSCURED" : "FOCUS_FAILED";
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
    if (result === "OK" || result === "ONLY_WINDOW") return;
    if (result === "ACCESS_DENIED") {
      const showSettings = await confirmAlert({
        title: "Allow Raycast to control windows",
        message:
          "Enable Raycast in Privacy & Security under Accessibility or Device Control and Data Access, then retry.",
        primaryAction: { title: "Open System Settings" },
        dismissAction: { title: "Cancel" },
      });
      if (showSettings) {
        try {
          await open("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
        } catch {
          await showHUD("Open System Settings → Privacy & Security and allow Raycast to control windows");
        }
      }
      return;
    }
    const messages: Record<string, string> = {
      NO_WINDOWS: "No eligible windows in this app",
      APP_CHANGED: "Focus changed. Switch back and retry",
      AX_READ_FAILED: "Cannot identify the focused window. Focus a standard window and retry",
      WINDOW_LIST_FAILED: "Cannot read the window list. Try again",
      AMBIGUOUS_FOCUS: "Focus a standard window and retry",
      SPACE_API_UNAVAILABLE: "Spaces unavailable. Use two visible desktop windows on one display",
      DIRECT_UNAVAILABLE: "Direct full-screen switching is unavailable on this macOS version",
      WINDOW_REFERENCE_FAILED: "Cannot verify the window. Switch to it manually once, then retry",
      CROSS_DISPLAY_UNSUPPORTED: "Switching requires windows on the same display",
      FOCUS_FAILED: "Could not confirm focus on the target window",
      WINDOW_OBSCURED: "Another window stays on top. Exit full screen and retry",
      ZOOM_FAILED: "Window restored. Use the green button to maximize it",
    };
    await showHUD(messages[result] ?? "Window switching failed. Try again");
  } catch (error) {
    const timedOut = error instanceof Error && "killed" in error && error.killed;
    await showHUD(timedOut ? "Window switching timed out. Try again" : "Could not run the window switcher");
  }
}
