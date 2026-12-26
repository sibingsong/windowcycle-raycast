# WindowCycle for Raycast

Switch between windows of the frontmost macOS app using two hotkeys. The goal is to reach windows on other Spaces without leaving native full screen. This independent rewrite is awaiting its first functional checks. Results from other versions do not apply.

| Command | Suggested hotkey |
| --- | --- |
| Next Window of Same App | ⌥⌘ plus backtick |
| Previous Window of Same App | ⇧⌥⌘ plus backtick |

Choose unused keys in Raycast Settings → Extensions. Avoid binding the same keys to another window manager. The commands require no companion app, separate CLI installation, always-running helper or Raycast Pro account.

## Local development

Use macOS, Raycast, Node.js 22.22.2 or newer and npm. Install dependencies with `npm ci`. Run `npm run typecheck` for a static TypeScript check. When ready for manual testing, use `npm run dev` to load the commands into Raycast. The development name is `windowcycle`. Loading another extension under the same name may replace a local development copy.

## Permissions and privacy

Raycast needs Accessibility access and permission to automate System Events. macOS may ask for these on the first invocation. The command inspects window metadata locally. It does not save a history or send window information to a server. If window information is unavailable, the command may skip windows or stop.

## Compatibility and release status

The cross-Space path uses an undocumented macOS interface. Its availability and behavior can change between releases. No WeCom or Chrome Incognito switching result has been established for this code. See the [manual acceptance checklist](SPEC.md) and [implementation notes](DESIGN.md).

This repository is private in npm metadata and grants no project license. It is not ready for the Raycast Store. Review [provenance](PROVENANCE.md), permissions, distribution terms, the author handle and the [Store requirements](https://developers.raycast.com/basics/prepare-an-extension-for-store) before submission.
