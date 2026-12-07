import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.ts";
import { checkoutMap } from "./map-fixtures.ts";
import { binaryClient, createFixtures, exists } from "./support.ts";

const fixtures = createFixtures();
let server: Awaited<ReturnType<typeof createServer>>;
const { send, fromPage, getPage } = binaryClient(() => server.port);

afterEach(async () => {
  await server.close();
  await fixtures.removeTempDirs();
});

async function writeMap(folder: string, title: string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "map.json"), JSON.stringify(checkoutMap({ title })));
}

async function start() {
  const dataDir = await fixtures.makeTempDir("flow-map-data-", { real: true });
  await writeMap(join(dataDir, "maps", "shop"), "Shop flow");
  await writeMap(join(dataDir, "maps", "arch"), "Architecture");
  server = await createServer({ port: 0, dataDir });
  return dataDir;
}

const listed = async () => (JSON.parse((await send("GET", "/__flowmap-app/maps")).body.toString()) as { maps: { path: string; title: string }[] }).maps;
const deleteMap = (path: unknown) => fromPage("POST", "/__flowmap-app/delete-map", { path });

describe("deleting a map from the list", () => {
  it("moves the folder to the trash of the app, keeps where it came from, and the map leaves the list, the recents and the page", async () => {
    const dataDir = await start();
    const shop = join(dataDir, "maps", "shop");
    await fromPage("POST", "/__flowmap-app/open", { path: shop });  // opened once, so it is also in the recents

    const answer = await deleteMap(shop);

    expect(answer.status).toBe(200);
    expect(await exists(shop), "the folder is not where it was").toBe(false);
    const [kept] = (await readdir(join(dataDir, "trash"))).filter((name) => !name.endsWith(".json"));
    expect(kept, "the folder is in the trash, not deleted").toMatch(/shop$/);
    expect(await exists(join(dataDir, "trash", kept!, "map.json"))).toBe(true);
    const record = JSON.parse(await readFile(join(dataDir, "trash", `${kept}.json`), "utf8")) as { from: string; title: string };
    expect(record).toMatchObject({ from: shop, title: "Shop flow" });
    expect((await listed()).map((map) => map.title)).toEqual(["Architecture"]);
    expect((await send("GET", "/choose")).body.toString()).not.toContain("Shop flow");
  });

  it("closes the map that is open when it is the one deleted, so the app goes back to its working map", async () => {
    const dataDir = await start();
    const shop = join(dataDir, "maps", "shop");
    await fromPage("POST", "/__flowmap-app/open", { path: shop });

    expect((await deleteMap(shop)).status).toBe(200);

    const page = (await getPage()).body.toString();
    expect(page).toContain('"title":"Untitled"');
  });

  it("refuses a request that does not come from the page, a path that is not in the list and the working map, and touches nothing", async () => {
    const dataDir = await start();
    const outside = await fixtures.makeTempDir("flow-map-outside-", { real: true });
    await writeMap(join(outside, "stranger"), "Stranger");
    await send("GET", "/choose");  // creates the working map
    const working = join(dataDir, "scratch", "untitled");
    const shop = join(dataDir, "maps", "shop");

    const foreign = await send("POST", "/__flowmap-app/delete-map", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: shop }) });
    const unknown = await deleteMap(join(outside, "stranger"));
    const scratch = await deleteMap(working);
    const relative = await deleteMap("maps/shop");

    expect([foreign.status, unknown.status, scratch.status, relative.status]).toEqual([403, 404, 409, 400]);
    expect(await exists(shop)).toBe(true);
    expect(await exists(join(outside, "stranger", "map.json")), "a map that is not listed is never touched").toBe(true);
    expect(await exists(working)).toBe(true);
    expect(await exists(join(dataDir, "trash"))).toBe(false);
  });

  it("shows a delete button on each map of the list and none on the working map", async () => {
    await start();
    const page = (await send("GET", "/choose")).body.toString();

    expect(page.match(/data-delete="/g)).toHaveLength(2);
    const working = page.match(/id="working"(?:(?!<\/ul>).)*<\/ul>/s)?.[0];
    expect(working, "the working map is listed").toBeDefined();
    expect(working).not.toContain("data-delete");
  });
});
