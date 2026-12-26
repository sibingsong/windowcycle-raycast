# WindowCycle acceptance criteria

Two Raycast commands, **Next Window of Same App** and **Previous Window of Same App**, should work from user-assigned macOS hotkeys. Use the application that was active when the user invoked the command. Do not open a picker or show a success notification.

## Intended behavior

- Choose a different eligible window from the same application. Exclude minimized windows and utility panels. When three or more windows qualify, use a stable circular order and its inverse.
- Include windows on other Spaces, including separate native full-screen Spaces. Keep both windows in their original modes. Never move, resize or unminimize a window to achieve a switch.
- When the target is ambiguous or permissions are missing, fail safely and give a brief actionable message. Never cycle to another app as a fallback.
- Do not persist window titles or histories. Require no companion app, additional CLI, background service or Raycast Pro subscription.

## Manual acceptance checks

The matrix below describes expected behavior. See the validation record for the subset actually exercised.

| Setup | Expected result |
| --- | --- |
| WeCom with two native full-screen windows | Run both commands from each window. Each invocation changes the focused window and preserves both full-screen modes. |
| Chrome with one normal and one Incognito full-screen window | Start in the normal window, then repeat from Incognito. Verify both directions using hotkeys. No tab changes. |
| Three ordinary windows plus one minimized window | Three Next commands return to the starting window. Previous reverses the order. The minimized window stays minimized. |
| Only one eligible window | No application or Space change. |
| Raycast lacks Accessibility access | Explain which permission to grant. No window change. |
| Focus changes during invocation | Do not pull focus back from another application. |

Use disposable windows without sensitive content. Check both immediately after launching the application and after manually visiting each Space. Record the macOS, Raycast and application versions along with any failures.
