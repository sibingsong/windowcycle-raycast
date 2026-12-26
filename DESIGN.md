# WindowCycle design

## Independent design

The no-view command captures Raycast's frontmost application bundle ID, then makes one time-limited JXA script that calls macOS System Events. JXA resolves the running process by that bundle ID, verifies it is still frontmost, and obtains its actual Unix PID. It asks the public Core Graphics all-window API for current-session window metadata and filters by that PID and normal window layer. It uses SkyLight's existing window-to-Space metadata and each display's managed Space metadata to identify native full-screen Spaces. Accessibility standard windows are associated by `AXWindowNumber` where available; otherwise an Accessibility window's position and size must uniquely match the server window's bounds. Windows explicitly reported as minimized or assigned to no managed Space are removed. For a type-4 full-screen Space without an Accessibility match, only the largest normal-layer window owned by the app is retained to avoid selecting helper windows. Normal Spaces require an Accessibility-confirmed standard window.

For a target on another Space on the same display, the command checks that the default left/right Control Arrow Space shortcuts are enabled, then sends one shortcut at a time. Before each hop it confirms the expected current Space and stable Space order, and after each hop it confirms the expected next Space before continuing. Intermediate Space changes can foreground other apps, so the original app PID is checked again after reaching the target Space. No Space setter, move, show, or hide API is used. The command uses `AXRaise` for accessible targets. The private `SLSSetFrontWindow` fallback is restricted to switches that start and end in the same Space. It checks for the target ID at the front of eligible on-screen windows up to five times, 80 ms apart. This does not confirm keyboard input delivery. The candidate list exists only for that invocation; the command ignores any titles returned in system metadata and does not persist them.

This keeps selection tied to the captured app identity and PID, avoids a persistent background process, and addresses offscreen windows by their window-server IDs instead of requiring them to appear in the Accessibility window array. It uses only the macOS-provided `osascript` JXA runtime and Raycast's API; it adds no native binary or helper app. Accessibility automation requires permission for the process running the script. Failures are reported with an English HUD; a successful switch has no HUD.

## Sources

- Raycast `getFrontmostApplication`: https://developers.raycast.com/api-reference/utilities#getfrontmostapplication
- Apple, Mac Automation Scripting Guide, “Automating the User Interface”: https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/AutomatetheUserInterface.html
- Apple, Quartz Window Services: https://developer.apple.com/documentation/coregraphics/quartz-window-services
- Apple, `CGWindowListCopyWindowInfo`: https://developer.apple.com/documentation/coregraphics/cgwindowlistcopywindowinfo%28_%3A_%3A%29?language=_5
- macOS SDK exported symbol stub, `SkyLight.framework/SkyLight.tbd` (confirms symbol availability only; it does not document a supported ABI): `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight.tbd`

Apple documents Quartz window-list APIs as metadata queries for onscreen and offscreen windows; they do not provide a public cross-Space focus operation. SkyLight Space metadata and `SLSSetFrontWindow` are private and have no public Apple API contract. A per-display current-Space setter was tried during investigation but left the prior Space visible, so it was removed. The current implementation uses only native Control Arrow navigation for changing Spaces. The SDK stub confirms symbol presence, not ABI or behavior.

## Limitations and assumptions

- The current-Space focus path depends on the private `SLSSetFrontWindow` ABI remaining compatible and on macOS accepting a target window ID owned by the selected app. The command verifies the target leads the eligible visible windows and otherwise shows an error HUD.
- The public Core Graphics window list may be filtered by macOS privacy controls or omit app windows. A window that Accessibility identifies as minimized is skipped. Unknown windows are eligible only on a confirmed native full-screen Space. Off-Space full-screen windows whose minimized state is not exposed by Accessibility remain ambiguous; selecting such a minimized window could restore it.
- Candidate order follows window-server IDs. Space order is used only for navigation. The command wraps to the first window after the last. The order is deterministic while the window and Space set remain stable; it is not a user-defined creation order.
- Native Space navigation depends on the user's standard Space shortcuts remaining enabled. Explicit shortcut parameters must match the default key codes and Control modifier. Navigation is limited to 8 adjacent Space hops, and windows on another display are rejected.
- Native full-screen Spaces are identified from type-4 metadata. When several same-app windows share a Space and Accessibility omits them, only the largest normal-layer window is retained; another legitimate window on that same Space could be missed.
- When the focused window cannot be matched by ID or unique bounds, the command uses CGWindowList's original z-order to select the first eligible visible window. With no such window it stops.
- `tsc --noEmit` passed. See [VALIDATION.md](VALIDATION.md) for the coordinator’s live checks.
