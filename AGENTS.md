# WindowCycle

- Read `SPEC.md` before changing window selection or activation.
- For Accessibility or SkyLight changes, read `DESIGN.md` for the lookup and fallback rules and `VALIDATION.md` for observed macOS behavior.
- Run `npm run check` after code changes. The automated tests simulate the macOS window server.
- For live cross-Space tests, verify the foreground app, focused window ID, active Space, visible windows after the transition, and each window's full-screen state.
- Record live results and untested cases in `VALIDATION.md`. Distinguish first use in a fresh process from retries after visiting the target window.
