# Implementation brief: compact Claude dock in the viewer (`src/viewer/viewer.html`)

Give this file, `boards/DockBar.html` (the prototype; states with `#idle #ask #new #capture #sessions #confirm #off #gone #linked #empty #noscreen`) and `renders/*.png` to the implementer.

## Goal
Replace the always-open dock card (tabs + form) with ONE compact floating bar. Idle, the bar is the only thing at the bottom of the canvas. "Ask Claude" is the primary action and opens a panel above the bar (the three modes as tabs); the session chip opens a session picker above the bar.

## Scope
| # | Region | Scope | Design image |
|---|---|---|---|
| 1 | The bar: Mark area, New screen, Capture now, session chip, Ask Claude | in | renders/idle.png, renders/noscreen.png |
| 2 | The panel with tabs Change the map / New screen / Capture now (today's three forms, unchanged fields) | in | renders/ask.png, new.png, capture.png |
| 3 | The session picker (list, confirm, not reachable) | in | renders/sessions.png, confirm.png, off.png |
| 4 | Chip states: Runs on its own / Session linked / Session gone | in | renders/idle.png, linked.png, gone.png |
| 5 | Empty map: panel opens on New screen by itself (as today) | in | renders/empty.png |
| 6 | Mobile ≤ 760 px: icons only + Ask Claude icon | in | renders/mobile.png |
| 7 | Top bar, canvas, drawer, run card, banners, popovers | OUT, unchanged | not designed |

The run card stays where it is: while a run is active the bar and panel are hidden, as the dock is today (`data-hide`/`ask.hidden` logic).

## Data contract
Server routes exist already (story claude#15, commit 3dc425b):
- `GET /__flowmap-app/session` -> `{linked:false}` or `{linked:true, socket, alive}` (chip states; unchanged).
- `GET /__flowmap-app/linkable-sessions` -> `{sessions:[{sessionId, name, cwd, status:"busy"|"idle", updatedAt:number|null, linkable:boolean}]}`, already ranked (do not re-sort). 502 `{error}` when the sessions cannot be listed.
- `POST /__flowmap-app/link-session` body `{sessionId}` with the `X-Flowmap: 1` header like every other POST in the viewer (reuse its `call()`/fetch helper) -> 200 `{linked:true}`; 404 (session closed), 409 (not reachable: `error` carries the text) , 502.
- Session `linkable:false` -> the row opens the "not reachable" view (command `flow-map link <map folder>` with a Copy button; the map folder is `DATA.folder`). The map keeps its link.
- The picker groups rows "In this project" (the session's `cwd` contains the map folder) and "Other projects"; compute that grouping in the viewer from `cwd` and `DATA.folder` (the list order is already right). The row of the linked session (match by the socket's `sessionId` is not exposed: mark the current one only if `/session` says linked and you can tell which row it is; if you cannot tell, skip the "Linked" tag and say so in the report).
- Status text: idle -> "Idle", busy -> "Busy"; relative time from `updatedAt` ("2 min ago"); null -> no time.
- The app says "sent" and never promises delivery: do not add delivery wording.
- No tool the canvas lacks (cursor, hand, pen...). "Mark area" is the existing `annBtn` behaviour (key A); disabled with a reason when no screen is selected.

## Element ids: keep every id; where each lands
`ask askText askAttach askSend askState askWorker askHelpBtn askHelp askMsg askImages newScreen nsTitle nsDescription nsFrom nsFromLabel nsAction nsSend nsCapture` keep their behaviour. `askState` becomes the session chip in the bar (button, opens the picker; keeps the text/class logic `ok`/`warn`). `askWorker` ("run with a new Claude" when the session is gone) stays reachable in the picker. `askHelpBtn`/`askHelp` (the settings the linked session needs, ADR 0002) must NOT be lost: move them into the picker footer as "Settings the session needs". `annBtn` stays the Mark area control (it lives in the drawer today: the bar button triggers the same toggle and both stay in sync, or the bar button calls the same function). New ids are fine for the bar, panel and picker.

## Tokens
Existing `:root` tokens of the viewer. Board values: bar radius 16, buttons 36 px, chips 32 px, separators 1 px `--line2`, "Ask Claude" = `button.pri` with the sparkle icon, panel/picker radius 16 with the existing dock shadow. Targets ≥ 32 px, contrast ≥ 4.5:1, visible focus, Esc closes panel and picker, aria-expanded on Ask Claude and on the chip, picker rows are `role=radio` in a `radiogroup` (as in the board).

## Rules
- Behaviour, routes and data do not change except the new picker. Only the dock region changes.
- Everything written in English (UI, code, comments). Read `AGENTS.md`, `ai_docs/GLOSSARY.md` and `ai_docs/adr/` (0002, 0003) first; never show or log a token.
- `npx vitest run`, `npm run typecheck` and `tools/viewer-check.ts` pass before reporting. A viewer-check scenario may change only because a control moved into the panel (click the Ask Claude / tab first): say which. Add ONE scenario for the picker (list, pick, confirm, link; and the not reachable view) using a fake `claude`/sessions folder like the tests do, never the real `claude` or `~/.claude`.
- Check in a real browser (Playwright) before saying anything works, and say what you tested.

## Visual loop (mandatory)
Run the app with fake data, screenshot each state at 1440x900 (and 390x800 for mobile), compare with the design image with `node ~/.claude/skills/ui-creator/scripts/compare-shot.mjs renders/<state>.png <app.png> --out compare.png`, list differences, repeat; at most 5 iterations. Differences on purpose: the board's screen cards are CSS stand-ins; the real top bar and canvas stay as the app has them.

## Report format
`<region or state>: PASS | NOT-PASS | NOT DESIGNED | <app screenshot path> | <design image>`; then differences on purpose, NOT-PASS items, iterations used (of 5), what was tested in the browser, test results.
