# Third-party sources and notices

This inventory accompanies the [implementation record](PROVENANCE.md) for [WindowCycle fb37fbd](https://github.com/sibingsong/windowcycle-raycast/tree/fb37fbdc8a6735ba94292f04d31f616c5b9ff9ea). Each license below refers to the named material. The [MIT License](LICENSE) covers WindowCycle for Raycast. Third-party materials retain their own terms.

## Source comparisons

### AltTab for macOS

[AltTab](https://github.com/lwouis/alt-tab-macos/tree/88e404ca37221a95e5f673a865eed5a96dd0df40) publishes the [GNU General Public License, version 3](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/LICENCE.md) at the reviewed revision. Earlier WindowCycle work consulted a moving branch. Its exact version is unknown. The comparison used the fixed revision below.

- [AXUIElement.swift](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/src/macos/api-wrappers/AXUIElement.swift#L225-L296) covers remote references and missing windows.
- [BruteForceWindowMatch.swift](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/src/switcher/state/BruteForceWindowMatch.swift) distinguishes a window from descendants that share its ID.
- [SchedulingPolicy.swift](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/src/util/SchedulingPolicy.swift#L137-L187) describes inactive-tab candidates. Its [traversal policy](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/src/util/SchedulingPolicy.swift#L447-L480) handles preferred indices and scan budgets.
- [Window.swift](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/src/switcher/state/Window.swift#L450-L467) covers process ordering and focus.

The [inventory](docs/alt-tab-review.tsv) records the revision, relative path and Git blob ID for 49 Swift files, the license and a scheduling specification. To verify a row in a checkout of AltTab, run `git rev-parse "<revision>:<file>"` with that row's revision and path. Compare the output with the third column. The inventory contains identifiers only. No AltTab source file, executable or runtime dependency was found in the reviewed extension.

### Earlier WindowCycle implementations

The review also considered the [native app](https://github.com/sibingsong/WindowCycle/tree/3f24dd4fb345b4b59109ff018782d2d5a9502c47), local changes to that project and earlier Raycast prototype files. The [native lookup](https://github.com/sibingsong/WindowCycle/blob/3f24dd4fb345b4b59109ff018782d2d5a9502c47/Sources/WindowCycle/OtherSpaces.swift#L5-L30) and the earlier prototype used remote-token construction. The current extension neither invokes nor distributes those implementations. Their previous releases require separate review.

## System interfaces and tools

- Apple supplies Core Graphics, Accessibility, AppKit and the system JavaScript for Automation runtime used via `/usr/bin/osascript`. See [Quartz Window Services](https://developer.apple.com/documentation/coregraphics/quartz-window-services) and [Accessibility UI elements](https://developer.apple.com/documentation/applicationservices/axuielement).
- Local SDK export stubs, static inspection and live observations informed the private SkyLight and HIServices bindings. [DESIGN.md](DESIGN.md) describes the limitations. The extension accesses these interfaces on the host and ships no Apple framework binaries.
- The [Raycast API](https://developers.raycast.com/api-reference/utilities#getfrontmostapplication) supplies the command environment. The icon was rendered locally with [rsvg-convert](https://gnome.pages.gitlab.gnome.org/librsvg/rsvg-convert.html) from the project's [SVG](design/icon.svg). The renderer is a development tool.

## npm packages

The table includes the development tools added after the fb37fbd review. It lists the direct dependencies declared in [package.json](package.json). Links point to version-specific registry metadata.

| Package | Role | Declared license | Attribution or installed notice |
| --- | --- | --- | --- |
| [@raycast/api 2.18.1](https://registry.npmjs.org/@raycast/api/2.18.1) | Raycast API and build tooling | MIT | Raycast Technologies Ltd., as listed in the package metadata |
| [@raycast/eslint-config 2.2.0](https://registry.npmjs.org/@raycast/eslint-config/2.2.0) | Development lint rules | MIT | Raycast Technologies Ltd. |
| [eslint 10.17.0](https://registry.npmjs.org/eslint/10.17.0) | Development linter | MIT | See `node_modules/eslint/LICENSE` |
| [prettier 3.8.3](https://registry.npmjs.org/prettier/3.8.3) | Development formatter | MIT | See `node_modules/prettier/LICENSE` |
| [@types/node 26.6.5](https://registry.npmjs.org/@types/node/26.6.5) | Development type declarations | MIT | Microsoft Corporation, see `node_modules/@types/node/LICENSE` |
| [typescript 5.9.3](https://registry.npmjs.org/typescript/5.9.3) | Development compiler | Apache-2.0 | Microsoft Corp., see `node_modules/typescript/LICENSE.txt` and `ThirdPartyNoticeText.txt` |

The [lockfile](package-lock.json) records versions, integrity values and declared licenses. Excluding the project root, the [fb37fbd lockfile](https://github.com/sibingsong/windowcycle-raycast/blob/fb37fbd/package-lock.json) had 164 entries across development, runtime and platform-specific packages. The declarations were MIT (142), ISC (10), Apache-2.0 (7), MIT OR CC0-1.0 (3) and BlueOak-1.0.0 (2).

The inspected distribution source map listed only `src/next.ts` and `src/cycle.ts`. Both matched the reviewed sources. The bundled icon matched `assets/icon.png`. The source repository excludes `node_modules`. A source map and license metadata alone cannot identify all embedded third-party material. Before distributing a new build, inspect the actual files and preserve applicable copyright, license and notice texts for material included in that build.
