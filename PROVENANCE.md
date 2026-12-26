# Implementation record

## Scope

This repository starts with a new macOS Raycast extension. It does not contain the native app or any earlier extension history. The behavior to reproduce is described in [SPEC.md](SPEC.md). The feature goals came from prior experience with window switching.

## Separation of work

- A coordinator familiar with earlier implementations supplied behavioral requirements, compatibility constraints and Raycast packaging details to a fresh implementation agent. The agent received no parent conversation history, earlier source, code snippets, or specific private API recipes from the coordinator.
- The implementation agent was instructed to work in an empty repository, consult only system interfaces, SDK declarations and first-party documentation, and record design choices in [DESIGN.md](DESIGN.md). Review feedback concerned missing windows, changing window order, process identity, focus changes and execution bounds.
- The coordinator prepared packaging, dependency pins, documentation, static review and an original vector icon. The PNG was rendered from [design/icon.svg](design/icon.svg) with rsvg-convert.
- This is workflow separation in a shared environment. There was no access-control boundary between repositories or independent audit of model training data. It does not establish legal clearance or change the status of earlier distributions.

## Terms

No license is granted for the project's own contributions. The manifest is private and marked UNLICENSED. Third-party materials retain their own terms. No npm dependency binaries or source trees are included in the source archive.

The Raycast SDK, @raycast/api 2.18.1 by Raycast Technologies Ltd., declares MIT in its [package metadata](https://registry.npmjs.org/@raycast/api/2.18.1). TypeScript and Node type declarations are development dependencies. The [lockfile](package-lock.json) records package versions, integrity values and supplied license identifiers. Recheck the actual distribution contents and applicable notices before release.

## Coordinator review of the initial implementation (d647da2)

The private interface was checked against the local macOS SDK exports and the host's arm64 SkyLight calling convention using static dyld_info output. This supports the argument widths used here. It does not establish permission to focus another process's window or guarantee any Space transition. No system binary code was included in this repository.

The coordinator separately compared the new TypeScript and embedded JXA with [AltTab's AXUIElement.swift](https://github.com/lwouis/alt-tab-macos/blob/88e404ca37221a95e5f673a865eed5a96dd0df40/src/macos/api-wrappers/AXUIElement.swift), the earlier native window discovery and activation files, and the prior Raycast prototype. The check looked for consecutive identical tokens after removing line comments and whitespace. It does not detect every adaptation or establish independent authorship. The new implementation does not construct remote accessibility references or scan element indices.

The longest contiguous match with the previous extension was part of a Raycast import declaration. No substantial verbatim passage was identified in the compared files.

## Historical stepwise navigation revision

The same implementation agent continued in its original isolated conversation. The coordinator supplied observations from local tests of Core Graphics, SkyLight Space membership and macOS keyboard navigation. The revision uses each window’s existing Space membership and the system’s Move Left/Right a Space shortcuts. Neither the legacy extension nor the native application supplies window references or handles navigation for this implementation. No third-party implementation was provided to the agent.

## Direct window activation revision

The implementation agent continued in the same conversation. The coordinator, who had previously seen other implementations, supplied local Apple SDK symbol names, interface observations from arm64 macOS, and runtime findings from the current machine. The coordinator also explained the distinction between a process-local accessibility element index and a window-server ID. This is a record of the development process, not a legal independence guarantee.

The direct path uses the HIServices functions _AXUIElementGetData, _AXUIElementCreateWithDataAndPid and _AXUIElementGetWindow. The type is obtained from a live focused window. The solution involves a bounded accessibility index search but does not construct a remote token. The earlier comparison and statements about not searching indices apply only to the revision reviewed at that time.
