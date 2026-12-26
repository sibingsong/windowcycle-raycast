# WindowCycle design

## Independent design

The no-view command captures Raycast's frontmost application bundle ID, then makes one time-limited JXA script that calls macOS System Events. JXA resolves the running process by that bundle ID, verifies it is still frontmost, and obtains its actual Unix PID. It asks the public Core Graphics all-window API for current-session window metadata and filters by that PID and normal window layer. It uses SkyLight's existing window-to-Space metadata and each display's managed Space metadata to identify native full-screen Spaces. Accessibility standard windows are associated by `AXWindowNumber` where available; otherwise an Accessibility window's position and size must uniquely match the server window's bounds. Windows explicitly reported as minimized or assigned to no managed Space are removed. For a type-4 full-screen Space without an Accessibility match, only the largest normal-layer window owned by the app is retained to avoid selecting helper windows. Normal Spaces require an Accessibility-confirmed standard window.

For a target in another native full-screen Space, the script resolves the chosen window directly inside the original process. It gets the focused window's accessibility data and type from HIServices, uses the local system's element numbering to look for a reference matching the chosen Core Graphics window number, and checks its role, subrole and minimized state. Window numbers and accessibility indices are different namespaces. No index is persisted. The script requests focus from the target itself and checks the resulting focus and visibility. If it cannot identify or activate the window, it stops. It never presses Control + Arrow or changes Space membership.

This keeps selection tied to the captured app identity and PID, avoids a persistent background process, and addresses offscreen windows by their window-server IDs instead of requiring them to appear in the Accessibility window array. It uses only the macOS-provided `osascript` JXA runtime and Raycast's API; it adds no native binary or helper app. Accessibility automation requires permission for the process running the script. Failures are reported with an English HUD; a successful switch has no HUD.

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
