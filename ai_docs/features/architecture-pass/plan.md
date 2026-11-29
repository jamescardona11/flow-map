# Architecture pass (24-nov, ejecutor --yolo)

BASE = 4ba11c8 (branch feat/link-session-from-app, all local, no push). Baseline skill suite: 116 OK.
Evidence: three read-only reviews (skill Python, Node app + viewer, real data audit of ~/.flow-map), summarized below.

## Findings that drive the work (real, measured)
- 18 of 50 maps: map.json title != pieces.json title. 17 of 44 registry entries: map.json title != registry title. Only 27 consistent in all three.
- 13 registry entries have `runs`/`spent` null: `_bump` does `.get("runs",0)+1` -> TypeError. `failures` is 0 everywhere but drain.log has 98 failures.
- drain.log: 22 JSONDecodeError, 15 `KeyError: 'pattern'` (pieces `check` raises instead of reporting), 93 `claude exited 1`.
- `request_update` reads the queue outside the lock (can lose a concurrent notice).
- map.json / pieces.json written non-atomically while the app watches the folder (flowmap._save, pieces._write_json).
- 11 registry entries point at a transcript that no longer exists.
- recents.json: 6 of 14 paths dead; titles frozen at open time; nothing enumerates all maps (3 partial lists merged by hand in server.ts:909).
- Viewer search tier "screen text" is dead: map-page.ts:21 embeds `search: {}`.
- No item has a date or a lifecycle status (only 4 decisions have `status: replaced`).
- Docs out of step: ai_docs/live-session-maps.md lists 6 registry fields, code uses 15; schema.md misses pieces.json, lock, archive, edge kind/highlight; limits (60/200 chars) documented, enforced nowhere.
- runs.jsonl does not exist yet (no run since the commit): check later.

## Stories, in order (hand-parallel only when files are disjoint; commit by explicit path)
Wave 1 (parallel): P1 live.py robustness and titles; P2 pieces/flowmap robustness and atomic writes.
Wave 2: R1 Registry module (live.py -> registry.py: index, queue, spend, control read); R2 MapFolder module (paths + atomic read/write).
Wave 3: L1 lifecycle fields (status active|done|stale, `confirmed` date) in pieces.json: check + deterministic stamping by `_update` + prompt rule; L2 lint report `pieces --lint`.
Wave 4: C1 checkpoint findings in code (neighbours, stale, duplicates, orphans) fed to the run; K1 capture reuse by tree fingerprint (flowmap.py).
Wave 5 (TS): M1 catalog module + one typed registry reader; M2 start page: search box replaces the path box, recents pruned; M3 fix dead search tier; V1 viewer renders done (struck) / stale (dim).
Wave 6: docs and metadata cleanup (ai_docs, schema.md, pieces.md); final full verification; report.

## Decisions taken (yolo)
- Hand-parallel in one checkout (proven earlier today with disjoint files and explicit-path commits) instead of the unproven Workflow script with worktrees.
- Behaviour fixes before refactors; refactors in `refactor` mode (tests pass before and after).
- No push, no merge. cc-review is the user's to run.
