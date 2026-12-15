import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { readLayout } from "./layout-groups.ts";
import { readMap } from "./map-check.ts";
import { buildNoticePage } from "./notice-page.ts";

const PLACEHOLDER = "/*__FLOWMAP_DATA__*/";
const VIEWER_PATH = join(import.meta.dirname, "viewer", "viewer.html");
// What a map of pieces adds to the page lives in its own file, so the viewer and it change without touching each other.
const PIECES_PATH = join(import.meta.dirname, "viewer", "pieces-reader.html");
// How a piece looks (icons, types, the look the reader chose): one file the atlas, the story and the pieces' pages share. It goes before the viewer's script.
const FACE_PATH = join(import.meta.dirname, "viewer", "piece-face.html");
const FACE_PLACEHOLDER = "<!--__FLOWMAP_PIECE_FACE__-->";
// The story of one flow, what a map of pieces opens on when its source names one.
const STORY_PATH = join(import.meta.dirname, "viewer", "story-reader.html");

// Per screen: enough text for the viewer's "screen text" search tier without a page that grows with the trees.
const SEARCH_TEXT_LIMIT = 4000;
const FRAME_RUN = /\(\s*-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){3}\s*\)/g;

/** The text of each screen's captured tree, ready for the viewer's search: lowercase, no frames, one line. A screen without a tree has no entry. */
async function readSearchText(folder: string, screens: { id: string }[]): Promise<Record<string, string>> {
  const entries = await Promise.all(screens.map(async ({ id }) => {
    const tree = await readFile(join(folder, "trees", `${id}.txt`), "utf8").catch(() => null);
    if (tree === null) return null;
    return [id, tree.replace(FRAME_RUN, " ").toLowerCase().replace(/\s+/g, " ").trim().slice(0, SEARCH_TEXT_LIMIT)] as const;
  }));
  return Object.fromEntries(entries.filter((entry) => entry !== null));
}

/** The viewer page with the map folder's data embedded, as the skill's `build` does; the notice page if the folder is not a usable map. */
export async function buildMapPage(folder: string): Promise<string> {
  const checked = await readMap(folder);
  if ("problem" in checked) return buildNoticePage(checked.problem);
  const { map } = checked;
  const [{ positions: layout }, realFolder, viewer, face, pieces, story, search] = await Promise.all([
    readLayout(folder), realpath(folder), readFile(VIEWER_PATH, "utf8"), readFile(FACE_PATH, "utf8"), readFile(PIECES_PATH, "utf8"), readFile(STORY_PATH, "utf8"), readSearchText(folder, map.screens),
  ]);
  const payload = JSON.stringify({ ...map, search, layout, folder: realFolder }).replaceAll("</", "<\\/");
  return viewer.replace(FACE_PLACEHOLDER, () => face).replace(PLACEHOLDER, () => `const DATA = ${payload};`).replace("</body>", () => `${pieces}${story}</body>`);
}
