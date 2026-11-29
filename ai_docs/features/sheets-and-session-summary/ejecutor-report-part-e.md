# Part E: another map beside one that already exists

Continues ejecutor-report.md. Executor: Sonnet, --yolo.

## Checklist
- [x] E1 `flowmap.py sibling <folder>` prints the first free `<folder>-2`, `-3`, ..., creates nothing, exits 0; an empty directory counts as free; a trailing slash works. Test: test_flowmap `test_sibling_prints_the_first_free_folder_and_creates_nothing` (fingerprint 61c56af, unchanged between red and green). Red seen: `invalid choice: 'sibling'`.
- [x] E2 skill/SKILL.md step 2 of "Before touching the app" has the rule (ask once: update or create another; to create another run `sibling`; never overwrite or delete); schema.md lists the command. Checked by reading, no test.

## Evidence (run by me)
- skill tests 111 OK. Real run: `sibling ~/.flow-map/maps/cerebro-bff-pantallas` printed `...-pantallas-2` and the maps folder did not change.
- Test lines vs code lines: 24 test / 15 code.

## Decisions taken
- A command and a rule in SKILL.md, not a flag on `init` or `pieces --new`: less surface, `init` still refuses to overwrite.
- The skill asks once (update or create another) instead of always creating another.

## Not verified
- That a real Claude session follows the new rule in SKILL.md (instructions, not code).
- Race: two sessions asking at the same time can get the same folder (the command creates nothing).
- A broken symlink named `<folder>-N` counts as free.

## Not done (offered)
- Option B, a "New map" button in the app. Not asked for (the person chose A).
