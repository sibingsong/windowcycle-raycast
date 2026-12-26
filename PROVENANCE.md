# WindowCycle implementation record

This record covers the Raycast extension through [fb37fbd](https://github.com/sibingsong/windowcycle-raycast/tree/fb37fbdc8a6735ba94292f04d31f616c5b9ff9ea). It does not cover the licensing of the native WindowCycle app, earlier prototypes or their releases. See [third-party sources and notices](THIRD_PARTY_NOTICES.md) for the materials reviewed and their terms.

## Who supplied what

The coordinator had seen the earlier native app, Raycast prototype and AltTab code. Their experience informed the behavior requested in [SPEC.md](SPEC.md). The coordinator also prepared the packaging, dependency pins, documentation, tests and [vector icon](design/icon.svg). The PNG was rendered from that SVG with rsvg-convert.

For the initial implementation, a fresh agent started in an empty repository without the parent conversation, previous source files, code excerpts or specific private API instructions. Its brief covered behavior, compatibility and packaging. It was asked to use local system interfaces, SDK declarations and first-party documentation. The initial review covered missing windows, process identity, focus changes, window order and execution time.

The agent continued in the same session for later revisions. The coordinator then supplied system symbol names, observations from local experiments and specific search strategies. Both worked in a shared environment without access controls between repositories. The separation applied to the initial handoff. It cannot establish a formal clean-room process or exclude all influence from earlier work.

## How the implementation changed

| Revision | Input and resulting design |
| --- | --- |
| [d647da2](https://github.com/sibingsong/windowcycle-raycast/commit/d647da2) | The first version used window metadata and attempted to focus a window by its server ID. Local SDK exports and arm64 inspection with `dyld_info` informed the SkyLight binding. It did not scan accessibility indices. |
| [647c5f7](https://github.com/sibingsong/windowcycle-raycast/commit/647c5f7) | Tests of Space membership and keyboard navigation led to a temporary version that stepped through Spaces using macOS shortcuts. |
| [77de454](https://github.com/sibingsong/windowcycle-raycast/commit/77de454) and [2c4580e](https://github.com/sibingsong/windowcycle-raycast/commit/2c4580e) | The requested single forward command uses stable window ID order. Regression tests cover wraparound, front-to-back reordering and minimized windows. |
| [b3bcf24](https://github.com/sibingsong/windowcycle-raycast/commit/b3bcf24) | Seeing other apps during navigation prompted direct activation. The coordinator supplied HIServices symbol names and explained the difference between a process-local accessibility index and a window-server ID. The implementation uses the focused element's data type and an eight-byte index to resolve one target. It checks the target before requesting focus. |
| [bba0441](https://github.com/sibingsong/windowcycle-raycast/commit/bba0441) | Timing measurements motivated shorter launcher recovery, native accessibility queries and a single cached numeric hint. A cached candidate still has to pass the window checks. |
| [fb37fbd](https://github.com/sibingsong/windowcycle-raycast/commit/fb37fbd) | Chrome cold-lookup measurements prompted a search around live controls. The coordinator supplied the observed indices and proposed the probe order, search bounds and decoding checks. |

### Chrome experiment

A local probe read accessibility reference data for a full-screen Chrome window and its controls. In one run the off-Space target was at index 5737, the focused UI element at 5745 and the close button at 5746. These are observations from one process, not constants or window-server IDs.

After a cache miss, the script tries indices 1–128. For Chrome it then probes up to 192 positions in each direction around the focused window, focused UI element and close, minimize and zoom controls. If necessary, it resumes a bounded sequential search, skipping previously checked indices. The centers only affect search order. The experiment and [timings with the cache hint withheld](VALIDATION.md) explain the optimization. They do not establish that Chrome guarantees locality or that the general idea is unique.

## Review of the final revision

The initial comparison at d647da2 predated direct activation. The follow-up review covered all seven revisions of `src/cycle.ts`, plus the final command entry point and tests. Two fresh reviewers separately examined the development record and how the implementation met the specification. The coordinator, who had participated in development, performed the upstream source comparison.

The comparison used the [pinned AltTab file inventory](docs/alt-tab-review.tsv), two snapshots of the native app's seven Swift files and nine earlier prototype file snapshots, including repeated versions. It compared contiguous tokens after ignoring whitespace and line comments, repeated the check with ordinary identifiers normalized, and examined the design differences below.

| Area | AltTab in the reviewed files | WindowCycle at fb37fbd |
| --- | --- | --- |
| Reference construction | Reuses a 20-byte remote token with embedded process and type fields. | Reads the type from a live element and passes an eight-byte index and process ID separately to `_AXUIElementCreateWithDataAndPid`. |
| Candidate selection | Matches missing window IDs and checks the root role because children can share the same ID. | Also checks the ID and role. Verifies a single target's PID, standard subrole and minimized state. |
| Search order | Supports preferred indices and a resume cursor. Inactive-tab discovery uses known IDs and Finder-specific offsets. | Uses a single cached hint, low indices and a Chrome-only search around multiple live controls. |
| Activation | Includes process-fronting and focus coordination. | Checks that the original app is frontmost, uses `AXMain` and `AXRaise`, then verifies focus and visibility. |

The longest exact match between the final `cycle.ts` and the selected AltTab files was six tokens in a timing expression. The longest match against the old prototype was 18 tokens in a system function binding. Neither the remote-token constructor nor its marker appeared in any reviewed revision of `cycle.ts`. The review found no substantial verbatim passage in the compared files.

Token counts have no legal threshold. This method can miss translation, rewriting and structural adaptation. The review was limited to the identified materials and cannot reconstruct every earlier input, audit model training data or establish legal clearance. Revisit the comparison if the reference construction, search strategy or distribution contents change.

## Project status

The reviewed revision [fb37fbd](https://github.com/sibingsong/windowcycle-raycast/tree/fb37fbd) predates the license change. The [MIT License](LICENSE) applies to WindowCycle for Raycast in this repository. The [third-party notices](THIRD_PARTY_NOTICES.md) identify materials that retain their own terms.
