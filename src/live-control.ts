import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createQueue, isMissing, lstatOrUndefined, writeFileAtomic } from "./fs-util.ts";
import { readRegistry } from "./live-registry.ts";

const run = promisify(execFile);
const MAX_SESSIONS = 40;
const MAX_DEAD_LETTERS = 20;
const DEAD_LETTER_NAME = /^[\w-]+\.json$/;
const MAX_BUDGET_USD = 1000;
const inOrder = createQueue();

type Control = { paused?: boolean; budget_usd?: number; follow?: Record<string, boolean> };

export type LiveSession = { id: string; title: string; folder: string; follow: boolean; spent: number; runs: number; lastSeen: number; pending: boolean };
/** A part of a transcript that the drainer gave up (`live/dead/`). The text of the conversation stays on disk: the page never gets it. */
export type DeadLetter = { name: string; session: string; title: string; at: string; why: string; attempts: number };
export type LiveState = { paused: boolean; budgetUsd: number; spentToday: number; busy: string | null; deadLetters: DeadLetter[]; sessions: LiveSession[] };
export type ControlPatch = { paused?: boolean; budgetUsd?: number; follow?: { id: string; value: boolean } };

export const DEFAULT_BUDGET_USD = 0; // 0 is no limit: a subscription has no dollar limit

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if (isMissing(error) || error instanceof SyntaxError) return fallback;
    throw error;
  }
}

const liveFile = (dataDir: string, name: string) => join(dataDir, "live", name);

async function readDeadLetters(dataDir: string, titles: Map<string, string>): Promise<DeadLetter[]> {
  const folder = join(liveFile(dataDir, "dead"));
  let names: string[];
  try {
    names = (await readdir(folder)).filter((name) => DEAD_LETTER_NAME.test(name));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const letters = await Promise.all(names.map(async (name) => ({ name, data: await readJson<Record<string, unknown>>(join(folder, name), {}) })));
  return letters
    .flatMap(({ name, data }): DeadLetter[] =>
      typeof data.session === "string"
        ? [{ name, session: data.session, title: titles.get(data.session) ?? data.session.slice(0, 8), at: String(data.at ?? ""), why: String(data.why ?? ""), attempts: Number(data.attempts ?? 0) }]
        : [],
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MAX_DEAD_LETTERS);
}

/** True when `name` is a dead letter that is there to be put back. */
export async function isDeadLetter(dataDir: string, name: unknown): Promise<boolean> {
  if (typeof name !== "string" || !DEAD_LETTER_NAME.test(name)) return false;
  return (await readJson<unknown>(join(liveFile(dataDir, "dead"), name), null)) !== null;
}

/**
 * What the live-maps drainer is doing, for the bar of the app: the choices of the person (`control.json`), what was spent today
 * (`spend.json`) and each session that has a map (`index.json`). All three are written by `flowmap.py live`, except `control.json`.
 */
export async function readLiveState(dataDir: string): Promise<LiveState> {
  const everyone = await readRegistry(dataDir);
  const entries = everyone.slice(0, MAX_SESSIONS);
  const status = await readJson<{ busy?: string | null }>(liveFile(dataDir, "status.json"), {});
  const control = await readJson<Control>(liveFile(dataDir, "control.json"), {});
  const spend = await readJson<{ day?: string; usd?: number }>(liveFile(dataDir, "spend.json"), {});
  const today = new Date().toLocaleDateString("sv"); // yyyy-mm-dd in local time, as the drainer writes it
  const present = await Promise.all(entries.map((entry) => lstatOrUndefined(join(entry.folder, "map.json"))));
  const queued = await Promise.all(entries.map(({ id }) => readJson<{ seq?: number }>(join(liveFile(dataDir, "queue"), `${id}.json`), {})));
  const sessions = entries.flatMap((entry, index): LiveSession[] =>
    present[index]
      ? [{
          id: entry.id,
          title: entry.title,
          folder: entry.folder,
          follow: control.follow?.[entry.id] !== false,
          spent: entry.spent,
          runs: entry.runs,
          lastSeen: entry.lastSeen,
          pending: (queued[index]?.seq ?? 0) > entry.doneSeq,
        }]
      : [],
  );
  return {
    paused: control.paused === true,
    budgetUsd: typeof control.budget_usd === "number" ? control.budget_usd : DEFAULT_BUDGET_USD,
    spentToday: spend.day === today ? (spend.usd ?? 0) : 0,
    busy: typeof status.busy === "string" ? status.busy : null,
    deadLetters: await readDeadLetters(dataDir, new Map(everyone.map((entry) => [entry.id, entry.title]))),
    sessions,
  };
}

/** The first thing wrong with a change the page asked for, or null. */
export function controlProblem(patch: unknown): string | null {
  if (typeof patch !== "object" || patch === null) return "The change is not an object.";
  const { paused, budgetUsd, follow } = patch as ControlPatch;
  if (paused !== undefined && typeof paused !== "boolean") return "paused must be true or false.";
  if (budgetUsd !== undefined && !(typeof budgetUsd === "number" && Number.isFinite(budgetUsd) && budgetUsd >= 0 && budgetUsd <= MAX_BUDGET_USD)) {
    return `budgetUsd must be a number from 0 to ${MAX_BUDGET_USD}.`;
  }
  if (follow !== undefined && !(typeof follow?.id === "string" && typeof follow.value === "boolean")) return "follow needs an id and true or false.";
  return null;
}

/** Writes the change into `control.json`, which the drainer reads before each round. One change at a time. */
export function applyControl(dataDir: string, patch: ControlPatch): Promise<void> {
  return inOrder(async () => {
    const path = liveFile(dataDir, "control.json");
    const control = await readJson<Control>(path, {});
    if (patch.paused !== undefined) control.paused = patch.paused;
    if (patch.budgetUsd !== undefined) control.budget_usd = patch.budgetUsd;
    if (patch.follow) control.follow = { ...control.follow, [patch.follow.id]: patch.follow.value };
    await writeFileAtomic(path, JSON.stringify(control, null, 1));
  });
}

/** Asks the skill to update the map of one session now. Rejects with the message of the skill when it refuses. */
export async function requestUpdate(dataDir: string, skillScript: string, id: string): Promise<void> {
  try {
    await run("python3", [skillScript, "live", join(dataDir, "maps", "sessions"), "--update", id], { timeout: 20_000 });
  } catch (error) {
    const message = (error as { stderr?: string }).stderr?.trim();
    throw new Error(message || "The update could not be requested.");
  }
}

/** Asks the skill to put a dead letter back: that part of the transcript is read again. Rejects with the message of the skill when it refuses. */
export async function retryDeadLetter(dataDir: string, skillScript: string, name: string): Promise<void> {
  try {
    await run("python3", [skillScript, "live", join(dataDir, "maps", "sessions"), "--retry-dead", name], { timeout: 20_000 });
  } catch (error) {
    const message = (error as { stderr?: string }).stderr?.trim();
    throw new Error(message || "The dead letter could not be put back.");
  }
}
