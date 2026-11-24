import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type RegistryEntry = {
  id: string;
  folder: string;
  title: string;
  name: string;
  generated: string;
  created: number;
  /** `last_seen`, or `created` when the session was never seen again. */
  lastSeen: number;
  spent: number;
  runs: number;
  doneSeq: number;
  /** The runs of the session on `day`. The reader does not decide which day is today. */
  runsToday: { day: string; n: number };
  review: string[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) => (typeof value === "number" ? value : 0);

function toEntry(id: string, raw: unknown): RegistryEntry | undefined {
  if (!isRecord(raw) || typeof raw.folder !== "string" || raw.folder === "") return undefined;
  const runsToday = isRecord(raw.runs_today) ? raw.runs_today : {};
  const created = count(raw.created);
  return {
    id,
    folder: raw.folder,
    title: text(raw.title),
    name: text(raw.name),
    generated: text(raw.generated),
    created,
    lastSeen: typeof raw.last_seen === "number" ? raw.last_seen : created,
    spent: count(raw.spent),
    runs: count(raw.runs),
    doneSeq: count(raw.done_seq),
    runsToday: { day: text(runsToday.day), n: count(runsToday.n) },
    review: Array.isArray(raw.review) ? raw.review.filter((line): line is string => typeof line === "string") : [],
  };
}

/**
 * The sessions of the registry (`live/index.json` in the data folder, written by `flowmap.py live`), most recently seen first.
 * The app only reads it. A file that is missing, cannot be read or is not a JSON object gives no sessions, and an entry without
 * a folder is left out. There is no cap: each caller keeps its own.
 */
export async function readRegistry(dataDir: string): Promise<RegistryEntry[]> {
  let registry: unknown;
  try {
    registry = JSON.parse(await readFile(join(dataDir, "live", "index.json"), "utf8"));
  } catch {
    return []; // the drainer may be writing it, or the person may have no live maps: the list is empty until the next read
  }
  if (!isRecord(registry)) return [];
  return Object.entries(registry)
    .flatMap(([id, raw]) => toEntry(id, raw) ?? [])
    .sort((a, b) => b.lastSeen - a.lastSeen);
}
