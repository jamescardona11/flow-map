# Implementation brief: six small fixes (viewer + one server field)

No board: each change is specified here. Reference for the "Linked" tag: `../dock-bar/boards/DockBar.html#linked` (render `../dock-bar/renders/linked.png`).

## 1. Empty flow selector
`#flowSel` shows as an empty box (just a chevron) on a map with no flows. Hide it (`hidden`) whenever it has no options; show it again when options exist. Re-evaluate where the options are rebuilt (`rebuildMap`). Do not touch PIECES mode (where `#flowSel` already lives in `details#more`): hide it there too only if it has no options.

## 2. "Attach my comments (0)"
With zero comments the checkbox (`#askAttach`) looks active. When the count is 0: `disabled`, label muted, and the reason "No comments to attach yet" in `title` and as the accessible description. When the count is > 0 it is enabled again. If it was checked and the count drops to 0, uncheck it. Keep the label text and the count.

## 3. "Runs on its own" -> "Own Claude"
The glossary (`ai_docs/GLOSSARY.md`) calls it "Own Claude". Rename the chip text for the unlinked state to "Own Claude". Its `title`: "No session is linked: the app's own Claude answers and asks you to approve commands". Update every UI text, comment, doc and scenario that quotes the old phrase (grep the repo: `src/`, `tools/`, `test/`, `README.md`, `INSTALL.md`, `ai_docs/` except `ai_docs/plan/`). States "Session linked" and "Session gone" are unchanged.

## 4. Mobile: "Ask Claude" with a word
At <= 760 px the bar's `#askOpen` is an icon only. Show a short visible label "Ask" next to the icon (second span, `aria-hidden`, shown only in that media query; the long label stays hidden there). The button must have `aria-label="Ask Claude"` so its accessible name does not depend on the visible label. At 390 px the bar must still fit on one row (pencil, new screen, capture, chip, Ask).

## 5. The session chip announces changes
`#askState` is a button now, so a change of state (Own Claude / Session linked / Session gone) is not announced. Add a visually hidden element `<span id="askStateLive" role="status" aria-live="polite">` and set its text to the chip's text when the chip's state CHANGES (not on first render, not when unchanged).

## 6. "Linked" tag on the current session row (server + viewer, test first)
The picker cannot tell which row is the linked session because `GET /__flowmap-app/session` returns only the socket's file name.
- Server (`src/session-link.ts` `describeLink`, `src/server.ts` `answerSession`): when the stored link has a `sessionId`, the answer also has `sessionId`. A link without one (made from inside a session, holds a token) answers exactly as today (no extra key). Never expose the token or the socket path.
- TDD, in this order: (a) change `test/link-from-app.test.ts` test 2 so that the `GET /session` after `link-session` expects `{linked:true, socket:"s.sock", alive:true, sessionId:"chosen"}` (adapt the ids to the file); run it and confirm it fails for that reason; (b) implement; (c) confirm it passes and that `test/session-status.test.ts` (token links) still passes unchanged. Say in the report which assertion you changed.
- Viewer: the picker row whose `sessionId` equals the one `/session` returned gets a small "Linked" tag after the name (style `.tag.cur` of the board: 11 px, green text, 1 px green-tinted border, pill) and the row's accessible name includes "linked". Refresh it when the picker opens. In the confirm view keep "Replaces the current link" only when the map is linked.

## Rules
- Keep every id and behaviour not named here; everything in English; read `AGENTS.md`, `ai_docs/GLOSSARY.md`, `ai_docs/adr/` first. Never show or log a token.
- IMPORTANT: another Claude session commits to this same checkout and branch (work on "pieces": `src/viewer/pieces-reader.html`, `src/pieces-note.ts`, `src/server.ts` parts about pieces). Run `git status --short` before you start and before you finish; edit only what this brief names (the viewer regions, `src/session-link.ts`, the session answer in `src/server.ts`, `test/link-from-app.test.ts`, `tools/viewer-check.ts`, the text updates of item 3); do not stage or commit; if other files change under you, do not touch them and tell me.
- Baseline: 132 vitest tests, 47 viewer-check scenarios, typecheck clean. After your work: `npx vitest run`, `npm run typecheck`, `PLAYWRIGHT_CORE=/Users/zoro/j11/mochi-finances/node_modules/playwright-core node tools/viewer-check.ts` all pass; count the PASS lines by listing the scenario names, not with a number you eyeball. Update viewer-check scenarios only where they assert old text/behaviour, list each change, and add assertions for items 1, 2, 4, 5 and 6 (extend existing scenarios or add one `polishFixes`).
- Run the real app on PORT=8811 with a temporary FLOW_MAP_HOME (never 9999, never the real claude or ~/.claude); kill what you start. Playwright: PLAYWRIGHT_CORE=/Users/zoro/j11/mochi-finances/node_modules/playwright-core. Adapt (copy, don't edit in place) scripts in /private/tmp/claude-501/-Users-zoro/b4384afe-2cbb-46f6-b011-69ed335623dd/scratchpad/empty/ (env.mjs, shots.mjs).
- Check in a real browser and take screenshots: empty map (no flow selector), map with a linked session and the picker open (Linked tag), the dock at 390x800 (Ask label), the Change pane with 0 comments (disabled checkbox).

## Report
Per item: done / not done, how you checked, screenshot paths; the test you changed in item 6 and its red/green; scenarios changed and why; test results with the scenario list; files changed; any file outside scope that changed during the run; anything that differs from this brief.
