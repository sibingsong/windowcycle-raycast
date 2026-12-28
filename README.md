# WindowCycle for Raycast

Press one hotkey to switch directly to the next window of the current app, even when its windows are full screen in separate macOS Spaces on the same display.

With two Chrome windows, you can switch from a regular window to an Incognito window and back. With three windows, each press advances one step through **A → B → C → A**. WindowCycle keeps each window in its original Space and normally skips minimized windows.

**量子密信** can pin an ordinary window over its full-screen main window. With this pair, the hotkey minimizes the ordinary window to reveal the main window and restores it on the next press. If the companion previously filled the host, WindowCycle restores its maximized size. This also restores a manually minimized companion in the same layout.

## Set up Cycle App Windows

WindowCycle is currently available from source. Follow [Local development](#local-development) to load it into Raycast.

1. In **Raycast Settings → Extensions**, search for **Cycle App Windows** under **WindowCycle**.
2. Assign an unused hotkey, such as ⌥⌘ plus the backtick key. If you already assigned a shortcut, the renamed command keeps its ID, `next`.
3. Open two windows of the same app, focus one and press the hotkey. If prompted, choose **Open System Settings** and enable **Raycast** under **Privacy & Security → Accessibility**. Some macOS versions call this **Device Control and Data Access**. Try the hotkey again.

WindowCycle needs no companion app, separate CLI, background service or Raycast Pro subscription.

## What to expect

- **Window order** follows macOS window IDs, so bringing a window forward does not change the sequence. If only one window qualifies, it stays focused.
- **Full-screen switching** targets the chosen window directly. WindowCycle never sends Control + Left or Right to step through desktops. macOS may still animate the transition. The first lookup in a long-running app can take a few seconds.
- **Privacy** — WindowCycle reads window metadata locally and caches one numeric hint for faster lookups. It stores no window titles, app names or switch history and sends no window information to a server.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| The shortcut triggers a different action | Pick a hotkey that macOS and other window managers do not use. |
| Raycast cannot identify the focused window | Focus a standard app window, close any open dialog and retry. If several instances of the app are visible, leave only the intended instance visible. |
| A window cannot be verified | Some apps only register a window with Accessibility after it becomes active. Visit that window manually once, then retry. |
| A full-screen window is unavailable | Check that both windows are on the same display and neither is minimized. If WindowCycle cannot verify the target, it stops. |
| Space information is unavailable | On a single display, use two visible standard desktop windows of the same app. This fallback excludes full-screen windows. |

Cross-Space switching uses undocumented macOS interfaces that may change between releases. See the [validation record](VALIDATION.md) for tested configurations and [changelog](CHANGELOG.md) for changes.

## Local development

Use macOS, Raycast, Node.js 22.22.2 or newer and npm. Run `npm ci` to install the locked dependencies.

| Command | Purpose |
| --- | --- |
| `npm run check` | Run local lint, type checking, tests and a distribution build without publishing. |
| `npm run lint:local` | Run ESLint and Prettier directly without querying the Raycast author directory. |
| `npm run lint` | Run the full Raycast checks, including online author validation. |
| `npm run fix-lint` | Apply automatic lint fixes and run full validation. |
| `npm test` | Run the simulated window-switching regression tests. |
| `npm run build` | Build for distribution without opening a Store submission. |

The manifest currently uses the GitHub handle `sibingsong` as a development placeholder. Before submission, set `author` to the maintainer's registered Raycast username and run `npm run lint`. A successful local check alone does not establish Store readiness.

When ready for manual testing, use `npm run dev` to load the command into Raycast. The development name is `windowcycle`. Loading another extension under the same name may replace a local development copy.

See the [acceptance criteria](SPEC.md) and [implementation notes](DESIGN.md) for details.

## License

WindowCycle for Raycast is available under the [MIT License](LICENSE). See the [implementation record](PROVENANCE.md) and [third-party sources and notices](THIRD_PARTY_NOTICES.md) for the review scope and third-party terms.
