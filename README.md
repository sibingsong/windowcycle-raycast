# WindowCycle for Raycast

Switch between windows of the frontmost macOS app using one hotkey. Reach windows in separate native full-screen Spaces on the same display.

| Command | Suggested hotkey |
| --- | --- |
| Cycle Windows of Same App | ⌥⌘ plus backtick |

Each press advances to the next eligible window in window ID order. After the last window, the command returns to the first. For example, A → B → C → A.

Choose an unused hotkey in Raycast Settings → Extensions. Avoid binding the same keys to another window manager. The command requires no companion app, separate CLI installation, always-running helper or Raycast Pro account.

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

## Permissions and privacy

Allow **Raycast** to control windows in System Settings → Privacy & Security → Accessibility (Device Control and Data Access on some macOS versions). When access is missing, choose **Open System Settings** in the permission alert, enable Raycast and retry. Cancelling leaves the windows untouched.

The command inspects window metadata locally. It caches one numeric lookup hint locally to speed up repeated switches. It does not store a history, window titles or app names, or send window information to a server. If window information is unavailable, the command may skip windows or stop.

## Moving between full-screen windows

The command looks up the target window and asks macOS to focus it directly. No Control + Left/Right shortcuts are sent. macOS may still animate the transition. The first lookup in a long-running application can take a few seconds. The command checks the target again on every invocation. If the target cannot be resolved, the command stops without navigating through other desktops.

The two full-screen windows must be on the same display. Normal desktop windows require an Accessibility match. Some apps may omit windows from Accessibility or prevent activation.

## When switching is unavailable

- If macOS cannot supply Space information, the command can still cycle between two or more visible, non-minimized standard desktop windows of the current app on a single display. Full-screen windows are excluded from this fallback.
- If the direct full-screen interface is missing or the target cannot be verified, switching stops. The command never steps through other Spaces or raises a substitute window.
- If focus changes or multiple processes with the same app identifier have visible windows during handoff, focus the intended app and try again.

## Compatibility and release status

The cross-Space path uses an undocumented macOS interface. Its availability and behavior can change between releases. See the [validation record](VALIDATION.md) for version-specific test results. See the [manual acceptance checklist](SPEC.md) and [implementation notes](DESIGN.md).

## License

WindowCycle for Raycast is available under the [MIT License](LICENSE). See the [implementation record](PROVENANCE.md) and [third-party sources and notices](THIRD_PARTY_NOTICES.md) for the review scope and third-party terms.
