import { mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCatalog } from "../src/catalog.ts";
import { checkoutMap, screenOf } from "./map-fixtures.ts";
import { createFixtures } from "./support.ts";

const fixtures = createFixtures();

afterEach(() => fixtures.removeTempDirs());

type Pieces = { nodes?: object[]; decisions?: object[]; risks?: object[] };
type MapSpec = { title: string; screens?: { id: string }[]; pieces?: Pieces; mapSeconds?: number; piecesSeconds?: number };

/** Writes map.json (and pieces.json when `pieces` is given) in `folder`, and sets their mtimes to the given epoch seconds. */
async function writeMap(folder: string, { title, screens, pieces, mapSeconds = 1000, piecesSeconds = mapSeconds }: MapSpec) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "map.json"), JSON.stringify(checkoutMap({ title, ...(screens ? { screens } : {}) })));
  await utimes(join(folder, "map.json"), mapSeconds, mapSeconds);
  if (pieces) {
    await writeFile(join(folder, "pieces.json"), JSON.stringify({ title, ...pieces }));
    await utimes(join(folder, "pieces.json"), piecesSeconds, piecesSeconds);
  }
}

const aNode = (title: string, extra: Record<string, unknown> = {}) => ({ id: title.toLowerCase(), title, summary: "", tags: [], ...extra });

describe("catalog", () => {
  it("lists every map once, newest first, from the registry, the recents and the folder scan, leaving out deleted folders and folders without a readable map.json", async () => {
    const dataDir = await fixtures.makeTempDir("flow-map-test-", { real: true });
    const outside = await fixtures.makeTempDir("flow-map-test-", { real: true });
    const maps = join(dataDir, "maps");
    const session = join(maps, "sessions", "2026-11-22-app-0a0a0a0a");

    await writeMap(join(maps, "shop"), { title: "Shop flow", mapSeconds: 1000 });
    await writeMap(join(maps, "arch"), { title: "Architecture", pieces: { nodes: [aNode("Gateway")] }, mapSeconds: 2000, piecesSeconds: 5000 });
    await writeMap(session, { title: "Session map", pieces: { nodes: [] }, mapSeconds: 4000, piecesSeconds: 3000 });
    await writeMap(join(outside, "elsewhere"), { title: "Outside the data dir", mapSeconds: 3500 });
    await writeMap(join(outside, "only-recent"), { title: "Only in the recents", mapSeconds: 100 });
    await mkdir(join(maps, "no-map-json"), { recursive: true });
    await mkdir(join(maps, "broken"), { recursive: true });
    await writeFile(join(maps, "broken", "map.json"), "{ not json");
    await symlink(session, join(outside, "link-to-session"));

    await mkdir(join(dataDir, "live"), { recursive: true });
    await writeFile(
      join(dataDir, "live", "index.json"),
      JSON.stringify({
        sessionId: { folder: join(outside, "link-to-session"), title: "Registry title, not trusted", created: 1, last_seen: 1 },
        outsideId: { folder: join(outside, "elsewhere"), title: "Registry title of elsewhere", created: 1, last_seen: 1 },
        goneId: { folder: join(outside, "deleted-session"), title: "Deleted", created: 1, last_seen: 1 },
      }),
    );
    const recents = [
      { path: session, title: "Recent title of the session" },
      { path: join(outside, "only-recent"), title: "Recent only" },
      { path: join(outside, "deleted-recent"), title: "Deleted recent" },
    ];

    const entries = await createCatalog({ dataDir, recents: () => recents }).list();

    expect(entries).toEqual([
      { path: join(maps, "arch"), title: "Architecture", kind: "pieces", updatedAt: 5000_000 },
      { path: session, title: "Session map", kind: "session", updatedAt: 4000_000 },
      { path: join(outside, "elsewhere"), title: "Outside the data dir", kind: "session", updatedAt: 3500_000 },
      { path: join(maps, "shop"), title: "Shop flow", kind: "screens", updatedAt: 1000_000 },
      { path: join(outside, "only-recent"), title: "Only in the recents", kind: "screens", updatedAt: 100_000 },
    ]);
  });

  it("finds a map only when every word of the query is in it, ignoring case and accents, and ranks by the best place that matched, then by newest; a blank query gives the list with no field or snippet", async () => {
    const dataDir = await fixtures.makeTempDir("flow-map-test-", { real: true });
    const at = (name: string) => join(dataDir, "maps", name);
    // mtimes run in the opposite order of the field ranking, so a ranking by newest alone would fail
    await writeMap(at("titled"), { title: "Facturación electrónica", mapSeconds: 100 });
    await writeMap(at("noded"), { title: "Pieces A", pieces: { nodes: [aNode("Gateway", { summary: "Cobra la facturación al cierre", tags: ["billing"] })] }, mapSeconds: 200 });
    await writeMap(at("noded-newer"), { title: "Pieces B", pieces: { nodes: [aNode("Cola", { tags: ["facturacion"] })] }, mapSeconds: 300 });
    await writeMap(at("decided"), { title: "Pieces C", pieces: { decisions: [{ id: "d1", title: "Emitir FACTURACIÓN por lote", why: "" }] }, mapSeconds: 400 });
    await writeMap(at("decided-newer"), { title: "Pieces D", pieces: { decisions: [{ id: "d2", title: "Lotes", why: "Menos facturación duplicada" }] }, mapSeconds: 500 });
    await writeMap(at("risked"), { title: "Pieces E", pieces: { risks: [{ id: "r1", title: "Caída", why: "falla la facturación del día" }] }, mapSeconds: 600 });
    await writeMap(at("screened"), { title: "Screens F", screens: [screenOf("a1-home", { title: "Pantalla", flow: "Facturación" })], mapSeconds: 700 });
    await writeMap(at("multi"), { title: "Alta de pacientes", pieces: { nodes: [aNode("Registro", { summary: "Valida la cédula" })] }, mapSeconds: 50 });
    const catalog = createCatalog({ dataDir, recents: () => [] });

    const found = async (query: string) => (await catalog.search(query)).map(({ path, field }) => [path, field]);

    expect(await found("FACTURACION"), "case and accents ignored, best field first, newest first inside a field").toEqual([
      [at("titled"), "title"],
      [at("noded-newer"), "node"],
      [at("noded"), "node"],
      [at("decided-newer"), "decision"],
      [at("decided"), "decision"],
      [at("risked"), "risk"],
      [at("screened"), "screen"],
    ]);
    expect(await found("billing"), "a tag is searched").toEqual([[at("noded"), "node"]]);
    expect(await found("cedula PACIENTES"), "the words sit in different fields: the best field of the map is the field").toEqual([[at("multi"), "title"]]);
    expect(await found("pacientes zzz"), "every word must be in the map").toEqual([]);

    const [titleHit, , nodeHit] = await catalog.search("facturacion");
    expect(titleHit?.snippet).toContain("Facturación electrónica");
    expect(nodeHit?.snippet, "the snippet keeps the original text around the hit").toContain("facturación");
    expect(titleHit).toMatchObject({ title: "Facturación electrónica", kind: "screens" });

    const all = (await catalog.list()).map(({ path, title, kind }) => ({ path, title, kind }));
    expect(all).toHaveLength(8);
    expect(await catalog.search(""), "empty query").toStrictEqual(all);
    expect(await catalog.search("  \t "), "blank query").toStrictEqual(all);
  });

  it("does not re-read a map whose files did not change, and shows the new text once a mtime changes", async () => {
    const dataDir = await fixtures.makeTempDir("flow-map-test-", { real: true });
    const folder = join(dataDir, "maps", "m");
    await writeMap(folder, { title: "Alpha", pieces: { nodes: [aNode("Gamma")] }, mapSeconds: 1000 });
    const catalog = createCatalog({ dataDir, recents: () => [] });
    const titles = async (query: string) => (await catalog.search(query)).map((hit) => hit.title);

    expect(await titles("alpha"), "first read").toEqual(["Alpha"]);

    // new text, same mtime: the cache is still valid, so the old text answers
    await writeMap(folder, { title: "Beta", pieces: { nodes: [aNode("Gamma")] }, mapSeconds: 1000 });
    expect(await titles("beta"), "map.json unchanged by mtime: not read again").toEqual([]);
    expect(await titles("alpha")).toEqual(["Alpha"]);

    await utimes(join(folder, "map.json"), 2000, 2000);
    expect(await titles("beta"), "map.json mtime changed: read again").toEqual(["Beta"]);
    expect(await titles("alpha")).toEqual([]);

    // the same for pieces.json alone
    await writeFile(join(folder, "pieces.json"), JSON.stringify({ title: "Beta", nodes: [aNode("Delta")] }));
    await utimes(join(folder, "pieces.json"), 1000, 1000);
    expect(await titles("delta"), "pieces.json unchanged by mtime: not read again").toEqual([]);
    expect(await titles("gamma")).toEqual(["Beta"]);

    await utimes(join(folder, "pieces.json"), 3000, 3000);
    expect(await titles("delta"), "pieces.json mtime changed: read again").toEqual(["Beta"]);
    expect(await titles("gamma")).toEqual([]);
  });
});
