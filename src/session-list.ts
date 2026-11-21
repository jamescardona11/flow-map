import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { isSessionAlive } from "./session-send.ts";

const run = promisify(execFile);
const LIST_TIMEOUT_MS = 5000;

export type OpenSession = {
  sessionId: string;
  name: string;
  cwd: string;
  status: "busy" | "idle";
  /** Milliseconds since the epoch, or null when the value could not be read. */
  updatedAt: number | null;
  /** False when the app has no socket for the session: it can only be linked from inside it. */
  linkable: boolean;
  /** Where the session listens. Server side only: it never goes to the page. */
  socket?: string;
};

/** `claude agents --json` could not be run or did not answer a list. */
export class SessionListError extends Error {}

type Listed = { pid: number; cwd: string; kind: string; status: unknown; sessionId: string; name: string; updatedAt: unknown };

function isListed(value: unknown): value is Listed {
  if (typeof value !== "object" || value === null) return false;
  const { pid, cwd, kind, sessionId, name } = value as Record<string, unknown>;
  return typeof pid === "number" && typeof cwd === "string" && kind === "interactive" && typeof sessionId === "string" && typeof name === "string";
}

function parseUpdatedAt(value: unknown): number | null {
  if (typeof value === "number") return value;
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? null : parsed;
}

function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The socket a session announces in its registry file `<sessionsDir>/<pid>.json`, or undefined when there is none. */
async function readSocket(sessionsDir: string, pid: number): Promise<string | undefined> {
  try {
    const registry = JSON.parse(await readFile(join(sessionsDir, `${pid}.json`), "utf8")) as { messagingSocketPath?: unknown };
    return typeof registry.messagingSocketPath === "string" && registry.messagingSocketPath !== "" ? registry.messagingSocketPath : undefined;
  } catch {
    return undefined;
  }
}

async function runAgents(claudeBin: string): Promise<unknown[]> {
  try {
    const { stdout } = await run(claudeBin, ["agents", "--json"], { timeout: LIST_TIMEOUT_MS });
    const parsed: unknown = JSON.parse(stdout);
    if (!Array.isArray(parsed)) throw new Error("the answer is not a list");
    return parsed;
  } catch (error) {
    throw new SessionListError(`Could not list the open Claude Code sessions (${(error as Error).message}).`);
  }
}

function isInside(folder: string, cwd: string): boolean {
  const path = relative(cwd, folder);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

/**
 * The live interactive Claude Code sessions, in the order the person should see them: those whose folder contains the map
 * folder first (longest folder first), then idle before busy, then the most recently updated. A session is live when its pid
 * runs and, if it has a socket, the socket accepts a connection. `only` keeps one session id, so linking it probes one socket
 * instead of all of them.
 */
export async function listOpenSessions(options: { claudeBin: string; sessionsDir: string; mapFolder: string; only?: string }): Promise<OpenSession[]> {
  const listed = (await runAgents(options.claudeBin))
    .filter(isListed)
    .filter(({ sessionId }) => options.only === undefined || sessionId === options.only)
    .filter(({ pid }) => isProcessRunning(pid));
  const mapFolder = await realpath(options.mapFolder);
  const sessions = await Promise.all(
    listed.map(async (entry): Promise<OpenSession | null> => {
      const socket = await readSocket(options.sessionsDir, entry.pid);
      if (socket && !(await isSessionAlive(socket))) return null;
      const { sessionId, name, cwd } = entry;
      const status = entry.status === "busy" ? "busy" : "idle";
      return { sessionId, name, cwd, status, updatedAt: parseUpdatedAt(entry.updatedAt), linkable: socket !== undefined, socket };
    }),
  );
  return sessions
    .filter((session) => session !== null)
    .sort((a, b) => {
      const aInside = isInside(mapFolder, a.cwd);
      const bInside = isInside(mapFolder, b.cwd);
      if (aInside !== bInside) return aInside ? -1 : 1;
      if (aInside && a.cwd.length !== b.cwd.length) return b.cwd.length - a.cwd.length;
      if (a.status !== b.status) return a.status === "idle" ? -1 : 1;
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
}
