import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createQueue, isMissing, writeFileAtomic } from "./fs-util.ts";

/**
 * The requests the dock sent from this map, newest first, in `requests.json` of the map folder. It is the app's own file:
 * the skill does not read it and the map watcher does not watch it. Only the last MAX_KEPT requests are kept.
 */
export type SentRequest = {
  at: string;
  kind: "change" | "new-screen" | "capture" | "recapture";
  text: string;
  screen?: string;
  via: "session" | "worker";
  status: "delivered" | "failed";
  error?: string;
};

const REQUESTS_FILE = "requests.json";
const REQUESTS_VERSION = 1;
export const MAX_KEPT = 50;

// Two requests at once must not share a temp file: one queue for all writes.
const inOrder = createQueue();

/** The saved requests, newest first. A missing file or one that is not a list of requests is an empty list: the next request replaces it. */
export async function readRequests(folder: string): Promise<SentRequest[]> {
  let text: string;
  try {
    text = await readFile(join(folder, REQUESTS_FILE), "utf8");
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  try {
    const { requests } = JSON.parse(text) as { requests?: unknown };
    return Array.isArray(requests) ? (requests as SentRequest[]) : [];
  } catch {
    return [];
  }
}

/**
 * Puts `request` first in the list, dropping what goes over MAX_KEPT. Keeping the list is secondary to sending the request,
 * so a write that fails leaves one line on stderr and never throws.
 */
export function recordRequest(folder: string, request: SentRequest): Promise<void> {
  return inOrder(async () => {
    try {
      const requests = [request, ...(await readRequests(folder))].slice(0, MAX_KEPT);
      await writeFileAtomic(join(folder, REQUESTS_FILE), `${JSON.stringify({ version: REQUESTS_VERSION, requests }, null, 2)}\n`);
    } catch (error) {
      process.stderr.write(`flow-map: could not keep the request in ${REQUESTS_FILE}: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  });
}
