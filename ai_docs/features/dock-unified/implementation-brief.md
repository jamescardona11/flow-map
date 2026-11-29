# Implementation brief: the dock is ONE container that grows (`src/viewer/viewer.html`)

Design: `boards/Unified.html` (states `#idle #ask #new #capture #sessions #confirm #off #gone #linked #empty`) and `renders/*.png` (`mobile.png`, `mobile-sessions.png` at 390 px). The board's header and canvas are stand-ins.

## Problem
The bar and the panel (or the session picker) are two separate floating boxes, each with its own border, shadow and radius, of different widths, 10 px apart. Opened, they read as two disconnected components. The owner's words: the bar should expand.

## Change
One container (the dock) that holds, top to bottom: the panel OR the session picker (only one at a time, only when open) and the bar as its bottom row. Closed, the container is just the bar (as today, fit-content width). Open, the container grows upward and takes the width of its content: 640 px for the panel, 460 px for the picker (both capped at `calc(100% - 32px)`; on phones `calc(100% - 16px)`), and the bar row stretches to the full width.
- The container owns the background (`--panel`), the 1px `--line2` border, the 16px radius, the shadow and `overflow:hidden`. The panel, the picker and the bar lose their own border, shadow, background and radius. A 1px `--line` hairline separates the content area from the bar row.
- Bar row when expanded: tools on the left (Mark area | New screen, Capture now), the session chip and "Ask Claude" pushed to the right with a flexible spacer (as in the board). The separator that sits between the tools and the chip is hidden while expanded.
- Keep everything else of the bar: the tool pressed states, the chip states and classes, `#askOpen` filled / neutral / pressed rules, the short "Ask" label on phones.
- Every id, handler, `aria-expanded`/`aria-controls`, focus return, Esc behaviour and the rule that hides the dock while a run card is shown stay exactly as they are. Keep the `--dock-right` shift when the drawer opens, and the positions the empty state and other elements compute from the dock's size or position (check them: the empty state's panel-aware layout and its phone rules).
- Only one of panel/picker is open at a time already: keep that.
- No animation is required. If you add a short transition, respect `prefers-reduced-motion`.

## Rules
- Keep every id and behaviour; everything in English; read `AGENTS.md`, `ai_docs/GLOSSARY.md`, `ai_docs/adr/` first. Do not touch the server, the drawer, the top bar or the empty-state text.
- IMPORTANT: another Claude session commits to this same checkout and branch (work on "pieces": `src/viewer/pieces-reader.html`, `src/pieces-note.ts`, server). Run `git status --short` before you start and before you finish; edit only the dock markup/CSS/JS in `src/viewer/viewer.html` and the scenarios in `tools/viewer-check.ts`; do not stage or commit; if other files change under you, do not touch them and tell me.
- Targets >= 32 px, contrast >= 4.5:1, visible focus; keyboard behaviour unchanged.
- Baseline: 132 vitest tests, 48 viewer-check scenarios, typecheck clean. After your work all pass; list the scenario names you ran (do not eyeball a count). Update a scenario only where it asserts the old geometry (separate boxes, the gap between bar and panel, widths, borders); list each change and why. Add assertions to an existing dock scenario (or one new `unifiedDock`): closed = one box the width of the bar; panel open = ONE element chain (the panel and the bar share the same container, same left/right edges, no gap, the container is 640 px wide on desktop); picker open = 460 px; panel, picker and bar have no border/shadow of their own; at 390 px the container fits inside the viewport.
- Run the real app on PORT=8811 with a temporary FLOW_MAP_HOME (never 9999, never the real claude or ~/.claude); kill what you start. Playwright: PLAYWRIGHT_CORE=/Users/zoro/j11/mochi-finances/node_modules/playwright-core. Adapt (copy, don't edit in place) scripts in /private/tmp/claude-501/-Users-zoro/b4384afe-2cbb-46f6-b011-69ed335623dd/scratchpad/polish/ (env.mjs, shots.mjs).
- Visual loop: screenshots at 1440x900 of idle, Change pane open, New screen open, Capture open, picker open (list), picker confirm, empty map; and 390x800 of the panel open and the picker open; compare with `renders/*.png` via `node ~/.claude/skills/ui-creator/scripts/compare-shot.mjs` (crop to the dock); at most 3 iterations.

## Report
Per state PASS | NOT-PASS | NOT DESIGNED with screenshot paths; differences on purpose; scenarios changed and why; what you tested in the browser; test results with the scenario list; files changed; whether any file outside your scope changed during the run; anything that differs from this brief.
