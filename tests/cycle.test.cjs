const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../src/cycle.ts"), "utf8");
const script = source.split("String.raw`")[1].split("`;")[0];

// Exercise the actual embedded script with a simulated macOS window server.
// Raising a window changes front-to-back order on every invocation.
function desktop(ids, minimized = [], separateSpaces = false, probes = [], chrome) {
  const bundle = chrome ? "com.google.Chrome" : "test.app";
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
    windows: () => (separateSpaces ? order.slice(0, 1) : order).map(window),
    get attributes() { return attributes({ AXFocusedWindow: window(order[0]) }); },
  };
  const identity = (value) => value;
  const bridge = Object.assign((value) => value, {
    NSWorkspace: { sharedWorkspace: { frontmostApplication: { bundleIdentifier: bundle, processIdentifier: 42 } } },
    AXIsProcessTrusted: () => true,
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
  });
  return (hint = "") => {
    const result = run([bundle, String(hint)]);
    assert.equal(result.split(":")[0], ids.length === 1 ? "ONLY_WINDOW" : "OK");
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
