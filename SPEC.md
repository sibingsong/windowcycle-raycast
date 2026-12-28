# WindowCycle acceptance criteria

One Raycast command, **Cycle App Windows**, runs from a user-assigned macOS hotkey. Use the application that was active when the user invoked the command. Do not open a picker or show a success notification.

## Intended behavior

- Choose a different eligible window from the same application. Exclude minimized windows and utility panels. When three or more windows qualify, advance in stable window ID order and wrap from the last window to the first.
- Include windows on other Spaces, including separate native full-screen Spaces. Keep both windows in their original modes. Do not move or resize windows except to restore the companion’s prior zoom state as described below. Skip minimized windows except for the following app-specific case.
- In 量子密信 (com.zdxlz.app), when a single ordinary standard window shares the current native full-screen Space with its host, toggle the companion by minimizing and restoring it. Keep the host full screen. Restore the companion’s previous zoom state without enlarging an ordinary window. Verify that the companion disappears or returns to the front, including when the host already has focus.
- For separate full-screen Spaces, switch directly. Do not visit intermediate Spaces or foreground other apps along the way. If direct targeting fails, leave the user on the source Space.
- When the target is ambiguous or permissions are missing, fail safely and give a brief actionable message. Never cycle to another app as a fallback.
- Do not persist window titles or histories. Require no companion app, additional CLI, background service or Raycast Pro subscription.

## Manual acceptance checks

The matrix below describes expected behavior. See the validation record for the subset actually exercised.

| Setup | Expected result |
| --- | --- |
| WeCom with two native full-screen windows | Run the command twice. Each invocation changes the focused window and preserves both full-screen modes. |
| Chrome with one normal and one Incognito full-screen window | Start in the normal window, then repeat from Incognito. Verify both directions using hotkeys. No tab changes. |
| Three ordinary windows plus one minimized window | Three presses visit all three eligible windows and return to the starting window. The minimized window stays minimized. |
| Two full-screen windows with an unrelated app between them | Observe only the source and destination Spaces. No intermediate application becomes frontmost. |
| Only one eligible window | No application or Space change. |
| Raycast lacks Accessibility access | Explain which permission to grant. No window change. |
| Focus changes during invocation | Do not pull focus back from another application. |

Use disposable windows without sensitive content. Check both immediately after launching the application and after manually visiting each Space. Record the macOS, Raycast and application versions along with any failures.
