const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const source = readFileSync(join(__dirname, "../src/cycle.ts"), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});

async function invoke(status, confirm) {
  const events = [];
  const raycast = {
    Cache: class {
      get() {}
    },
    getFrontmostApplication: async () => ({ bundleId: "test.app" }),
    closeMainWindow: async () => {},
    confirmAlert: async (options) => {
      events.push(options.title);
      return confirm;
    },
    open: async (url) => events.push(url),
    showHUD: async (message) => events.push(message),
  };
  const command = {};
  vm.runInNewContext(outputText, {
    exports: command,
    Error,
    require(name) {
      if (name === "@raycast/api") return raycast;
      if (name === "node:util") return require(name);
      assert.equal(name, "node:child_process");
      return {
        execFile(...args) {
          const done = args.at(-1);
          if (status instanceof Error) done(status);
          else done(null, { stdout: status });
        },
      };
    },
  });
  await command.cycleWindows();
  return events;
}

test("only explicit permission prompt acceptance opens Settings", async () => {
  const cancelled = await invoke("ACCESS_DENIED", false);
  assert.equal(cancelled.length, 1);
  assert.match(cancelled[0], /Raycast/);
  assert.deepEqual(await invoke("ACCESS_DENIED", true), [
    ...cancelled,
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  ]);
});

test("successful switches stay quiet and unexpected errors show a HUD", async () => {
  assert.deepEqual(await invoke("OK:1234"), []);
  assert.deepEqual(await invoke("ONLY_WINDOW"), []);
  assert.match((await invoke(Object.assign(new Error(), { killed: true })))[0], /timed out/);
  assert.match((await invoke("UNKNOWN"))[0], /failed/);
  assert.match((await invoke("WINDOW_REFERENCE_FAILED"))[0], /manually once/);
  assert.match((await invoke("WINDOW_LIST_FAILED"))[0], /window list.*Try again/);
  assert.match((await invoke("DIRECT_UNAVAILABLE"))[0], /full-screen/);
});
