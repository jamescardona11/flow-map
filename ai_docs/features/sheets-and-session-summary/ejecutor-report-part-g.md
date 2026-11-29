# Part G: captures above their piece, and a mode All / Screens / Map

Continues ejecutor-report.md. Executor: Sonnet, --yolo.

## Checklist
- [x] G1 a piece that lists real screens in meta.media shows its first one above its card, with +N, a click opens that screen's detail, a piece without screens shows none, cards do not overlap, arrows leave from the card and not the thumbnail. Test: viewer-check `piecesShowTheirFirstCaptureAboveTheCard`.
- [x] G2 control "All | Screens | Map" next to #flowSel (outside More); the mode never changes the person's hidden flows; choice stored per map. Test: viewer-check `captureModeSwitchesBetweenAllScreensAndMap`.
Test file fingerprint 477e2ef, unchanged between red and green. Red seen by me: no thumbnail, galleries drawn by default, no control.

## Evidence (run by me)
- Whole viewer-check 58 PASS, 0 FAIL (56 + 2).
- Test lines vs code lines: 142 test / 53 code (the tests build a fixture with real screens and galleries).
- Screenshots of cerebro-gen-ui (All, Screens, Map) and of the assistant map (control outside More): taken by the executor, not looked at by me.

## Vitest
- `test/window.test.ts` and `test/cli.test.ts` fail intermittently ("the app is already running, it must not be started"). The CLI treats the app as not answering when `GET /` takes more than 1000 ms, and the machine had a load average of 70-100 (other sessions).
- Counts from the logs, window.test.ts alone: with my change 4 of 10 runs passed all 6 tests; without it (viewer.html and viewer-check.ts stashed) 10 of 11 runs passed. One baseline run also failed (3 of 6), so the test is flaky without my change.
- That difference is unexplained. I found no code path where viewer.html is read for `GET /` (only map-page.ts reads it, when serving a map). I cannot rule out that my change makes it worse. A clean check needs a quiet machine.

## Deviations
- Unrequested fix: the mode does not apply while the existing "Screens" view tab is open (without it that view was empty on the assistant map). Not covered by a test.
- In All and Map modes a gallery flow is never drawn, even if the person ticks it in the Flows menu.
- The tests added a helper `skillCli` and `buildGalleryMap` next to `buildPiecesMap`; `buildPiecesMap` now calls `skillCli`.

## Not verified
- The real map cerebro-gen-ui after the change: I did not open it.
- The legend counts mode-hidden items as "hidden" (for example "59 screens (48 hidden)" in Screens mode).
- On the assistant map there are two things called "Screens": the view tab and the mode button.

## Not done yet
- The gallery flow of cerebro-gen-ui is still visible by default (data change with `flowmap.py flow --hide`).
- UML diagrams cannot be enlarged on a piece page; the base summary node for pieces maps.
