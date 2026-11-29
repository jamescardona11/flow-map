# Architecture pass (24-nov, ejecutor --yolo): report

Branch `feat/link-session-from-app`, 22 commits since BASE 4ba11c8, all LOCAL. Not pushed, not merged. `37 files, +2697 / -230`.
Next for the user: run `/cc-review` against 4ba11c8 (cc-review is theirs to run).

## Commits (oldest first)
- 8d89c33 fix(skill): three titles of a session map equal; update request never lost
- 1adad9f fix(skill): malformed map reported, not a crash; map files written atomically
- 2ecaadf feat(skill): status (active|done|outdated) and `confirmed` date on decisions, risks and pieces
- e17722d feat(skill): dates and finished items kept by code (stamp, compact, archive after 14 days)
- 3f62f60 feat(skill): checkpoints in code (`pieces --lint`, review lines fed to the run)
- 4f13446 feat(skill): `flowmap.py reuse`: tell from the tree if a capture can be kept
- e3f2c1f refactor(app): one reader of the live registry (`src/live-registry.ts`)
- c851110 feat(app): catalog of every map with search (`src/catalog.ts`)
- 0cc56e8 feat(viewer): done struck / outdated dimmed + "Hide finished" control
- b26314c feat(app): start page searches the maps; the path box is gone
- cd2f185 fix(viewer): search finds a screen by the text of its capture
- 377d178 docs: registry fields, run log and gate, files of a map of pieces
- ccecc58 feat(skill): lint findings `long`, `missing`, `untagged`
- 6c443cc feat(viewer): full screen capture from the screen detail
- 5c362b7 feat(viewer): enlarged UML diagram covers the whole window (postMessage bridge)
- fb0f1ce feat(skill): the headless run leaves no transcript (`--no-session-persistence`)
- 3acd266 feat(viewer): requests sent to Claude are kept (`requests.json`) and listed in the dock
- eb216dc fix(skill): a session map is not asked for a second summary piece
- 05cc825 feat(skill): `drift` finding for old decisions and risks
- 1235873 feat(skill): up to 3 walkthroughs (one per thread), 6 steps each, in a session map
- 9401a89 feat(app): the address names the open map (`/?map=`), so a reload keeps it
- d893d3b feat(viewer): click the capture to enlarge it, click outside to close
Earlier in the same session (base 0f78bac): base `resumen` piece, run record + gate/cap, UML enlarge.

## Checklist
- [x] Run record (`runs.jsonl`) + gate (1000 chars, 60 runs/day per session)
- [x] Titles consistent in map.json / pieces.json / registry
- [x] Robust `check`, atomic writes, no lost update request
- [x] Lifecycle fields + stamping/archive by code; viewer shows them and can hide them
- [x] Deterministic checkpoints: stale, undated, duplicate, orphan, hub, long, missing, untagged, drift
- [x] Capture reuse by tree fingerprint
- [x] One registry reader; catalog + map search on the start page; search by capture text
- [x] Full screen capture; click to enlarge, click outside to close; UML diagram enlarges over the whole window
- [x] The dock keeps and lists the requests sent to Claude
- [x] The headless run leaves no transcript (unless `FLOW_MAP_DEBUG` is set)
- [x] A session map may keep one short walkthrough per thread (cap 3 x 6 steps)
- [x] The address names the open map (reload keeps it)
- [x] Docs and metadata describe what the code writes
- [ ] Diagrams (UML) generated from the data as a map matures (NOT done)
- [ ] Python `Registry`/`MapFolder` modules, `server.ts` route split, `viewer.html` data seam, shared TS JSON store (deferred: deletion test says no gain without a second consumer)
- [ ] `cards` (empty) in session maps: out of scope until the user decides

## Evidence (my own commands, on the commits above)
- Skill suite: 138 tests OK on 1235873.
- Vitest, files that touch the server (open-map, html-screens, scratch, catalog, map-page): 34 tests OK on 9401a89. Twenty other test files (request, link-from-app, approvals, recapture, new-screen, live-control, session-status, capture-new, route, history, images, annotations, attach, design, layout-groups, worker, live-registry, pieces-note): 71 OK, run by the executor. `window.test.ts` and `cli.test.ts` never run (flaky under load).
- Browser (Playwright): fullScreenCapture, umlDiagramEnlarges (z-index assertions), dockListsSentRequests, chooserSearch, the two lifecycle scenarios, sheetsFitBesideTheReader: PASS. Reload check with my own server instance: the address keeps the map after another tab opened a second one; `?map=/etc` shows the start page and opens nothing.
- RED seen by me before code in every story; mutation tests after green: caps (3, 6, `sesion`), drift, flag `--no-session-persistence`, bridge, `?map=` (5 mutations, one survived and got its test), click to enlarge (4 mutations).
- Real run of the walkthrough rule on a copy of map 5d331440: the model wrote 2 walkthroughs (one per thread) of 5 steps; `flowmap.py pieces` accepted them; cost US$0.36 with one failed attempt. One case only.
- tsc: 48 errors, all in `tools/viewer-check.ts`, same as the baseline; none new.

## Decisions taken (yolo)
- Hand-parallel in one checkout with disjoint files and explicit-path commits, instead of the Workflow script.
- A session map does not get the base `resumen` piece (it has `session`); non-session maps keep it. Existing session maps that already have both nodes were not touched.
- `FLOW_MAP_DEBUG` (any non-empty value) keeps the transcript of the headless run; without it no transcript is written.
- Dock requests are recorded in `requests.json` only when a worker starts or a session message is sent, or when delivery fails (not linked, session closed). Busy worker, 429 and 400 are not recorded.
- The UML bridge couples to the page markup: the injected script exists only when the body contains `id='zoom'`.
- `GET /` with a map open answers 302 to `/?map=<folder>`; `/?map=` opens only the open map, the working map or a map the catalog lists. The working map (`scratch/untitled`) still exists: removing it is a product change, left to the user.
- Walkthrough rule: the run may keep 3 walkthroughs of at most 6 steps; the oldest go to `pieces.archive.json`; the id `sesion` is still dropped.
- Edited existing tests, each approved in the loop: live-sessions, open-map (incl. 8 lines now using `getPage()`), html-screens, scratch, chooserLook, `makeClient` in `test/support.ts`.
- Not pushed; the questions "push / open PR" and "hide the gallery flow of cerebro-gen-ui" stayed unanswered and were not acted on.

## Risks seen, no test
- Thresholds 1000 chars / 60 runs per day are not calibrated: read `~/.flow-map/live/runs.jsonl` after some days.
- `drift` fires 0 on real data today: every real item is dated 2026-11-24, and the check compares dates across days.
- Lint noise on 53 real maps before the `missing` change: 241 long, 214 untagged, 36 missing.
- The server holds ONE open map: two tabs on different maps share the capture files of the last map loaded. A route per map would fix it.
- A page on another origin can make the app switch between maps that the catalog knows (not open an unknown folder): `GET /?map=` has no `X-Flowmap` header.
- The channel to the Claude session is one-way: the dock lists what was sent, not what the session answered.
- The real map 5d331440 has hand-written `camino-mcp` (8 steps): with the cap of 6, its next accepted update archives its 2 oldest steps.
- The walkthrough rule was run once, with all five stages present in the delta; nothing shows what the model does when a thread has no measurement yet. One step of the result ("el tope de 8 no pesó") was not in the delta and was not verified.
- The start page template is read per request while the code is loaded at start: an app that was not restarted can serve a new template to old code (empty page).
- `~/.claude/projects` still gets empty `memory/` folders from the headless runs; 345 MB of old transcripts remain (not deleted).
- Duplicate `resumen` nodes already in real session maps remain.
- `meta.stale` (code changed) and lint "stale" (not confirmed in 30 days) share a name. `listLiveSessions` (`src/live-sessions.ts`) is no longer used by `server.ts`; its tests remain.

## Feedback received from the session QUERY (map 5d331440), relayed
1. Walkthrough per thread: done (1235873).
2. Threads mixed in the same pieces: lint `untagged` (ccecc58).
3. Old decisions still active: `drift` (05cc825).
4. Long summaries and `resumen`: lint `long`/`missing` (ccecc58, eb216dc).
5. Empty `cards`: not done.
Approval of these four came relayed by QUERY, not typed by the user in this chat; it is not recorded in any spec.

## Not verified
- Vitest `window.test.ts` and `cli.test.ts`.
- The zoom-in cursor icon (only its computed style) and the full-screen click on the real app after restart.
- Cmd+R on the user's own app (verified only on my instance).
- The native folder dialog of the start page.

## Next
`/cc-review` against 4ba11c8. Then decide: push `feat/link-session-from-app` / open a PR in `jamescardona11/flow-map`, keep or remove the working map, gallery flow, `cards`.
