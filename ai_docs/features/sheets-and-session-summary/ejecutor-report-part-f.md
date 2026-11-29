# Part F: lanes start after the real width of the previous lane

Continues ejecutor-report.md. Executor: Sonnet, --yolo.

## Checklist
- [x] F1 in a big map (more than 30 screens), the hole between a narrow lane and the next lane is the lane gap (120 + GAP_X), not the width of the widest lane. Test: viewer-check `lanesStartAfterTheRealWidthOfThePreviousLane` (fingerprint b9a74dd, unchanged between red and green). Red seen, measured by me: hole 2630px, limit 350.

## Evidence
- Run by me: whole viewer-check 56 PASS, 0 FAIL.
- Run by the executor: vitest 136 passed; a screenshot of the 31-piece fixture after the fix (I looked at it: the lane gaps equal the column gaps).
- Test lines vs code lines: 32 test / 12 code.

## Not verified
- The real map `cerebro-gen-ui` was not opened after the fix.
- The real captures are still a separate flow in that map (design choice, not touched). The person was asked whether to hide `galeria-a2ui-captura-real` by default; no answer yet.
- The second screenshot the person sent (two real screens above a row of seven pieces) was not diagnosed.

## Decisions taken
- Cumulative lane offsets only; BIG_MAP, LANES, the order of flows and `custom` positions are unchanged.
