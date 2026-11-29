# Implementation brief: calmer empty state and one filled button (`src/viewer/viewer.html`)

Design: `boards/Empty.html` (states `#empty #ask #new #idle`) and `renders/*.png`. The board's header and canvas are stand-ins; only the empty-state block and the Ask Claude button matter.

## Change 1: the empty state (`showEmptyMapHelp`)
Today it says "This map has no screens yet. Describe the first one under "New screen" and Claude creates it, or start from an example.", while the New screen panel is already open below, and the folder path is a large monospace box with "Copy path" and "Open another map…" at the same level as the main action.
New:
- `h2` "Start your map" (unchanged).
- One short line: "Describe the first screen below, or start from an example."
- The three example chips unchanged (same labels, same behaviour: they fill `#nsTitle`/`#nsDescription`, open the New screen pane, focus the description).
- One quiet footer row, muted, 12 px, centred, wrapping only if it has to: "Saved in" + the folder path in small muted monospace, truncated with an ellipsis (max ~260 px; the FULL path in `title` and available to screen readers) + a small ghost "Copy" button (keep `copyButton` behaviour; its accessible name stays "Copy the folder path" or the existing name, say which) + a "·" separator (aria-hidden) + the "Open another map…" link (target ≥ 32 px high, `/choose` as today).
- The empty block gets `max-width` 560 px and sits a bit higher (top ~30%) so the open panel does not crowd it. Do NOT change the "All flows are hidden…" variant.

## Change 2: only one filled blue button when the panel is open
Today `#askOpen` is always `button.pri` (filled blue) and the panel's own send button is too, so two filled blues compete; `#askOpen[aria-expanded=true]` only adds a focus-like ring.
New rule:
- Panel closed: `#askOpen` is the filled primary, as now.
- Panel open on any pane: `#askOpen` is NOT filled: neutral (`--panel2` background, `--fg` text, 1px `--line2` border, same weight).
- Panel open on the "Change the map" pane (the pane `#askOpen` opens, `aria-expanded=true`): `#askOpen` shows the pressed state: background `rgba(140,196,238,.16)`, text `--accent`, `box-shadow: inset 0 0 0 1px rgba(140,196,238,.35)`; remove the outer ring.
- On narrow widths (icon only) the same states apply to the icon button.
Keep `aria-expanded`, `aria-controls` and every handler. The panel's primary buttons (Send, Ask for the screen, Capture it now) stay as they are.

## Rules
- Keep every id and behaviour; everything in English; read `AGENTS.md`, `ai_docs/GLOSSARY.md`, `ai_docs/adr/` first. Do not touch the server, the drawer, the top bar or the session picker.
- IMPORTANT: another Claude session commits to this same checkout and branch (work on "pieces": `src/viewer/pieces-reader.html`, `src/pieces-note.ts`, server). Run `git status --short` before you start and before you finish; edit only the empty-state code and the `#askOpen` CSS/JS in `src/viewer/viewer.html` and the scenarios in `tools/viewer-check.ts`; do not stage or commit anything; if files outside those two change under you, do not touch them and tell me.
- Targets ≥ 32 px (the "Copy" ghost button 28 px is allowed), contrast ≥ 4.5:1, visible focus.
- `npx vitest run`, `npm run typecheck` and `tools/viewer-check.ts` must pass (baseline: 132 tests, 46 scenarios). Update a scenario only where it asserts the old empty-state text/structure or the old `#askOpen` look, and list each change. Add assertions (in the existing empty-state scenario or one new scenario): the new text, the footer row, the truncated path with the full path in `title`, and the three `#askOpen` states (closed = filled; open on New screen = neutral; open on Change the map = pressed).
- Run the real app on PORT=8811 with a temporary FLOW_MAP_HOME (never 9999; never the real claude or ~/.claude); kill what you start. Playwright: PLAYWRIGHT_CORE=/Users/zoro/j11/mochi-finances/node_modules/playwright-core. Adapt (copy, don't edit in place) the scripts in /private/tmp/claude-501/-Users-zoro/b4384afe-2cbb-46f6-b011-69ed335623dd/scratchpad/topbar/ (env.mjs, shots.mjs).
- Visual loop: screenshots at 1440x900 of the empty map (panel on New screen), a map with screens and the panel closed, with the Change pane open, and the empty map at 390x800; compare with `renders/*.png` via `node ~/.claude/skills/ui-creator/scripts/compare-shot.mjs`; at most 3 iterations.

## Report
Per state PASS | NOT-PASS | NOT DESIGNED with screenshot paths; differences on purpose; scenarios changed and why; what you tested in the browser; test results; files changed; anything that differs from this brief; whether any file outside your scope changed during the run.
