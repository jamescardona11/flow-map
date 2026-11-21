import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.ts";
import { homeOnlyMap } from "./map-fixtures.ts";
import { createFixtures, linkFilePath, linkTo, textClient, TOKEN, until, waitFor, type FakeSession } from "./support.ts";

type Server = Awaited<ReturnType<typeof createServer>>;

let server: Server | undefined;
let sleepers: ChildProcess[] = [];
const fixtures = createFixtures();
const { startFakeSession, buildMapFolder } = fixtures;
const { send, fromPage } = textClient(() => server!.port);

afterEach(async () => {
  await server?.close();
  server = undefined;
  sleepers.forEach((child) => child.kill());
  sleepers = [];
  await fixtures.closeFakes();
  await fixtures.removeTempDirs();
});

/** The pid of a process that is running until the test ends. */
function livePid(): number {
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  sleepers.push(child);
  return child.pid!;
}

/** The pid of a process that has already exited. */
async function deadPid(): Promise<number> {
  const child = spawn("true");
  await once(child, "exit");
  return child.pid!;
}

type Registry = { messagingSocketPath?: string };
type OpenSession = { sessionId: string; cwd: string; status?: "busy" | "idle"; updatedAt: string; pid: number; registry?: Registry };

/**
 * What the app finds on this machine, faked: a `claude` command whose `agents --json` prints `addSession`'s sessions, and the
 * folder with the registry file `<pid>.json` of each session that has one.
 */
async function createClaudeHost() {
  const dir = await fixtures.makeTempDir("flow-map-claude-", { real: true });
  const sessionsDir = join(dir, "sessions");
  await mkdir(sessionsDir);
  const claudeBin = join(dir, "claude");
  await writeFile(claudeBin, '#!/bin/sh\ncat "$(dirname "$0")/agents.json"\n', { mode: 0o755 });
  const listed: unknown[] = [];

  async function addSession({ sessionId, cwd, status = "idle", updatedAt, pid, registry }: OpenSession) {
    listed.push({ pid, cwd, kind: "interactive", status, sessionId, name: sessionId, updatedAt });
    await writeFile(join(dir, "agents.json"), JSON.stringify(listed));
    if (registry) await writeFile(join(sessionsDir, `${pid}.json`), JSON.stringify({ pid, ...registry }));
  }

  /** A live session with a running pid, the socket of a fake session and its registry file. */
  async function addLiveSession(sessionId: string, fake: FakeSession, extra: Partial<OpenSession> = {}) {
    await addSession({
      sessionId,
      cwd: dir,
      updatedAt: "2026-11-20T12:00:00.000Z",
      pid: livePid(),
      registry: { messagingSocketPath: fake.socket },
      ...extra,
    });
  }

  return { claudeBin, sessionsDir, addSession, addLiveSession };
}

async function openMap(folder: string) {
  const opened = await send("POST", "/__flowmap-app/open", {
    headers: { "X-Flowmap": "1", "Content-Type": "application/json" },
    body: JSON.stringify({ path: folder }),
  });
  expect(opened.status).toBe(200);
}

/** The messages a fake session received that are more than a connection check. */
const receivedMessages = (session: FakeSession) => session.messages.filter((message) => message !== "");

describe("linking a map to a session chosen in the app", () => {
  it("lists only the live sessions with name, folder and busy or idle, those whose folder contains the map folder first (longest folder first), then idle before busy, then the most recently updated, and flags the ones without a registry entry", async () => {
    const dataDir = await fixtures.makeTempDir("flow-map-data-");
    const repo = await fixtures.makeTempDir("flow-map-repo-", { real: true });
    const maps = join(repo, "maps");
    const other = await fixtures.makeTempDir("flow-map-other-", { real: true });
    await mkdir(maps);
    const folder = join(maps, "checkout");
    await rename(await buildMapFolder(homeOnlyMap(), { real: true }), folder);
    const host = await createClaudeHost();
    server = await createServer({ port: 0, dataDir, claudeBin: host.claudeBin, sessionsDir: host.sessionsDir });

    const fakes = new Map<string, FakeSession>();
    for (const [sessionId, cwd, status, updatedAt] of [
      ["other-idle", other, "idle", "2026-11-20T12:10:00.000Z"],
      ["repo-idle", repo, "idle", "2026-11-20T12:03:00.000Z"],
      ["maps-busy", maps, "busy", "2026-11-20T12:09:00.000Z"],
      ["maps-idle-old", maps, "idle", "2026-11-20T12:01:00.000Z"],
      ["maps-idle-new", maps, "idle", "2026-11-20T12:05:00.000Z"],
    ] as const) {
      const fake = await startFakeSession();
      fakes.set(sessionId, fake);
      await host.addLiveSession(sessionId, fake, { cwd, status, updatedAt });
    }
    await host.addSession({ sessionId: "repo-no-registry", cwd: repo, updatedAt: "2026-11-20T12:02:00.000Z", pid: livePid() });
    const closedFake = await startFakeSession();
    await host.addLiveSession("dead-pid", closedFake, { pid: await deadPid() });
    const staleSocket = join(await fixtures.makeTempDir("flow-map-stale-"), "stale.sock");
    await writeFile(staleSocket, "");
    await host.addSession({
      sessionId: "refusing-socket",
      cwd: maps,
      updatedAt: "2026-11-20T12:08:00.000Z",
      pid: livePid(),
      registry: { messagingSocketPath: staleSocket },
    });
    await openMap(folder);

    const reply = await send("GET", "/__flowmap-app/linkable-sessions");

    expect(reply.status).toBe(200);
    const { sessions } = JSON.parse(reply.body) as { sessions: Record<string, unknown>[] };
    expect(sessions.map(({ sessionId, name, cwd, status, linkable }) => ({ sessionId, name, cwd, status, linkable }))).toEqual([
      { sessionId: "maps-idle-new", name: "maps-idle-new", cwd: maps, status: "idle", linkable: true },
      { sessionId: "maps-idle-old", name: "maps-idle-old", cwd: maps, status: "idle", linkable: true },
      { sessionId: "maps-busy", name: "maps-busy", cwd: maps, status: "busy", linkable: true },
      { sessionId: "repo-idle", name: "repo-idle", cwd: repo, status: "idle", linkable: true },
      { sessionId: "repo-no-registry", name: "repo-no-registry", cwd: repo, status: "idle", linkable: false },
      { sessionId: "other-idle", name: "other-idle", cwd: other, status: "idle", linkable: true },
    ]);
    for (const fake of [...fakes.values(), closedFake]) expect(reply.body).not.toContain(fake.dir);
    expect(reply.body).not.toContain(staleSocket);
  });

  it("links the map to the chosen session so the next request reaches it and no other, without the auth line, and stores only its socket and session id with no token", async () => {
    const dataDir = await fixtures.makeTempDir("flow-map-data-");
    const host = await createClaudeHost();
    server = await createServer({ port: 0, dataDir, claudeBin: host.claudeBin, sessionsDir: host.sessionsDir });
    const [previous, chosen, third] = [await startFakeSession(), await startFakeSession(), await startFakeSession()];
    await host.addLiveSession("previous", previous);
    await host.addLiveSession("chosen", chosen);
    await host.addLiveSession("third", third);
    const folder = await buildMapFolder(homeOnlyMap(), { real: true });
    await linkTo(dataDir, folder, previous.socket);
    await openMap(folder);

    const linked = await fromPage("POST", "/__flowmap-app/link-session", { sessionId: "chosen" });
    const status = await send("GET", "/__flowmap-app/session");
    const request = await fromPage("POST", "/__flowmap-app/request", { text: "Make the header blue" });

    expect(linked.status).toBe(200);
    expect(JSON.parse(status.body)).toEqual({ linked: true, socket: "s.sock", alive: true, sessionId: "chosen" });
    expect(request.status).toBe(200);
    await waitFor(() => receivedMessages(chosen).length === 1, "the chosen session to receive the request");
    const lines = receivedMessages(chosen)[0]!.trimEnd().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({ type: "user", message: { role: "user", content: expect.stringContaining("Make the header blue") } });
    expect(await until(() => receivedMessages(previous).length + receivedMessages(third).length > 0, 300)).toBe(false);

    const file = await linkFilePath(dataDir, folder);
    const stored = await readFile(file, "utf8");
    expect(JSON.parse(stored)).toMatchObject({ socket: chosen.socket, sessionId: "chosen" });
    expect(JSON.parse(stored)).not.toHaveProperty("token");
    expect(stored).not.toContain(TOKEN);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it.each([
    { case: "has no registry file", registry: undefined },
    { case: "has a registry file without a socket path", registry: {} },
  ] satisfies { case: string; registry: Registry | undefined }[])(
    "answers 409 that the session is not reachable and points to `flow-map link` when the chosen session $case, and the map keeps the link it had",
    async ({ registry }) => {
      const dataDir = await fixtures.makeTempDir("flow-map-data-");
      const host = await createClaudeHost();
      server = await createServer({ port: 0, dataDir, claudeBin: host.claudeBin, sessionsDir: host.sessionsDir });
      const previous = await startFakeSession();
      await host.addLiveSession("previous", previous);
      await host.addSession({ sessionId: "unreachable", cwd: dirname(host.sessionsDir), updatedAt: "2026-11-20T12:00:00.000Z", pid: livePid(), registry });
      const folder = await buildMapFolder(homeOnlyMap(), { real: true });
      await linkTo(dataDir, folder, previous.socket);
      await openMap(folder);
      const linkBefore = await readFile(await linkFilePath(dataDir, folder), "utf8");

      const reply = await fromPage("POST", "/__flowmap-app/link-session", { sessionId: "unreachable" });
      const status = await send("GET", "/__flowmap-app/session");

      expect(reply.status).toBe(409);
      const { error } = JSON.parse(reply.body) as { error: string };
      expect(error).toMatch(/not reachable/i);
      expect(error).toContain("flow-map link");
      expect(JSON.parse(status.body)).toEqual({ linked: true, socket: "s.sock", alive: true });
      expect(await readFile(await linkFilePath(dataDir, folder), "utf8")).toBe(linkBefore);
    },
  );
});
