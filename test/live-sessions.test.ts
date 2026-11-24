import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { listLiveSessions } from "../src/live-sessions.ts";
import { createServer } from "../src/server.ts";
import { checkoutMap } from "./map-fixtures.ts";
import { binaryClient, createFixtures } from "./support.ts";

const fixtures = createFixtures();
let server: Awaited<ReturnType<typeof createServer>> | undefined;
const { send } = binaryClient(() => server!.port);

afterEach(async () => {
  await server?.close();
  server = undefined;
  await fixtures.removeTempDirs();
});

async function registry(dataDir: string, entries: Record<string, { folder: string | null; title: string; last_seen: number }>) {
  const live: Record<string, unknown> = {};
  for (const [id, { folder, title, last_seen }] of Object.entries(entries)) {
    const path = folder ?? join(dataDir, "deleted");
    if (folder) {
      await mkdir(path, { recursive: true });
      await writeFile(join(path, "map.json"), JSON.stringify(checkoutMap({ title })));
    }
    live[id] = { folder: path, title, created: last_seen, last_seen };
  }
  await mkdir(join(dataDir, "live"), { recursive: true });
  await writeFile(join(dataDir, "live", "index.json"), JSON.stringify(live));
}

it("lists the live maps of the sessions, the most recently seen first, leaving out a map whose folder was deleted, and shows them on the chooser page", async () => {
  const dataDir = await fixtures.makeTempDir();
  const maps = await fixtures.makeTempDir();
  expect(await listLiveSessions(dataDir), "no registry, no sessions").toEqual([]);
  await registry(dataDir, {
    old: { folder: join(maps, "old"), title: "Older session", last_seen: 1 },
    gone: { folder: null, title: "Deleted session", last_seen: 2 },
    fresh: { folder: join(maps, "fresh"), title: "Fresh <session>", last_seen: 3 },
  });
  expect((await listLiveSessions(dataDir)).map((s) => s.title)).toEqual(["Fresh <session>", "Older session"]);

  server = await createServer({ port: 0, dataDir });
  const html = (await send("GET", "/choose")).body.toString();
  expect(html).toContain('id="maps"');
  expect(html).toContain("Fresh &lt;session&gt;");
  expect(html).not.toContain("Deleted session");
  expect(html.indexOf("Fresh &lt;session&gt;")).toBeLessThan(html.indexOf("Older session"));
});
