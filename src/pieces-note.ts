import { join } from "node:path";
import { lstatOrUndefined } from "./fs-util.ts";
import { FLOW_MAP_COMMAND, ONE_COMMAND_AT_A_TIME_RULE, shellQuote } from "./skill-command.ts";

/**
 * What a request must say when the map is a map of pieces (the folder has `pieces.json`): the source to edit, the command that
 * builds the map from it, and the shape of each layer. The run can read and edit only the map folder, so the shapes go in the
 * message instead of a pointer to the skill's reference. Empty for a map of screens.
 */
export async function piecesNote(folder: string): Promise<string> {
  if (!(await lstatOrUndefined(join(folder, "pieces.json")))) return "";
  return [
    "This map is a map of pieces. Its source is `pieces.json` in the map folder: edit that file, never `map.json`.",
    `After each edit, build the map: \`${FLOW_MAP_COMMAND} pieces ${shellQuote(folder)}\`. When a reference does not resolve it writes nothing and lists the problems.`,
    ONE_COMMAND_AT_A_TIME_RULE,
    "Read `pieces.json` with the Read tool. If what is asked for is already there, say so and change nothing.",
    "A selected screen is a piece: its id is the `id` of a node in `pieces.json`.",
    "Shapes, each in its own list of `pieces.json`, each pointing at pieces by id:",
    '- a question card, in `cards`: `{"id", "q", "a", "piece"}`',
    '- a critical point, in `risks`: `{"id", "title", "severity": "high" | "medium" | "low", "why", "mitigation"?, "nodes": [ids], "evidence"}`',
    '- a decision, in `decisions`: `{"id", "title", "why", "rejected"?, "cost"?, "source"?, "nodes": [ids], "evidence"}`',
    '- a step of a walkthrough, in `walkthroughs[].steps`: `{"piece", "from"?, "title", "note", "event"?, "travels"?}`; `from` needs an arrow from it to the piece; `travels` is the short name of what goes along the arrow. Write no `code` on a step: you cannot read the code from here',
    '- the story the map opens on, at the top level of `pieces.json`: `{"flow": id of a walkthrough, "claim": one sentence}`; its walkthrough has at most 12 steps and tells one case with no branches (no `if`, `unless`, `otherwise` or `else` in a title); on a map that is not a session, each of its steps also needs `no_code`, a short text saying why it has no code',
    '- a term, in `glossary`: `{"id", "term", "def"}`; a fact of a piece, in its `facts`: `{"k", "v"}`',
    "`evidence` says how sure a statement is. You cannot read the code from here, so write `deduced`, unless the person gives the fact in the request: then `read`. Never `verified`.",
  ].join("\n");
}
