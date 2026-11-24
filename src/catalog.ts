import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { readRegistry } from "./live-registry.ts";
import { readMap } from "./map-check.ts";
import type { Recent } from "./recents.ts";

export type MapKind = "session" | "pieces" | "screens";
export type CatalogEntry = { path: string; title: string; kind: MapKind; updatedAt: number };

/** Where in a map a query matched, best first. */
export const SEARCH_FIELDS = ["title", "node", "decision", "risk", "screen"] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];
/** A blank query lists the maps, so `field` and `snippet` are there only for a real match. */
export type SearchHit = { path: string; title: string; kind: MapKind; field?: SearchField; snippet?: string };

export type Catalog = {
  list(): Promise<CatalogEntry[]>;
  search(query: string): Promise<SearchHit[]>;
};

type Doc = { field: SearchField; text: string; folded: string };

/** What is kept of one map folder. It is valid while the mtimes of map.json and pieces.json are the ones it was read at. */
type Cached = {
  mapMtimeMs: number;
  piecesMtimeMs: number | null;
  title: string;
  screens: { title: string; flow: string }[];
  /** The searchable text. It is built by the first search, so `list()` never reads pieces.json. */
  docs?: Promise<Doc[]>;
};

const SNIPPET_BEFORE = 30;
const SNIPPET_AFTER = 70;

/** Lowercase without accents, keeping the length of the text so an index in the result is an index in the original. */
function fold(text: string): string {
  return Array.from(text, (char) => {
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return plain.length === char.length ? plain : char;
  }).join("");
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

async function mtimeOf(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null; // a file that is not there has no mtime: the folder has no pieces, or is not a map
  }
}

async function namesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).map((name) => join(folder, name));
  } catch {
    return []; // no maps folder yet
  }
}

async function realPathOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch {
    return undefined; // the folder was deleted
  }
}

async function readPieces(folder: string): Promise<Record<string, unknown>> {
  try {
    const pieces: unknown = JSON.parse(await readFile(join(folder, "pieces.json"), "utf8"));
    return isRecord(pieces) ? pieces : {};
  } catch {
    return {}; // pieces.json is missing or broken: the map is still listed, only its pieces are not searched
  }
}

function toDocs(entries: [SearchField, string][]): Doc[] {
  return entries.filter(([, text]) => text !== "").map(([field, text]) => ({ field, text, folded: fold(text) }));
}

async function buildDocs(folder: string, cached: Cached): Promise<Doc[]> {
  const entries: [SearchField, string][] = [["title", cached.title]];
  for (const screen of cached.screens) entries.push(["screen", screen.title], ["screen", screen.flow]);
  if (cached.piecesMtimeMs !== null) {
    const pieces = await readPieces(folder);
    for (const node of records(pieces.nodes)) {
      entries.push(["node", String(node.title ?? "")], ["node", String(node.summary ?? "")]);
      for (const tag of strings(node.tags)) entries.push(["node", tag]);
    }
    for (const decision of records(pieces.decisions)) entries.push(["decision", String(decision.title ?? "")], ["decision", String(decision.why ?? "")]);
    for (const risk of records(pieces.risks)) entries.push(["risk", String(risk.title ?? "")], ["risk", String(risk.why ?? "")]);
  }
  return toDocs(entries);
}

/** A short text around the first of `words` in `doc`. */
function snippetAround(doc: Doc, words: string[]): string {
  const hits = words.map((word) => ({ word, at: doc.folded.indexOf(word) })).filter((hit) => hit.at >= 0);
  const first = hits.reduce((best, hit) => (hit.at < best.at ? hit : best));
  const start = Math.max(0, first.at - SNIPPET_BEFORE);
  const end = Math.min(doc.text.length, first.at + first.word.length + SNIPPET_AFTER);
  const body = doc.text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < doc.text.length ? "…" : ""}`;
}

/**
 * Every map the app knows, found in three places: the live registry (Claude Code session maps), the recents, and a scan of
 * `<dataDir>/maps/*` and `<dataDir>/maps/sessions/*`. It only reads. What it has read stays in memory, per real path, until the
 * mtime of map.json or pieces.json changes.
 */
export function createCatalog({ dataDir, recents }: { dataDir: string; recents: () => Recent[] }): Catalog {
  const cache = new Map<string, Cached>();

  async function mapsNow(): Promise<(CatalogEntry & { folder: string; cached: Cached })[]> {
    const registryFolders = (await readRegistry(dataDir)).map((entry) => entry.folder);
    const candidates = [
      ...registryFolders,
      ...recents().map((recent) => recent.path),
      ...(await namesIn(join(dataDir, "maps"))),
      ...(await namesIn(join(dataDir, "maps", "sessions"))),
    ];
    const real = await Promise.all(candidates.map(realPathOrUndefined));
    const folders = [...new Set(real.filter((folder): folder is string => folder !== undefined))];
    const sessions = new Set(real.slice(0, registryFolders.length));

    const found = await Promise.all(
      folders.map(async (folder) => {
        const mapMtimeMs = await mtimeOf(join(folder, "map.json"));
        if (mapMtimeMs === null) return [];
        const piecesMtimeMs = await mtimeOf(join(folder, "pieces.json"));
        let cached = cache.get(folder);
        if (cached?.mapMtimeMs !== mapMtimeMs || cached.piecesMtimeMs !== piecesMtimeMs) {
          const check = await readMap(folder);
          if (!("map" in check)) return [];
          const screens = check.map.screens.map((screen) => ({
            title: typeof screen.title === "string" ? screen.title : "",
            flow: typeof screen.flow === "string" ? screen.flow : "",
          }));
          cached = { mapMtimeMs, piecesMtimeMs, title: check.map.title, screens };
          cache.set(folder, cached);
        }
        const kind: MapKind = sessions.has(folder) ? "session" : piecesMtimeMs === null ? "screens" : "pieces";
        return [{ folder, path: folder, title: cached.title, kind, updatedAt: Math.floor(Math.max(mapMtimeMs, piecesMtimeMs ?? 0)), cached }];
      }),
    );

    const maps = found.flat().sort((a, b) => b.updatedAt - a.updatedAt);
    const alive = new Set(maps.map((map) => map.folder));
    for (const folder of cache.keys()) if (!alive.has(folder)) cache.delete(folder);
    return maps;
  }

  const toEntry = ({ path, title, kind, updatedAt }: CatalogEntry): CatalogEntry => ({ path, title, kind, updatedAt });

  return {
    async list() {
      return (await mapsNow()).map(toEntry);
    },

    async search(query) {
      const maps = await mapsNow();
      const words = fold(query).split(/\s+/).filter(Boolean);
      if (words.length === 0) return maps.map(({ path, title, kind }) => ({ path, title, kind }));

      const hits: { rank: number; updatedAt: number; hit: SearchHit }[] = [];
      for (const { folder, path, title, kind, updatedAt, cached } of maps) {
        cached.docs ??= buildDocs(folder, cached);
        const docs = await cached.docs;
        if (!words.every((word) => docs.some((doc) => doc.folded.includes(word)))) continue;
        const rank = SEARCH_FIELDS.findIndex((field) => docs.some((doc) => doc.field === field && words.some((word) => doc.folded.includes(word))));
        const field = SEARCH_FIELDS[rank] as SearchField;
        const doc = docs.find((candidate) => candidate.field === field && words.some((word) => candidate.folded.includes(word))) as Doc;
        hits.push({ rank, updatedAt, hit: { path, title, kind, field, snippet: snippetAround(doc, words) } });
      }
      return hits.sort((a, b) => a.rank - b.rank || b.updatedAt - a.updatedAt).map(({ hit }) => hit);
    },
  };
}
