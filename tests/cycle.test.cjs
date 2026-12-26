const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../src/cycle.ts"), "utf8");
const script = source.split("String.raw`")[1].split("`;")[0];

// Exercise the actual embedded script with a simulated macOS window server.
// Raising a window changes front-to-back order on every invocation.
function desktop(ids, minimized = [], separateSpaces = false) {
  let order = [...ids];
  const attributes = (values) => ({ byName: (name) => ({ value: () => values[name] }) });
  const window = (id) => ({
    attributes: attributes({ AXRole: "AXWindow", AXWindowNumber: id, AXSubrole: "AXStandardWindow", AXMinimized: minimized.includes(id) }),
    actions: { byName: (action) => ({ perform() {
      assert.equal(action, "AXRaise");
      order = [id, ...order.filter((other) => other !== id)];
    } }) },
  });
  const process = {
    unixId: () => 42,
    frontmost: () => true,
    windows: () => (separateSpaces ? order.slice(0, 1) : order).map(window),
    get attributes() { return attributes({ AXFocusedWindow: window(order[0]) }); },
  };
  const identity = (value) => value;
  const bridge = Object.assign((value) => value, {
    NSWorkspace: { sharedWorkspace: { frontmostApplication: { bundleIdentifier: "test.app", processIdentifier: 42 } } },
    AXUIElementCreateApplication: () => process,
    _AXUIElementGetData: (_el, data, kind) => { data[0] = { length: 8 }; kind[0] = 77; return 0; },
    NSMutableData: { dataWithLength: (length) => ({ length, mutableBytes: {} }) },
    NSNumber: { numberWithUnsignedLongLong: (i) => ({ getValue: (buffer) => { buffer.index = i; } }) },
    _AXUIElementCreateWithDataAndPid: (data) => {
      // A scroll view and its host share a window number in WeCom.
      const index = data.mutableBytes.index;
      const id = ids[Math.floor((index - 1) / 2)] ?? -1;
      if (index % 2) return { attributes: attributes({ AXWindowNumber: id, AXRole: "AXScrollArea" }) };
      return window(id);
    },
    AXUIElementSetAttributeValue: () => 0,
    AXUIElementPerformAction: (element, action) => { element.actions.byName(action).perform(); return 0; },
    AXUIElementCopyAttributeValue: (root, attribute, result) => {
      result[0] = root.attributes.byName(attribute).value();
      if (attribute === "AXMinimized") result[0] = { bool: result[0] };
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
      Spaces: separateSpaces ? [10, 99, 20].map((id) => ({ ManagedSpaceID: id, type: 4 })) : [{ ManagedSpaceID: 1, type: 0 }],
    }],
    SLSCopySpacesForWindows: (_conn, _mask, numbers) => separateSpaces ? numbers : [1],
    CGWindowListCopyWindowInfo: () => order.map((id) => ({
      kCGWindowOwnerPID: 42, kCGWindowLayer: 0, kCGWindowNumber: id,
      kCGWindowIsOnscreen: separateSpaces ? id === order[0] : !minimized.includes(id), kCGWindowBounds: { Width: 800, Height: 600 },
    })),
  });
  const run = vm.runInNewContext(script + "\nrun", {
    $: bridge, Ref: () => [],
    ObjC: { import() {}, bindFunction() {}, castRefToObject: identity, deepUnwrap: identity, unwrap: (value) => value.bool ?? value },
    Application: () => ({ processes: { whose: () => () => [process] } }),
  });
  return () => {
    assert.equal(run(["test.app"]), ids.length === 1 ? "ONLY_WINDOW" : "OK");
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

test("raises a full-screen window missing from the AX list without navigating intermediate Spaces", () => {
  const cycle = desktop([10, 20], [], true);
  assert.deepEqual([cycle(), cycle()], [20, 10]);
});
