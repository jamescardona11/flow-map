# Flow Map dock: compact bar — brief

Sources: owner's screenshot of the running app (CleanShot 11.49.10), owner's reference screenshot of a floating tool pill with a highlighted "Ask Claude" button (CleanShot 11.47.11), `ai_docs/ui-redesign/` (previous redesign, now in the app), story claude#15 (`.scratch/vincular-sesion-desde-app/15-ligar-desde-la-app.md`) and ADR 0003. Observed vs assumed is marked.

## Inventory of the current dock (observed, screenshot 1)
1. A card ~650 px wide, 200 px tall, centred at the bottom of the canvas, always open.
2. Tabs: Change the map / New screen / Capture now.
3. Chip "Runs on its own" + "?" button (opens the how-to-link text).
4. A form per tab (New screen: Title, Action, What the screen needs, checkbox, two buttons).
5. Bottom-right hint text "Scroll to pan · Ctrl/⌘ + scroll…".

## Problems (each cites a region)
- P1 (1, 2, 4): the dock is a form that is always open, on an empty canvas or a full one. It takes ~20 % of the window height even when the person is just looking at the map.
- P2 (2): three equal tabs; the primary action (ask Claude) has no more weight than "Capture now".
- P3 (3): the session is shown as a chip and a "?" with instructions to run a command inside another terminal; there is no way to see or pick a session from the app (story claude#15).
- P4 (5): a hint text floats bottom-right, outside the dock.

## Reference (screenshot 2), what is worth copying
A single floating pill, icon buttons with a quiet selected state, thin separators, one text button with weight ("Ask Claude"). Everything else is tucked away until needed. Only the pattern, not its tools: Flow Map's canvas has no draw/shape/sticky tools, so none is drawn.

## People and tasks
1. Look at and move around the map with nothing in the way.
2. Ask Claude for a change (the main task), with a comment or an image attached.
3. Ask for a new screen, or capture what is running now.
4. Know which Claude answers (own Claude or a Claude Code session) and change it.
5. Mark an area of the selected screen (comment).

## Criteria (weights add to 100)
| Criterion | W | 5 looks like | 1 looks like |
|---|---|---|---|
| Canvas first when idle | 25 | one pill ≤ 56 px tall; ≥ 94 % of the height is canvas | a form stays open |
| Ask Claude is the one primary action | 20 | one highlighted button; other actions quieter | three equal tabs |
| Session is visible and changeable | 20 | chip in the pill opens a picker: ranked list, confirm, honest unreachable state | chip + "?" + a command to run elsewhere |
| Keeps the contract | 15 | every existing id and route kept or mapped 1:1; no tool the canvas cannot do | invented tools |
| States are honest | 10 | unlinked, linked, gone, busy session, unreachable, each distinct | one amber line |
| Accessible | 10 | contrast ≥ 4.5:1, targets ≥ 32 px, focus visible, Esc closes | icon buttons without names |

## Data contract (the screen exists)
Ids kept as in `ai_docs/ui-redesign/implementation-brief.md`: `ask askText askAttach askSend askState askWorker askHelpBtn askHelp askMsg askImages newScreen nsTitle nsDescription nsFrom nsFromLabel nsAction nsSend nsCapture annBtn`.
- Real data: session status `/__flowmap-app/session` (`linked`, `alive`); the session list is new (story claude#15: `GET /__flowmap-app/linkable-sessions` returning name, folder, status busy/idle, updatedAt, `linkable`; `POST /__flowmap-app/link-session` with the chosen id).
- Board invents: map "Orbit Pay", sessions "orbit-pay · app", "orbit-pay · worktree", "billing-api", "notes", folders and times.
- States the data can have and the board shows: no session / linked and alive / gone; session list with busy and idle sessions, one current, one not linkable; empty map.
- Not drawn because the data cannot have it: drawing tools, hand/select modes, delivery confirmation (the app only says "sent").
- `annBtn` (Mark area, key A) works only with a screen selected: the pill shows it disabled with a reason when none is.
