# WindowCycle design

## Independent design

Each no-view command captures Raycast's frontmost application bundle ID, then makes one time-limited JXA script that calls macOS System Events. JXA resolves the running process by that bundle ID, verifies it is still frontmost, and obtains its actual Unix PID. It asks the public Core Graphics all-window API for current-session window metadata and filters by that PID and normal window layer. Candidate order is ascending window-server ID. Accessibility standard windows are associated by `AXWindowNumber` where available; otherwise an Accessibility window's position and size must uniquely match the server window's bounds. Windows explicitly reported as minimized are removed. Unknown Accessibility windows are accepted only when their bounds cover nearly all of a display, as a conservative full-screen fallback.

For an Accessibility target, the command first uses `AXRaise`. If the target is not the first eligible visible window, it calls the private, window-targeted SkyLight `SLSSetFrontWindow` entry point. This does not edit Space membership. Before activation and during verification it checks that the same bundle ID and PID remain frontmost. It then checks for the target ID at the front of the eligible on-screen windows up to five times, 80 ms apart. This is an estimate of focus and does not confirm keyboard input delivery. The candidate list exists only for that invocation; the command ignores any titles returned in system metadata and does not persist them.

This keeps selection tied to the captured app identity and PID, avoids a persistent background process, and addresses offscreen windows by their window-server IDs instead of requiring them to appear in the Accessibility window array. It uses only the macOS-provided `osascript` JXA runtime and Raycast's API; it adds no native binary or helper app. Accessibility automation requires permission for the process running the script. Failures are reported with an English HUD; a successful switch has no HUD.

## Sources

- Raycast `getFrontmostApplication`: https://developers.raycast.com/api-reference/utilities#getfrontmostapplication
- Apple, Mac Automation Scripting Guide, “Automating the User Interface”: https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/AutomatetheUserInterface.html
- Apple, Quartz Window Services: https://developer.apple.com/documentation/coregraphics/quartz-window-services
- Apple, `CGWindowListCopyWindowInfo`: https://developer.apple.com/documentation/coregraphics/cgwindowlistcopywindowinfo%28_%3A_%3A%29?language=_5
- macOS SDK exported symbol stub, `SkyLight.framework/SkyLight.tbd` (confirms symbol availability only; it does not document a supported ABI): `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight.tbd`

Apple documents Quartz window-list APIs as metadata queries for onscreen and offscreen windows; those APIs do not provide a public cross-Space focus operation. `SLSSetFrontWindow` is private and has no public Apple API contract. Its use is an explicit platform assumption, chosen because it accepts a window ID directly and avoids a global Space visibility or layout change. The SDK stub confirms the symbol's presence on the inspected SDK, not its signature, behavior, or future availability. The JXA binding assumes an `int` return value and `(connectionID, windowID)` integer parameters.

## Limitations and assumptions

- The alternate path depends on the private `SLSSetFrontWindow` ABI remaining compatible and on macOS accepting a target window ID owned by the selected app. The exported SDK symbol confirms only availability, not supported behavior. The command verifies the target leads the eligible visible windows and otherwise shows an error HUD.
- The public Core Graphics window list may be filtered by macOS privacy controls or omit app windows. A window that Accessibility identifies as minimized is skipped. Unknown windows that do not uniquely map by bounds are rejected unless they appear full-screen by size. Off-Space full-screen windows whose minimized state is not exposed by Accessibility remain ambiguous; selecting such a minimized window could restore it.
- Candidate order is ascending window-server ID, which remains stable while windows remain open. It is not a semantic creation order contract and changes when an app creates or destroys windows. When the focused window cannot be matched by ID or unique bounds, the command uses CGWindowList's original z-order to select the first eligible visible window. With no such window it stops.
- The size heuristic can misidentify large utility panels and maximized windows, especially on mixed-size displays. Windows with identical bounds are not uniquely matched by geometry.
- The coordinator installed npm dependencies with lifecycle scripts disabled. No build, Raycast launch, window query or functional test was performed.
