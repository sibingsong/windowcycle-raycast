# WindowCycle for Raycast

Switch between windows of the frontmost macOS app using one hotkey. Reach windows in separate native full-screen Spaces on the same display.

| Command | Suggested hotkey |
| --- | --- |
| Cycle Windows of Same App | ⌥⌘ plus backtick |

Each press advances to the next eligible window in window ID order. After the last window, the command returns to the first. For example, A → B → C → A.

Choose an unused hotkey in Raycast Settings → Extensions. Avoid binding the same keys to another window manager. The command requires no companion app, separate CLI installation, always-running helper or Raycast Pro account.

## Local development

Use macOS, Raycast, Node.js 22.22.2 or newer and npm. Install dependencies with `npm ci`. Run `npm run typecheck` for a static TypeScript check. When ready for manual testing, use `npm run dev` to load the command into Raycast. The development name is `windowcycle`. Loading another extension under the same name may replace a local development copy.

## Permissions and privacy

Grant Raycast Accessibility access in System Settings → Privacy & Security. The command inspects window metadata locally. It caches one numeric lookup hint locally to speed up repeated switches. It does not store a history, window titles or app names, or send window information to a server. If window information is unavailable, the command may skip windows or stop.

## Moving between full-screen windows

The command looks up the target window and asks macOS to focus it directly. No Control + Left/Right shortcuts are sent. macOS may still animate the transition. The first lookup in a long-running application can take a few seconds. The command checks the target again on every invocation. If the target cannot be resolved, the command stops without navigating through other desktops.

The two full-screen windows must be on the same display. Normal desktop windows require an Accessibility match. Some apps may omit windows from Accessibility or prevent activation.

## Compatibility and release status

The cross-Space path uses an undocumented macOS interface. Its availability and behavior can change between releases. See the [validation record](VALIDATION.md) for version-specific test results. See the [manual acceptance checklist](SPEC.md) and [implementation notes](DESIGN.md).

The npm manifest marks the project as private and `UNLICENSED`. No project license is granted. See the [implementation record](PROVENANCE.md) and [third-party sources and notices](THIRD_PARTY_NOTICES.md) for the scope of the review. Before submitting to the Raycast Store, review distribution rights, permissions, the author handle and the [Store requirements](https://developers.raycast.com/basics/prepare-an-extension-for-store).
