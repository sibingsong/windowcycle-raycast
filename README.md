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

Raycast needs Accessibility access and permission to automate System Events. macOS may ask for these on the first invocation. The command inspects window metadata locally. It does not save a history or send window information to a server. If window information is unavailable, the command may skip windows or stop.

## Moving between full-screen windows

Enable the default **Move left a space** and **Move right a space** shortcuts (Control + Left/Right) in System Settings → Keyboard → Keyboard Shortcuts → Mission Control. WindowCycle looks up the destination and uses these macOS shortcuts one step at a time. Intermediate desktops are visible during navigation. Adjacent Spaces are fastest. Wait for the transition to finish before invoking another command.

Cross-display navigation and routes longer than eight steps are unsupported. If a shortcut is disabled or remapped, or the destination changes during navigation, the command may stop before arrival. Normal desktop windows require an Accessibility match.

## Compatibility and release status

The cross-Space path uses an undocumented macOS interface. Its availability and behavior can change between releases. See the [validation record](VALIDATION.md) for version-specific test results. See the [manual acceptance checklist](SPEC.md) and [implementation notes](DESIGN.md).

This repository is private in npm metadata and grants no project license. It is not ready for the Raycast Store. Review [provenance](PROVENANCE.md), permissions, distribution terms, the author handle and the [Store requirements](https://developers.raycast.com/basics/prepare-an-extension-for-store) before submission.
