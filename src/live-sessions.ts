import { join } from "node:path";
import { lstatOrUndefined } from "./fs-util.ts";
import { readRegistry } from "./live-registry.ts";
import type { Recent } from "./recents.ts";

const MAX_LISTED = 30;

/**
 * The live maps of Claude Code sessions, most recently seen first. The registry (`live/index.json` in the data folder) is written
 * by the `flowmap.py live` hook; a session whose map folder was deleted is left out.
 */
export async function listLiveSessions(dataDir: string): Promise<Recent[]> {
  const entries = (await readRegistry(dataDir)).slice(0, MAX_LISTED);
  const present = await Promise.all(entries.map((entry) => lstatOrUndefined(join(entry.folder, "map.json"))));
  return entries.filter((_, index) => present[index]).map(({ folder, title }) => ({ path: folder, title }));
}
