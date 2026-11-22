import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isMissing, lstatOrUndefined } from "./fs-util.ts";
import type { Recent } from "./recents.ts";

const MAX_LISTED = 30;

type Entry = { folder: string; title: string; created: number; last_seen?: number };

/**
 * The live maps of Claude Code sessions, most recently seen first. The registry (`live/index.json` in the data folder) is written
 * by the `flowmap.py live` hook; a session whose map folder was deleted is left out.
 */
export async function listLiveSessions(dataDir: string): Promise<Recent[]> {
  let registry: Record<string, Entry>;
  try {
    registry = JSON.parse(await readFile(join(dataDir, "live", "index.json"), "utf8")) as Record<string, Entry>;
  } catch (error) {
    if (isMissing(error) || error instanceof SyntaxError) return [];
    throw error;
  }
  const entries = Object.values(registry).sort((a, b) => (b.last_seen ?? b.created) - (a.last_seen ?? a.created)).slice(0, MAX_LISTED);
  const present = await Promise.all(entries.map((entry) => lstatOrUndefined(join(entry.folder, "map.json"))));
  return entries.filter((_, index) => present[index]).map(({ folder, title }) => ({ path: folder, title }));
}
