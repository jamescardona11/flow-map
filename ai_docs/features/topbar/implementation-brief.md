# Implementation brief: calmer top bar and a neutral "selected" colour (`header` in `src/viewer/viewer.html`)

Design: `boards/TopBar.html` (states `#default #changes #unexplored #menu #custom #nodefault #before`) and `renders/*.png` (incl. `mobile.png` at 390 px). Invented data and stand-in canvas in the board; the real header keeps its real data and logic.

## Goal
1. The header holds nine always-visible controls and wraps to two rows at 1440 px (three on mobile). Keep on the bar only what is used all the time; move the rest into one "⋯" menu, WITHOUT losing a feature and WITHOUT changing behaviour, ids, routes or shortcuts.
2. Amber (`--warn`) is the warning/fork/comment colour. Today it is also the generic "selected" colour (`button.active`, `#compareGroup button.active`, and `#edgesBtn[aria-pressed=false]`), so ordinary toggles look like warnings. Make "selected" neutral, like `#viewToggle button[aria-pressed=true]` already is: background `--raise`, text `--fg`, `box-shadow: inset 0 0 0 1px var(--line2)`.

## Bar (regular map mode), left to right
`← Maps` (#chooseMap), title (#title), counts chip (#sub), then right-aligned: search (#q), flow jump (#flowSel), zoom group (#zoomGroup), compare group (#compareGroup: After/Before/Both), `Changes` (#changesBtn) with a small blue count badge when the map has changed captures (use the same number `#sub` shows as "changed"; no badge when 0), and a "⋯" icon button (new id `topMoreBtn`, `aria-haspopup=menu`, `aria-expanded`, accessible name "More options") opening a menu (new id `topMoreMenu`, role=menu, same keyboard behaviour as the drawer's `#moreMenu`: arrows, Home/End, Esc closes and returns focus, outside click closes; reuse its code pattern or share it, do not break it).
In the menu, in this order: `#edgesBtn` Connections (becomes `role=menuitemcheckbox` with `aria-checked`, check box visual, kbd E), `#flowsBtn` Flows (keeps its popover `#flowsPop` and its "(N hidden)" text; show "N hidden" as a small amber note), `#collapseBtn` Collapse all (keeps its hidden logic), `#groupBtn` Group selected screens (kbd G; keeps `#groupForm` behaviour: the form can show on the bar or in a popover as today, do not redesign it), `#resetBtn` Reset layout (hidden logic kept; small "custom" note when shown), a separator, `#copyTop` Copy annotations (n) (hidden logic kept), `#navBtn` Details panel.
The existing buttons keep their ids: move the elements, do not recreate them. Their click handlers and keyboard shortcuts (E, G, etc.) keep working while the menu is closed.
Non-default indicator: the "⋯" button shows a small blue dot (8 px, `--accent`, offset outside the corner as in the board) whenever any of these is true: connections hidden (`#edgesBtn[aria-pressed=false]`), some flows hidden, a custom layout is active (`#resetBtn` visible), so a hidden-arrows map never looks broken.
`#sub` text: show only non-zero parts: "6 screens", plus " · N unexplored branches" and " · N changed" only when N > 0; the "changed" part may use `--warn` text as in the board. Keep `#legend` as is.
`#chooseMap` must be a ≥ 32 px high target (inline-flex, min-height 32px, padding 0 4px).
`#studyBtn`, `#tourBtn`, `#viewSel`: keep as they are (they only show with several views). PIECES mode (`if (PIECES)` block that moves controls into the existing `details#more`): leave it exactly as it is; the new "⋯" menu applies to the regular mode only and must not appear in PIECES mode.
Narrow widths: the header may wrap, but at 390 px the bar must not be taller than ~3 short rows (see `renders/mobile.png`), the menu stays inside the viewport.

## Amber: where it STAYS (semantic) and where it goes
Stays: fork notes/rails, annotation boxes/numbers/banner, `#blocks`, `#mapChanged`, `.change`, warning chips like `#askState.warn`, busy session dots, `#groupMsg`.
Goes neutral: `button.active` (this class is used by Hotspots, Compare and others: keep the class and logic, change only its look), `#compareGroup button.active`, `#edgesBtn[aria-pressed=false]` (its off-state is now shown by the checkbox in the menu and the dot on "⋯"). Selected segmented controls elsewhere that use amber for plain selection must also go neutral; list what you changed.

## Rules
- Keep EVERY id and all behaviour. Everything in English. Read `AGENTS.md`, `ai_docs/GLOSSARY.md`, `ai_docs/adr/` first. Do not touch the server or the drawer/dock code (they were just reworked: do not regress them).
- Targets ≥ 32 px, contrast ≥ 4.5:1, visible focus, no keyboard trap, menu semantics as above.
- `npx vitest run`, `npm run typecheck` and `tools/viewer-check.ts` must pass (currently 131 tests, 45 scenarios). Update a scenario only where a control moved into the menu (open `topMoreBtn` first) or the header/`#sub` text changed, and list each change. Add ONE scenario: bar controls present, menu items and order, Esc/outside click, the dot appears when connections are hidden and the menu checkbox state matches, `#sub` omits zero parts, and amber is not used for `#compareGroup .active`.
- Run the real app on PORT=8811 with a temporary FLOW_MAP_HOME, a fake `claude`, a map with screens/history/changes (never port 9999, never real claude or ~/.claude); kill what you start. Playwright: PLAYWRIGHT_CORE=/Users/zoro/j11/mochi-finances/node_modules/playwright-core. You may adapt (copy, don't edit in place) the scripts in /private/tmp/claude-501/-Users-zoro/b4384afe-2cbb-46f6-b011-69ed335623dd/scratchpad/drawer/ (env.mjs, shots.mjs, cmp.sh).
- Visual loop: screenshots at 1440x900 of default, with changes, menu open, custom (non-default dot), Before/Both selected, and 390x800; compare with `renders/*.png` using `node ~/.claude/skills/ui-creator/scripts/compare-shot.mjs`; at most 4 iterations.

## Report
Per state PASS | NOT-PASS | NOT DESIGNED with the app screenshot path and the design image; differences on purpose; every viewer-check scenario changed and why; every amber use you changed or kept; what you tested in the browser; test results; files changed; decisions that differ from this brief.
