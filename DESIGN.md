# WindowCycle design

## Independent design

The no-view command captures Raycast's frontmost application bundle ID, closes the launcher and runs a time-limited JXA script. The script briefly allows Raycast to return focus. If Raycast retains focus, the original app must still own a visible, non-minimized standard window on the current Space before recovery can proceed. An unrelated foreground app cancels the command. JXA resolves the running process by that bundle ID, verifies it is still frontmost, and obtains its actual Unix PID. It asks the public Core Graphics all-window API for current-session window metadata and filters by that PID and normal window layer. It uses SkyLight's existing window-to-Space metadata and each display's managed Space metadata to identify native full-screen Spaces. Native Accessibility calls read the process window list. The script maps accessible elements to window-server IDs without sending per-attribute Apple events to System Events. Windows explicitly reported as minimized or assigned to no managed Space are removed. For a type-4 full-screen Space without an Accessibility match, only the largest normal-layer window owned by the app is retained to avoid selecting helper windows. An offscreen window missing from the Accessibility list on a single inactive desktop is a provisional candidate. The command must confirm its exact standard window reference before activation. A confirmed panel or minimized window is skipped in cycle order.

The script reuses verified Accessibility references across Spaces. For an unlisted target, it resolves the chosen window directly inside the original process. It gets the focused window's accessibility data and type from HIServices, uses the local system's element numbering to look for a reference matching the chosen Core Graphics window number, and checks its role, subrole and minimized state. Window numbers and accessibility indices are different namespaces. Raycast Cache stores one integer as a lookup hint for expensive searches. It contains no app identifier, process ID, window-server ID, titles or browsing information. A hit is subject to the same validation as a full search. An absent or stale hint falls back to the bounded search. After the low indices miss, it refreshes the window list once to catch newly published references. All candidates share one search deadline. The script requests focus from the target itself and checks the resulting focus and visibility. If it cannot identify or activate the window, it stops. It never presses Control + Arrow or changes Space membership.

When the cached hint misses, Chrome first checks low indices, then tries indices near live accessibility references from the current window and its controls. This exploits an observed allocation pattern, which Chrome does not guarantee. These indices affect only lookup order. The same process, window number, role, subrole and minimized-state checks apply to every candidate. If the references are unavailable or distant, the remaining indices are searched within the original time limit. No control is pressed or stored.

This keeps selection tied to the captured app identity and PID, avoids a persistent background process, and addresses offscreen windows by their window-server IDs instead of requiring them to appear in the Accessibility window array. It uses only the macOS-provided `osascript` JXA runtime and Raycast's API; it adds no native binary or helper app. Accessibility automation requires permission for the process running the script. Failures are reported with an English HUD; a successful switch has no HUD.

## Permission and failure handling

The script checks accessibility trust for the requested bundle before discovery and again before activation. Only an explicit confirmation opens System Settings. During launcher recovery, multiple running instances must have exactly one visible layer-zero owner. The focused standard window must match its window-server ID before the process can be activated. The command rechecks source focus after candidate lookup.

Space discovery and direct reference construction have separate failure paths. A failed Space query discards partial metadata. On a single display the fallback intersects on-screen Core Graphics windows with standard AX windows whose minimized and full-screen attributes are both false. It requires a known focused source and rechecks target visibility before raising. It never searches for hidden targets. Missing reference constructors leave the normal same-Space path intact. A failed cross-Space lookup ends the command without keyboard navigation.

## Sources

- Raycast `getFrontmostApplication`: https://developers.raycast.com/api-reference/utilities#getfrontmostapplication
- Apple, Mac Automation Scripting Guide, “Automating the User Interface”: https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/AutomatetheUserInterface.html
- Apple, Quartz Window Services: https://developer.apple.com/documentation/coregraphics/quartz-window-services
- Apple, `CGWindowListCopyWindowInfo`: https://developer.apple.com/documentation/coregraphics/cgwindowlistcopywindowinfo%28_%3A_%3A%29?language=_5
- macOS SDK exported symbol stub, `SkyLight.framework/SkyLight.tbd` (confirms symbol availability only; it does not document a supported ABI): `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight.tbd`

Quartz supplies window metadata. The display and Space metadata and the HIServices accessibility data functions are private interfaces. Local SDK export stubs and live metadata checks informed the bindings. The system does not guarantee these interfaces across versions.

## Limitations

- A long-running app may have allocated too many accessibility elements for the bounded lookup. An unresponsive app can also time out. No intermediate navigation is attempted.
- The full-screen path supports one display at a time. Split View, minimized windows without reliable metadata and applications with unusual helper windows can be ambiguous.
- The window server can hide some metadata. Only the largest normal-layer window per native full-screen Space is considered for the selected app. A normal desktop requires a matching standard accessibility window.
- Window IDs determine cycle order while the windows remain open. A change in Space ordering does not change that sequence.
- See [VALIDATION.md](VALIDATION.md) for actual verification scope.
