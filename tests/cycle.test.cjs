const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../src/cycle.ts"), "utf8");
const script = source.split("String.raw`")[1].split("`;")[0];

// Exercise the actual embedded script with a simulated macOS window server.
// Raising a window changes front-to-back order on every invocation.
function desktop(ids, minimized = [], separateSpaces = false, probes = [], chrome, options = {}) {
  const bundle = options.bundle ?? (chrome ? "com.google.Chrome" : "test.app");
  let order = [...ids];
  const attributes = (values) => ({ byName: (name) => ({ value: () => values[name] }) });
  const window = (id) => ({
    attributes: attributes({ AXFullScreen: separateSpaces && id !== options.desktopID && !options.ordinaryIDs?.includes(id), AXRole: "AXWindow", AXWindowNumber: id, AXSubrole: options.subroles?.[id] ?? "AXStandardWindow", get AXMinimized() { return minimized.includes(id); } }),
    actions: { byName: (action) => ({ perform() {
      assert.equal(action, "AXRaise");
      order = [id, ...order.filter((other) => other !== id)];
    } }) },
  });
  const process = {
    windows: () => {
      const listed = options.axIDs ?? (separateSpaces && !options.allAXWindows ? order.slice(0, 1) : order);
      return listed.map(window);
    },
    get attributes() { return attributes({ AXFocusedWindow: window(order[0]) }); },
  };
  const identity = (value) => value;
  const bridge = Object.assign((value) => value, {
    NSWorkspace: { sharedWorkspace: { frontmostApplication: { bundleIdentifier: bundle, processIdentifier: 42 } } },
    AXIsProcessTrustedWithOptions: () => true,
    NSThread: { sleepForTimeInterval() {} },
    NSScreen: { screens: { count: 1 } },
    AXUIElementCreateApplication: () => process,
    _AXUIElementGetData: (element, data, kind) => {
      const bytes = Buffer.alloc(8);
      bytes.writeBigUInt64LE(BigInt(element.index ?? 51));
      data[0] = { length: 8, base64EncodedStringWithOptions: () => bytes.toString("base64") };
      kind[0] = 77;
      return 0;
    },
    NSMutableData: { dataWithLength: (length) => ({ length, mutableBytes: {} }) },
    NSNumber: { numberWithUnsignedLongLong: (i) => ({ getValue: (buffer) => { buffer.index = i; } }) },
    _AXUIElementCreateWithDataAndPid: (data) => {
      // A scroll view and its host share a window number in WeCom.
      const index = data.mutableBytes.index;
      probes.push(index);
      if (chrome) {
        if (index === chrome.target) return window(ids[1]);
        if (index === chrome.control) {
          return { attributes: attributes({ AXWindowNumber: ids[1], AXRole: "AXButton" }) };
        }
        return null;
      }
      if (index === 1800) return window(order[0]);
      if (index === 1801) return { attributes: attributes({ AXWindowNumber: ids[1], AXRole: "AXScrollArea" }) };
      if (index === 1802) return window(ids[1]);
      const id = ids[Math.floor((index - 1) / 2)] ?? -1;
      if (index % 2) return { attributes: attributes({ AXWindowNumber: id, AXRole: "AXScrollArea" }) };
      return window(id);
    },
    AXUIElementGetPid: (_element, result) => { result[0] = 42; return 0; },
    AXUIElementSetAttributeValue: () => 0,
    AXUIElementPerformAction: (element, action) => { element.actions.byName(action).perform(); return 0; },
    AXUIElementCopyAttributeValue: (root, attribute, result) => {
      if (chrome && attribute === "AXCloseButton" && chrome.control) {
        result[0] = { index: chrome.control };
        return 0;
      }
      if (attribute === "AXWindows") {
        const windows = root.windows();
        result[0] = { count: windows.length, objectAtIndex: (i) => windows[i] };
        return 0;
      }
      result[0] = root.attributes.byName(attribute).value();
      if (attribute === "AXMinimized" || attribute === "AXFullScreen") result[0] = { bool: result[0] };
      return 0;
    },
    _AXUIElementGetWindow: (element, result) => {
      result[0] = element.attributes.byName("AXWindowNumber").value();
      return 0;
    },
    NSBundle: { bundleWithPath: () => ({ load: true }) },
    SLSMainConnectionID: () => 1,
    SLSCopyManagedDisplaySpaces: () => [{
      "Display Identifier": "test", "Current Space": { ManagedSpaceID: separateSpaces ? order[0] : 1 },
      Spaces: separateSpaces ? [10, 99, 20, 30].map((id) => ({ ManagedSpaceID: id, type: id === options.desktopID ? 0 : 4 })) : [{ ManagedSpaceID: 1, type: 0 }],
    }],
    SLSCopySpacesForWindows: (_conn, _mask, numbers) => separateSpaces ? numbers : [1],
    CGWindowListCopyWindowInfo: () => order.map((id) => ({
      kCGWindowOwnerPID: 42, kCGWindowLayer: 0, kCGWindowNumber: id,
      kCGWindowIsOnscreen: separateSpaces ? id === order[0] : !minimized.includes(id), kCGWindowBounds: { Width: 800, Height: 600 },
    })),
  });
  options.setup?.(bridge);
  const run = vm.runInNewContext(script + "\nrun", {
    $: bridge, Ref: () => [],
    ObjC: { import() {}, bindFunction(name) { if (options.missing === name) throw new Error(name); }, castRefToObject: identity, deepUnwrap: identity, unwrap: (value) => value.bool ?? value },
  });
  return (hint = "") => {
    const result = run([bundle, String(hint)]);
    assert.equal(result.split(":")[0], options.expected ?? (ids.length === 1 ? "ONLY_WINDOW" : "OK"));
    return order[0];
  };
}

test("cycles through all windows, skips minimized windows and wraps twice", () => {
  const cycle = desktop([10, 30, 15, 20], [15]);
  assert.deepEqual(Array.from({ length: 6 }, cycle), [20, 30, 10, 20, 30, 10]);
});

test("one window stays in place and two alternate", () => {
  assert.equal(desktop([1])(), 1);
  const cycle = desktop([2, 1]);
  assert.deepEqual([cycle(), cycle()], [1, 2]);
});

function sharedFullScreenSpace(b) {
  b.SLSCopyManagedDisplaySpaces = () => [{
    "Display Identifier": "test", "Current Space": { ManagedSpaceID: 10 },
    Spaces: [{ ManagedSpaceID: 10, type: 4 }, { ManagedSpaceID: 1, type: 0 }],
  }];
  b.SLSCopySpacesForWindows = (_conn, _mask, [id]) => [id === 20 ? 1 : 10];
  const windows = b.CGWindowListCopyWindowInfo;
  b.CGWindowListCopyWindowInfo = () => windows().map((row) => ({
    ...row, kCGWindowIsOnscreen: row.kCGWindowNumber !== 20,
    kCGWindowBounds: { Width: row.kCGWindowNumber === 10 ? 1200 : 800, Height: 600 },
  }));
}

test("a visible standard window can share a Space with a larger full-screen window", () => {
  let mainID;
  const cycle = desktop([30, 10], [], true, [], undefined, {
    allAXWindows: true, desktopID: 30, setup(b) {
      sharedFullScreenSpace(b);
      const raise = b.AXUIElementPerformAction;
      const id = (element) => element.attributes.byName("AXWindowNumber").value();
      b.AXUIElementSetAttributeValue = (element, attr) => {
        if (attr === "AXMain") mainID = id(element);
        return 0;
      };
      // Raising the host alone can succeed without transferring focus.
      b.AXUIElementPerformAction = (element, action) =>
        id(element) === 10 && mainID !== 10 ? 0 : raise(element, action);
    },
  });
  assert.deepEqual([cycle(), cycle()], [10, 30]);
});

test("focus alone is insufficient when the companion still covers the host", () => {
  const cycle = desktop([30, 10], [], true, [], undefined, {
    allAXWindows: true, desktopID: 30, expected: "WINDOW_OBSCURED", setup(b) {
      sharedFullScreenSpace(b);
      const windows = b.CGWindowListCopyWindowInfo;
      b.CGWindowListCopyWindowInfo = () => windows().sort((a, b) => b.kCGWindowNumber - a.kCGWindowNumber);
    },
  });
  assert.equal(cycle(), 10);
});

function checkCompanionRestore(maximized, resets) {
  let zoomed = maximized;
  const writes = [];
  const minimized = [];
  const cycle = desktop([30, 10], minimized, true, [], undefined, {
    bundle: "com.zdxlz.app", allAXWindows: true, desktopID: 30, setup(b) {
      sharedFullScreenSpace(b);
      const windows = b.CGWindowListCopyWindowInfo;
      const bounds = (width) => ({ X: width === 1200 ? 0 : 200, Y: 33, Width: width, Height: 600 });
      b.kCGWindowListOptionOnScreenOnly = 1;
      b.CGWindowListCopyWindowInfo = (mode) => windows()
        .map(row => ({ ...row, kCGWindowBounds: bounds(row.kCGWindowNumber === 10 || zoomed ? 1200 : 800), kCGWindowIsOnscreen: !minimized.includes(row.kCGWindowNumber) }))
        .filter(row => mode !== 1 || row.kCGWindowIsOnscreen)
        .sort((a, b) => b.kCGWindowNumber - a.kCGWindowNumber);
      const read = b.AXUIElementCopyAttributeValue;
      const raise = b.AXUIElementPerformAction;
      const button = {};
      b.CFEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

      b.AXUIElementCopyAttributeValue = (element, attr, out) => {
        if (attr === "AXPosition" || attr === "AXSize") {
          const fullSize = element.attributes.byName("AXWindowNumber").value() === 10 || zoomed;
          out[0] = attr === "AXPosition" ? { x: fullSize ? 0 : 200, y: 33 } : { width: fullSize ? 1200 : 800, height: 600 };
          return 0;
        }
        if (attr === "AXMinimizeButton" && element.attributes.byName("AXWindowNumber").value() === 30) {
          out[0] = button;
          return 0;
        }
        return read(element, attr, out);
      };
      b.AXUIElementSetAttributeValue = (element, attr, value) => {
        assert.equal(element.attributes.byName("AXWindowNumber").value(), 30);
        assert.deepEqual(value, attr === "AXPosition" ? { x: 0, y: 33 } : { width: 1200, height: 600 });
        writes.push(attr);
        if (attr === "AXSize") zoomed = true;
        return 0;
      };
      b.AXUIElementPerformAction = (element, action) => {
        if (element === button && action === "AXPress") {
          minimized.push(30);
          const host = b.AXUIElementCreateApplication().windows().find(w => w.attributes.byName("AXWindowNumber").value() === 10);
          return raise(host, "AXRaise");
        }
        if (element.attributes.byName("AXWindowNumber").value() === 30) {
          minimized.length = 0;
          if (resets) zoomed = false;
        }
        return raise(element, action);
      };
    },
  });
  assert.equal(cycle(), 10);
  assert.deepEqual(minimized, [30]);
  assert.equal(cycle(), 30);
  assert.deepEqual(minimized, []);
  assert.equal(zoomed, maximized);
  assert.deepEqual(writes, maximized && resets ? ["AXPosition", "AXSize"] : []);
}

test("量子密信 restores a maximized companion when raising it resets its bounds", () => {
  checkCompanionRestore(true, true);
});

test("量子密信 leaves normal and already restored companions unchanged", () => {
  checkCompanionRestore(false, false);
  checkCompanionRestore(true, false);
});

test("sharing a full-screen Space does not admit panels or minimized windows", () => {
  const cycle = desktop([10, 30, 99], [99], true, [], undefined, {
    allAXWindows: true, subroles: { 30: "AXFloatingWindow" },
    setup: sharedFullScreenSpace, expected: "ONLY_WINDOW",
  });
  assert.equal(cycle(), 10);
});

test("an unresolvable desktop entry cannot block a verified window sharing the full-screen Space", () => {
  const probes = [];
  const cycle = desktop([10, 20, 30], [], true, probes, undefined, {
    ordinaryIDs: [20, 30], axIDs: [10, 30], setup(b) {
      sharedFullScreenSpace(b);
      b._AXUIElementCreateWithDataAndPid = (data) => {
        probes.push(data.mutableBytes.index);
        return null;
      };
    },
  });
  assert.deepEqual([cycle(), cycle()], [30, 10]);
  assert.ok(probes.length <= 128, "a visible sibling should not wait for a full AX scan");
});

test("Raycast can return focus to the full-screen host behind its visible sibling", () => {
  const cycle = desktop([10, 30], [], true, [], undefined, {
    allAXWindows: true, desktopID: 30, setup(b) {
      sharedFullScreenSpace(b);
      const windows = b.CGWindowListCopyWindowInfo;
      b.CGWindowListCopyWindowInfo = () => windows().sort((a, b) => b.kCGWindowNumber - a.kCGWindowNumber);
      const ws = b.NSWorkspace.sharedWorkspace;
      const app = ws.frontmostApplication;
      ws.frontmostApplication = { bundleIdentifier: "com.raycast.macos", processIdentifier: 9 };
      app.activateWithOptions = () => { ws.frontmostApplication = app; };
      b.NSRunningApplication = { runningApplicationsWithBundleIdentifier: () => ({
        count: 1, objectAtIndex: () => app,
      }) };
      b.NSDate = { dateWithTimeIntervalSinceNow: () => null };
      b.NSRunLoop = { currentRunLoop: { runUntilDate() {} } };
    },
  });
  assert.equal(cycle(), 30);
});

test("a resolvable desktop window still precedes a visible sibling in ID order", () => {
  const cycle = desktop([10, 20, 30], [], true, [], undefined, {
    ordinaryIDs: [20, 30], axIDs: [10, 30], setup: sharedFullScreenSpace,
  });
  assert.equal(cycle(), 20);
});

test("raises a full-screen window missing from the AX list without navigating intermediate Spaces", () => {
  const cycle = desktop([10, 20], [], true);
  assert.deepEqual([cycle(), cycle()], [20, 10]);
});

test("cycles between a full-screen window and an unlisted window on another desktop", () => {
  const cycle = desktop([10, 20], [], true, [], undefined, { desktopID: 20 });
  assert.deepEqual([cycle(), cycle()], [20, 10]);
});

test("an unlisted desktop window must pass the same AX checks as a full-screen target", () => {
  for (const panel of [true, false]) {
    const cycle = desktop([10, 20], panel ? [] : [20], true, [], undefined, {
      desktopID: 20, subroles: panel ? { 20: "AXFloatingWindow" } : {},
      expected: "ONLY_WINDOW",
    });
    assert.equal(cycle(), 10);
  }
});

test("skips an offscreen panel and continues to the next full-screen window", () => {
  const cycle = desktop([10, 20, 30], [], true, [], undefined, {
    desktopID: 20, subroles: { 20: "AXFloatingWindow" },
  });
  assert.deepEqual([cycle(), cycle()], [30, 10]);
});

test("a missing AX reference never triggers an unverified Space change", () => {
  for (const desktopID of [20, undefined]) {
    const actions = [];
    const cycle = desktop([10, 20], [], true, [], undefined, {
      desktopID, expected: "WINDOW_REFERENCE_FAILED", setup(b) {
        b._AXUIElementCreateWithDataAndPid = () => null;
        b.AXUIElementSetAttributeValue = () => actions.push("main");
        b.AXUIElementPerformAction = () => actions.push("raise");
      },
    });
    assert.equal(cycle(), 10);
    assert.deepEqual(actions, []);
  }
});

test("a target registered after the initial AX snapshot can be raised on the first invocation", () => {
  const cycle = desktop([10, 20], [], true, [], undefined, { setup(b) {
    const read = b.AXUIElementCopyAttributeValue;
    const target = b._AXUIElementCreateWithDataAndPid({ mutableBytes: { index: 4 } });
    b._AXUIElementCreateWithDataAndPid = () => null;
    let lists = 0;
    b.AXUIElementCopyAttributeValue = (root, attr, out) => {
      if (attr === "AXWindows" && ++lists === 2) {
        out[0] = { count: 1, objectAtIndex: () => target };
        return 0;
      }
      return read(root, attr, out);
    };
  } });
  assert.equal(cycle(), 20);
});

test("a candidate hint cannot redirect focus to a different window or its child", () => {
  for (const hint of [1800, 1801]) {
    const probes = [];
    const cycle = desktop([10, 20], [], true, probes);
    assert.equal(cycle(hint), 20);
    assert.equal(probes[0], hint);
    assert.ok(probes.length > 1);
  }
});

test("a matching hint reaches a verified target without enumerating earlier elements", () => {
  const probes = [];
  const cycle = desktop([10, 20], [], true, probes);
  assert.equal(cycle(1802), 20);
  assert.deepEqual(probes, [1802]);
});

test("invalid hints cannot skip the target in a full scan", () => {
  for (const hint of [4, 1024, 25001, 1500.5, "invalid"]) {
    const probes = [];
    assert.equal(desktop([10, 20], [], true, probes)(hint), 20);
    assert.deepEqual(probes, [1, 2, 3, 4]);
  }
});

test("Chrome finds a distant window near a live control on a cold or stale lookup", () => {
  for (const hint of ["", 4300]) {
    for (const target of [6123, 6171]) {
      const probes = [];
      const cycle = desktop([10, 20], [], true, probes, { control: 6145, target });
      assert.equal(cycle(hint), 20);
      assert.ok(probes.length < 500);
      assert.equal(probes.at(-1), target);
    }
  }
});

test("Chrome falls back to a full scan if controls are absent or unrelated", () => {
  for (const control of [undefined, 6000, 2 ** 32 + 1200]) {
    const probes = [];
    const cycle = desktop([10, 20], [], true, probes, { control, target: 1200 });
    assert.equal(cycle(), 20);
    assert.equal(probes.at(-1), 1200);
  }
});

function guarded(options, fullScreen = false, ids = [10, 20]) {
  return desktop(ids, [], fullScreen, [], undefined, options)();
}

test("a stale hint cannot displace a cross-Space target already in AXWindows", () => {
  const probes = [];
  const cycle = desktop([10, 20], [], true, probes, { target: 30000 }, { allAXWindows: true });
  assert.equal(cycle(4300), 20);
  assert.deepEqual(probes, []);
});

test("failed AXWindows enumeration with readable focus reports a list error", () => {
  assert.equal(guarded({ expected: "WINDOW_LIST_FAILED", setup(b) {
    const read = b.AXUIElementCopyAttributeValue;
    b.AXUIElementCopyAttributeValue = (root, attr, out) =>
      attr === "AXWindows" ? -25204 : read(root, attr, out);
  } }), 10);
});

test("full-screen cycling requires a confirmed standard, non-minimized source", () => {
  assert.equal(guarded({ expected: "AMBIGUOUS_FOCUS", subroles: { 10: "AXFloatingWindow" } }, true), 10);
  assert.equal(desktop([10, 20], [10], true, [], undefined, { expected: "AMBIGUOUS_FOCUS" })(), 10);
  assert.equal(guarded({ expected: "AMBIGUOUS_FOCUS", setup(b) {
    const read = b.AXUIElementCopyAttributeValue;
    b.AXUIElementCopyAttributeValue = (root, attr, out) =>
      attr === "AXMinimized" ? -25204 : read(root, attr, out);
  } }, true), 10);
});

test("denial and revocation stop before any focus request", () => {
  for (const allowedChecks of [0, 1]) {
    let checks = 0;
    const actions = [];
    assert.equal(guarded({ expected: "ACCESS_DENIED", setup(b) {
      b.AXIsProcessTrustedWithOptions = () => ++checks <= allowedChecks;
      b.AXUIElementSetAttributeValue = () => actions.push("main");
      b.AXUIElementPerformAction = () => actions.push("raise");
    } }, true), 10);
    assert.deepEqual(actions, []);
  }
});

test("desktop fallback works without Space metadata or private AX bindings", () => {
  for (const missing of ["SLSMainConnectionID", "_AXUIElementGetWindow", "_AXUIElementGetData"]) {
    assert.equal(guarded({ missing }), 20);
  }
  for (const method of ["SLSCopyManagedDisplaySpaces", "SLSCopySpacesForWindows"]) {
    assert.equal(guarded({ setup(b) { b[method] = () => null; } }), 20);
  }
});

test("fallback excludes offscreen windows, minimized windows and other displays", () => {
  const cycle = desktop([10, 20, 30, 40], [30], false, [], undefined, {
    missing: "SLSMainConnectionID", setup(b) {
      const list = b.CGWindowListCopyWindowInfo;
      b.CGWindowListCopyWindowInfo = () => list().map(row =>
        row.kCGWindowNumber === 20 ? { ...row, kCGWindowIsOnscreen: false } : row);
    }
  });
  assert.deepEqual([cycle(), cycle()], [40, 10]);
  assert.equal(guarded({ missing: "SLSMainConnectionID", expected: "SPACE_API_UNAVAILABLE",
    setup(b) { b.NSScreen.screens.count = 2; } }), 10);
});

test("missing full-screen interfaces never trigger a desktop switch or any focus action", () => {
  for (const [missing, expected] of [["SLSMainConnectionID", "SPACE_API_UNAVAILABLE"],
    ["_AXUIElementGetData", "DIRECT_UNAVAILABLE"], ["_AXUIElementCreateWithDataAndPid", "DIRECT_UNAVAILABLE"]]) {
    const actions = [];
    assert.equal(guarded({ missing, expected, setup(b) {
      b.AXUIElementSetAttributeValue = () => actions.push("main");
      b.AXUIElementPerformAction = () => actions.push("raise");
    } }, true), 10);
    assert.deepEqual(actions, []);
  }
});

test("unreadable focus, stale source, activation failure and list errors are distinct", () => {
  assert.equal(guarded({ expected: "AX_READ_FAILED", setup(b) { b.AXUIElementCopyAttributeValue = () => -25204; } }), 10);
  assert.equal(guarded({ expected: "WINDOW_LIST_FAILED", setup(b) { b.CGWindowListCopyWindowInfo = () => { throw Error(); }; } }), 10);
  assert.equal(guarded({ expected: "FOCUS_FAILED", setup(b) { b.AXUIElementPerformAction = () => -25204; } }), 10);
  assert.equal(guarded({ expected: "APP_CHANGED", setup(b) {
    const read = b.AXUIElementCopyAttributeValue;
    let reads = 0;
    b.AXUIElementCopyAttributeValue = (root, attr, out) =>
      attr === "AXFocusedWindow" && ++reads > 1 ? -25204 : read(root, attr, out);
  }}), 10);
});

test("Raycast handoff only activates a unique visible process with the expected window", () => {
  for (const ambiguous of [false, true]) {
    const activated = [];
    const result = guarded({
      expected: ambiguous ? "AMBIGUOUS_FOCUS" : "OK",
      setup(b) {
        const ws = b.NSWorkspace.sharedWorkspace;
        ws.frontmostApplication = { bundleIdentifier: "com.raycast.macos", processIdentifier: 9 };
        const apps = [56, 42].map(processIdentifier => ({
          bundleIdentifier: "test.app", processIdentifier,
          activateWithOptions() { activated.push(processIdentifier); ws.frontmostApplication = this; }
        }));
        b.NSRunningApplication = { runningApplicationsWithBundleIdentifier: () => ({
          count: apps.length, objectAtIndex: i => apps[i],
        }) };
        b.NSDate = { dateWithTimeIntervalSinceNow: () => null };
        b.NSRunLoop = { currentRunLoop: { runUntilDate() {} } };
        if (ambiguous) {
          const windows = b.CGWindowListCopyWindowInfo;
          b.CGWindowListCopyWindowInfo = () => windows().concat({
            kCGWindowOwnerPID: 56, kCGWindowLayer: 0, kCGWindowIsOnscreen: true, kCGWindowNumber: 99
          });
        }
      },
    });
    assert.equal(result, ambiguous ? 10 : 20);
    assert.deepEqual(activated, ambiguous ? [] : [42]);
  }
});
