const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../src/cycle.ts"), "utf8");
const script = source.split("String.raw`")[1].split("`;")[0];

// Exercise the actual embedded script with a simulated macOS window server.
// Raising a window changes front-to-back order on every invocation.
function desktop(ids, minimized = []) {
  let order = [...ids];
  const attributes = (values) => ({ byName: (name) => ({ value: () => values[name] }) });
  const window = (id) => ({
    attributes: attributes({ AXWindowNumber: id, AXSubrole: "AXStandardWindow", AXMinimized: minimized.includes(id) }),
    actions: { byName: (action) => ({ perform() {
      assert.equal(action, "AXRaise");
      order = [id, ...order.filter((other) => other !== id)];
    } }) },
  });
  const process = {
    unixId: () => 42,
    frontmost: () => true,
    windows: () => order.map(window),
    get attributes() { return attributes({ AXFocusedWindow: window(order[0]) }); },
  };
  const identity = (value) => value;
  const bridge = Object.assign((value) => value, {
    NSBundle: { bundleWithPath: () => ({ load: true }) },
    SLSMainConnectionID: () => 1,
    SLSCopyManagedDisplaySpaces: () => [{
      "Display Identifier": "test", "Current Space": { ManagedSpaceID: 1 },
      Spaces: [{ ManagedSpaceID: 1, type: 0 }],
    }],
    SLSCopySpacesForWindows: () => [1],
    CGWindowListCopyWindowInfo: () => order.map((id) => ({
      kCGWindowOwnerPID: 42, kCGWindowLayer: 0, kCGWindowNumber: id,
      kCGWindowIsOnscreen: !minimized.includes(id), kCGWindowBounds: { Width: 800, Height: 600 },
    })),
  });
  const run = vm.runInNewContext(script + "\nrun", {
    $: bridge,
    ObjC: { import() {}, bindFunction() {}, castRefToObject: identity, deepUnwrap: identity },
    Application: () => ({ processes: { whose: () => () => [process] } }),
  });
  return () => { run(["test.app"]); return order[0]; };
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
