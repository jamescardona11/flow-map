import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createServer } from "../src/server.ts";
import { binaryClient, createFixtures } from "./support.ts";

const fixtures = createFixtures();
let server: Awaited<ReturnType<typeof createServer>> | undefined;
const { send, fromPage } = binaryClient(() => server!.port);

afterEach(async () => {
  await server?.close();
  server = undefined;
  await fixtures.removeTempDirs();
});

const json = async (method: string, path: string, body?: unknown) => {
  const reply = method === "GET" ? await send(method, path) : await fromPage(method, path, body);
  return { status: reply.status, body: JSON.parse(reply.body.toString() || "null") };
};

/** A data folder with two sessions, one of them with something waiting, and a stand-in for the skill that records what it was asked. */
async function setup() {
  const dataDir = await fixtures.makeTempDir();
  const maps = await fixtures.makeTempDir();
  for (const name of ["one", "two"]) {
    await mkdir(join(maps, name), { recursive: true });
    await writeFile(join(maps, name, "map.json"), "{}");
  }
  const today = new Date().toLocaleDateString("sv");
  await mkdir(join(dataDir, "live", "queue"), { recursive: true });
  await writeFile(
    join(dataDir, "live", "index.json"),
    JSON.stringify({
      s1: { folder: join(maps, "one"), title: "First", created: 1, last_seen: 5, spent: 1.5, runs: 3, done_seq: 2 },
      s2: { folder: join(maps, "two"), title: "Second", created: 1, last_seen: 9, spent: 0, runs: 0, done_seq: 0 },
    }),
  );
  await writeFile(join(dataDir, "live", "queue", "s2.json"), JSON.stringify({ seq: 4 }));
  await writeFile(join(dataDir, "live", "spend.json"), JSON.stringify({ day: today, usd: 2.5 }));
  const asked = join(dataDir, "asked.txt");
  const skillScript = join(dataDir, "fake-flowmap.py");
  await writeFile(skillScript, `import sys\nopen(${JSON.stringify(asked)}, "a").write(" ".join(sys.argv[1:]) + "\\n")\n`);
  await chmod(skillScript, 0o755);
  server = await createServer({ port: 0, dataDir, skillScript });
  return { dataDir, asked };
}

it("tells what the drainer is doing: the sessions with their cost and what waits, today's spend, and the default budget", async () => {
  await setup();
  const { status, body } = await json("GET", "/__flowmap-app/live");
  expect(status).toBe(200);
  expect(body).toMatchObject({ paused: false, budgetUsd: 0, spentToday: 2.5 });
  expect(body.sessions.map((s: { id: string; follow: boolean; pending: boolean; spent: number }) => [s.id, s.follow, s.pending, s.spent])).toEqual([
    ["s2", true, true, 0],
    ["s1", true, false, 1.5],
  ]);
});

it("saves the choices of the person where the drainer reads them, and refuses a change that is wrong, unknown or does not come from the page", async () => {
  const { dataDir } = await setup();
  expect((await json("POST", "/__flowmap-app/live/control", { paused: true })).body.paused).toBe(true);
  expect((await json("POST", "/__flowmap-app/live/control", { budgetUsd: 3.5 })).body.budgetUsd).toBe(3.5);
  const stopped = await json("POST", "/__flowmap-app/live/control", { follow: { id: "s1", value: false } });
  expect(stopped.body.sessions.find((s: { id: string }) => s.id === "s1").follow).toBe(false);
  expect(JSON.parse(await readFile(join(dataDir, "live", "control.json"), "utf8"))).toEqual({ paused: true, budget_usd: 3.5, follow: { s1: false } });

  expect((await json("POST", "/__flowmap-app/live/control", { budgetUsd: -1 })).status).toBe(400);
  expect((await json("POST", "/__flowmap-app/live/control", { paused: "yes" })).status).toBe(400);
  expect((await json("POST", "/__flowmap-app/live/control", { follow: { id: "nobody", value: true } })).status).toBe(404);
  const foreign = await send("POST", "/__flowmap-app/live/control", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: false }) });
  expect(foreign.status).toBe(403);
  expect(JSON.parse(await readFile(join(dataDir, "live", "control.json"), "utf8")).paused).toBe(true);
});

it("asks the skill to update one session now, but not one that is not followed or unknown", async () => {
  const { asked, dataDir } = await setup();
  expect((await json("POST", "/__flowmap-app/live/update", { id: "s1" })).status).toBe(200);
  expect(await readFile(asked, "utf8")).toBe(`live ${join(dataDir, "maps", "sessions")} --update s1\n`);
  expect((await json("POST", "/__flowmap-app/live/update", { id: "nobody" })).status).toBe(404);
  await json("POST", "/__flowmap-app/live/control", { follow: { id: "s2", value: false } });
  expect((await json("POST", "/__flowmap-app/live/update", { id: "s2" })).status).toBe(409);
});

it("tells which parts were given up and whether the machine is holding the updates, without the text of the conversation", async () => {
  const { dataDir } = await setup();
  await mkdir(join(dataDir, "live", "dead"), { recursive: true });
  await writeFile(
    join(dataDir, "live", "dead", "s1aaaaaa-7.json"),
    JSON.stringify({ session: "s1", folder: "/x", seq: 7, at: "2026-12-07T10:00:00", why: "claude was refused: Bash", attempts: 1, delta: "PERSON: a secret", from_offset: 0, to_offset: 9 }),
  );
  await writeFile(join(dataDir, "live", "dead", "notes.txt"), "not a dead letter");
  await writeFile(join(dataDir, "live", "status.json"), JSON.stringify({ busy: "load 40 on 10 cores", since: "2026-12-07T10:01:00" }));

  const { body } = await json("GET", "/__flowmap-app/live");

  expect(body.busy).toBe("load 40 on 10 cores");
  expect(body.deadLetters).toEqual([{ name: "s1aaaaaa-7.json", session: "s1", title: "First", at: "2026-12-07T10:00:00", why: "claude was refused: Bash", attempts: 1 }]);
  expect(JSON.stringify(body), "the conversation never reaches the page").not.toContain("a secret");
});

it("asks the skill to put a dead letter back, and refuses a name that is not one", async () => {
  const { asked, dataDir } = await setup();
  await mkdir(join(dataDir, "live", "dead"), { recursive: true });
  await writeFile(join(dataDir, "live", "dead", "s1aaaaaa-7.json"), JSON.stringify({ session: "s1", folder: "/x", seq: 7, at: "t", why: "w", attempts: 1 }));

  expect((await json("POST", "/__flowmap-app/live/retry-dead", { name: "s1aaaaaa-7.json" })).status).toBe(200);
  expect(await readFile(asked, "utf8")).toBe(`live ${join(dataDir, "maps", "sessions")} --retry-dead s1aaaaaa-7.json\n`);
  expect((await json("POST", "/__flowmap-app/live/retry-dead", { name: "../index.json" })).status).toBe(404);
  expect((await json("POST", "/__flowmap-app/live/retry-dead", { name: "nobody.json" })).status).toBe(404);
  expect(await readFile(asked, "utf8")).toBe(`live ${join(dataDir, "maps", "sessions")} --retry-dead s1aaaaaa-7.json\n`);
});
