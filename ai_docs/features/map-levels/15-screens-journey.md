# 15: A numbered journey over the screens of a captured app

## Story
As a person who captured an app, I want to mark a numbered journey through its screens, so that I can show one path on top of everything that exists.

Requires: #1
UI: none new. The app's tour (the walkthrough bar that lights a piece and its arrow) is reused; this story adds the numbers on the screens of the journey.

## Acceptance criteria
- [ ] Given a map of screens, when the author runs `flowmap.py journey <folder> --id <id> --title <text> --step <screen> "<what happens>" ...` (one `--step` per screen, in order), then the journey is saved in the map as a walkthrough whose steps name those screens, each step after the first coming from the screen before it; running it again with the same id replaces that journey; and a screen that does not exist, or a step that goes from a screen to one it has no edge to, is refused with a message that names the screen and the step.
- [ ] Given a map of screens with a journey, when the reader starts its tour in the app, then each screen of the journey shows its step number, the screen of the current step is lit, and when the tour ends the numbers go away.
- [ ] Given a map of screens that has no journey, or a map of pieces, when it is opened, then nothing changes: no number, no new button.

## Plan
- Skill: a new command `journey` in `flowmap.py`. It reads `map.json`, checks every step against the screens and edges the map already has (a journey is made of what exists, it creates no screen and no edge), and writes it to `meta.walkthroughs` with the same shape the pieces maps use (`{id, title, steps: [{piece, from?, title}]}`, `piece` being the id of a screen). Nothing else in the map changes. The `schema.md` reference and `screens.md` gain the command.
- App: the tour of the viewer already works with any node id; the story adds, while a tour runs, a numbered badge on each screen of the journey (the number of its first step) and removes them when it ends. The tour button must be reachable on a map of screens that has a journey.
- A screen visited twice shows its first number only.

## Out of scope
- Drawing the journey as a separate diagram, or a story view for screens maps.
- Creating screens or edges from `journey`; reading a journey from the app's captures.
- A journey on a map of pieces (those use `pieces.json` and the story).
- Editing a journey in the app.

## Suggestions (your call)
- The name `journey` avoids the word route, which the app already uses for the shortest way between two screens and for route videos.

## Decisions
- r17-reuse-tour: a journey is a walkthrough in `meta.walkthroughs` and the existing tour shows it (supervisor, `--yolo`; set aside: a new data shape and a new viewer mode).
- r17-journey-name: the command is `journey`, not `route` (supervisor, `--yolo`; `route` already means two other things in the app).
- r17-made-of-what-exists: a step that has no edge from the previous screen is refused (supervisor, `--yolo`; a journey over the screens must follow the arrows the map has, as a story step follows an arrow of the pieces).
- r17-first-number: a screen visited twice shows the number of its first step (assumption: one badge per screen).
- r17-no-redesign: the tour bar and its keys do not change (assumption: not asked).
- r17-journey-visible: while a tour runs, the screens of the journey are drawn at 0.7 opacity so their numbers can be read; the tour does not light them otherwise (supervisor, `--yolo`, answering the executor; the criterion is false if the number sits on a screen at 0.16; a small deviation from r17-no-redesign, limited to the screens of the journey).
- r17-pieces-refused: `journey` refuses a map whose screens are pieces, with a clear message, because the next `pieces` build would erase it (supervisor, `--yolo`; one more row in the refusals table of the test of criterion 1).
- r17-steps: at least one `--step` is required; one step is accepted; a repeated consecutive screen needs its own edge (assumption: the simplest reading of "made of what exists").
- r17-strings: the tour card keeps its words ("Open piece", "Step N of M") on a map of screens (assumption: not asked; reported as a rough edge).
