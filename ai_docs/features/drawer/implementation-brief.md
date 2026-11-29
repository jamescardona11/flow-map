# Implementation brief: simpler screen drawer (`#nav` in `src/viewer/viewer.html`)

Design: `boards/Drawer.html` (states `#default #menu #recapture #more`) and `renders/*.png`. The board uses invented data and stand-in thumbnails; the real drawer keeps its real data and logic.

## Goal
The drawer does seven jobs in one scroll. Reorder and quiet it WITHOUT losing a feature and WITHOUT changing behaviour, routes or ids. Only layout, style and where controls live change.

## New order (top to bottom)
1. Header: title + kicker, Back, Fork (if shown), close. Unchanged.
2. Route breadcrumb (`#route`). Unchanged.
3. The capture (`#shotArea`). The Capture|HTML toggle (`#viewToggle`) becomes a small segmented control in the TOP-LEFT CORNER of the capture (overlay), not two big buttons above it, and loses the amber/warn colour: selected = `--raise` background, no amber. Keep its hidden/shown logic.
4. One tools row under the capture: `#rcSend` (shortened label "Re-capture", with the target screen name still in its accessible name/title), `#cmpBtn`, `#hotBtn` (each keeps its own hidden logic), and a "⋯" icon button `#moreBtn` (aria-haspopup=menu, aria-expanded) at the right. The menu holds `#copyShot` and `#exportRoute` (keep `#exportRoute` hidden logic; hide the menu button if both are unavailable). Esc and outside click close the menu; focus returns to `#moreBtn`.
5. `#recapture` (the note field + hint) is shown only after `#rcSend` is pressed: it keeps its current show/hide logic, but its hint text is shortened (see board), and it gets a Cancel button; do not change what the recapture sends. If today's logic shows it differently (e.g. only for some maps), keep today's rule and only restyle.
6. Description `#sdesc`: clamp to 2 lines with a More/Less toggle (aria-expanded); show the toggle only when the text is longer than 2 lines. Do not repeat the screen name at its start if the real code does that (leave data as is; report if it does).
7. `Leads to` (`#outRail`) then `Reached from` (the second rail) directly after the description, BEFORE history and comments. Keep their ids, hints, rows and behaviour; restyle rows as in the board (thumb, name, action).
8. Comments (`#annWrap`): `#annBtn`, `#wholeBtn` move to the heading row (compact, 28 px); keep ids, form, list, `#copyAll`.
9. History (`#history`): after comments, unchanged behaviour.
10. Footer: ONE `<details>` row "Map settings and shortcuts" containing the existing `#designContract` body and the keyboard list. Keep `#designContract` ids and its hidden logic (the footer is hidden when the design contract is hidden AND ... keep shortcuts always reachable: if `#designContract` is hidden, the footer still shows the shortcuts).
Change notice `#change`, `#cmpNote`, `#shotMsg`, `#exportMsg`, `#htmlNote`, `#annHint`, `#annBanner` keep their places relative to what they describe.

## Rules
- Keep EVERY element id and all behaviour; keyboard shortcuts A, W, C, H, B, ←, Esc unchanged.
- Everything in English. Read `AGENTS.md`, `ai_docs/GLOSSARY.md` and `ai_docs/adr/` first. Do not touch the server.
- Targets ≥ 32 px (28 px only for the compact Comments heading buttons, as in the board), contrast ≥ 4.5:1, visible focus, menu = proper menu semantics (role=menu/menuitem), no keyboard trap.
- Mobile (≤ 760 px): the drawer is a bottom sheet today; keep it working and not broken (no horizontal overflow); no new mobile design.
- `npx vitest run`, `npm run typecheck` and `tools/viewer-check.ts` must pass. Many scenarios touch drawer ids: update a scenario only when a control moved (e.g. open the "⋯" menu first for copyShot/exportRoute, press Re-capture first for the note) and list each change. Add ONE scenario for the new drawer: order of sections, the corner toggle, the menu opening/closing with Esc, the 2-line description toggle.
- Run the real app with fake data on PORT=8811 and a temporary FLOW_MAP_HOME (never port 9999), with a fake `claude` and a map with screens, history and comments; kill what you start. Playwright: PLAYWRIGHT_CORE=/Users/zoro/j11/mochi-finances/node_modules/playwright-core. Never use the real claude or ~/.claude.
- Visual loop: screenshots at 1440x900 of the states default, menu, recapture, description expanded, a screen with HTML (corner toggle), and a bottom-sheet at 390x800; compare with `renders/*.png` using `node ~/.claude/skills/ui-creator/scripts/compare-shot.mjs`; at most 4 iterations.

## Report
Per state: PASS | NOT-PASS | NOT DESIGNED with the app screenshot path and the design image; differences on purpose; every viewer-check scenario you changed and why; what you tested in the browser; test results; files changed; anything you decided differently.
