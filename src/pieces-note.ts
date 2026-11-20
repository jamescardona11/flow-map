import { access } from "node:fs/promises";
import { join } from "node:path";
import { FLOW_MAP_COMMAND, ONE_COMMAND_AT_A_TIME_RULE, shellQuote } from "./skill-command.ts";

/**
 * What a request must say when the map is a map of pieces (the folder has `pieces.json`): the source to edit, the command that
 * builds the map from it, and the shape of each layer. The run can read and edit only the map folder, so the shapes go in the
 * message instead of a pointer to the skill's reference. Empty for a map of screens.
 */
export async function piecesNote(folder: string): Promise<string> {
  try {
    await access(join(folder, "pieces.json"));
  } catch {
    return "";
  }
  return [
    "This map is a map of pieces. Its source is `pieces.json` in the map folder: edit that file, never `map.json`.",
    `After each edit, build the map: \`${FLOW_MAP_COMMAND} pieces ${shellQuote(folder)}\`. It writes nothing and lists the problems when a reference does not resolve.`,
    ONE_COMMAND_AT_A_TIME_RULE,
    "Read `pieces.json` with the Read tool. If what is asked for is already there, say so and change nothing.",
    "A selected screen is a piece: its id is the `id` of a node in `pieces.json`.",
    "Shapes, each in its own list of `pieces.json`, each pointing at pieces by id:",
    '- a question card, in `cards`: `{"id", "q", "a", "piece"}`',
    '- a critical point, in `risks`: `{"id", "title", "severity": "high" | "medium" | "low", "why", "mitigation"?, "nodes": [ids], "evidence"}`',
    '- a decision, in `decisions`: `{"id", "title", "why", "rejected"?, "cost"?, "source"?, "nodes": [ids], "evidence"}`',
    '- a step of a walkthrough, in `walkthroughs[].steps`: `{"piece", "from"?, "title", "note", "event"?}`; `from` needs an arrow from it to the piece',
    '- a term, in `glossary`: `{"id", "term", "def"}`; a fact of a piece, in its `facts`: `{"k", "v"}`',
    "`evidence` says how sure a statement is. You cannot read the code from here, so write `deduced`, unless the person gives the fact in the request: then `read`. Never `verified`.",
  ].join("\n");
}
