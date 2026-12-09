import { readdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { readLayout } from "./layout-groups.ts";
import { readMap } from "./map-check.ts";
import { buildNoticePage } from "./notice-page.ts";

const PLACEHOLDER = "/*__FLOWMAP_DATA__*/";
const VIEWER_PATH = join(import.meta.dirname, "viewer", "viewer.html");
// What a map of pieces adds to the page lives in its own file, so the viewer and it change without touching each other.
const PIECES_PATH = join(import.meta.dirname, "viewer", "pieces-reader.html");
// The story of one flow, what a map of pieces opens on when its source names one.
const STORY_PATH = join(import.meta.dirname, "viewer", "story-reader.html");
const CONDENSED_PATH = join(import.meta.dirname, "viewer", "condensed-reader.html");
const CONDENSED_FOLDER = "condensed-story";
const PAGE_TITLE = /<title>([^<]*)<\/title>/i;
const NAMED_REFERENCES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const CHARACTER_REFERENCE = /&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi;
const MAX_CODE_POINT = 0x10ffff;
const decodeReferences = (text: string) =>
  text.replace(CHARACTER_REFERENCE, (reference, hex: string, decimal: string, name: string) => {
    if (name) return NAMED_REFERENCES[name.toLowerCase()]!;
    const codePoint = parseInt(hex ?? decimal, hex ? 16 : 10);
    return codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : reference;
  });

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

async function readCondensedStories(folder: string): Promise<{ file: string; title: string }[]> {
  const names = await readdir(join(folder, CONDENSED_FOLDER)).catch(() => []);
  const pages = names.filter((name) => name.endsWith(".html")).sort();
  return Promise.all(pages.map(async (name) => {
    const html = await readFile(join(folder, CONDENSED_FOLDER, name), "utf8");
    const title = decodeReferences(html.match(PAGE_TITLE)?.[1]?.trim() ?? "") || name.slice(0, -".html".length).replace(/[-_]+/g, " ");
    return { file: `${CONDENSED_FOLDER}/${name}`, title };
  }));
}

/** The viewer page with the map folder's data embedded, as the skill's `build` does; the notice page if the folder is not a usable map. */
export async function buildMapPage(folder: string): Promise<string> {
  const checked = await readMap(folder);
  if ("problem" in checked) return buildNoticePage(checked.problem);
  const { map } = checked;
  const [{ positions: layout }, realFolder, viewer, pieces, story, condensedReader, search, condensed] = await Promise.all([
    readLayout(folder), realpath(folder), readFile(VIEWER_PATH, "utf8"), readFile(PIECES_PATH, "utf8"), readFile(STORY_PATH, "utf8"),
    readFile(CONDENSED_PATH, "utf8"), readSearchText(folder, map.screens), readCondensedStories(folder),
  ]);
  const payload = JSON.stringify({ ...map, search, layout, condensed, folder: realFolder }).replaceAll("</", "<\\/");
  return viewer.replace(PLACEHOLDER, () => `const DATA = ${payload};`).replace("</body>", () => `${pieces}${story}${condensedReader}</body>`);
}
