// Manual real-browser check of the viewer (not part of `npm test`: it needs Playwright and a Chromium).
// Usage:  PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node tools/viewer-check.ts [scenario...]
//         LINKED=1 ... runs the run-flow scenarios with a map linked to a dead session.
// It starts the app against a fake `claude` (test/fake-claude.ts) and drives the page: ask without a session,
// a worker run surviving a reload, drafts surviving map changes, approvals, lost contact, the folder chooser.
import { mkdir, mkdtemp, readFile, realpath, utimes, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer as createSocketServer } from "node:net";
import { scratchFolderOf } from "../src/scratch-map.ts";
import { createServer } from "../src/server.ts";
import { writeSession } from "../src/session-link.ts";
import { createFakeClaude, type FakeClaudeInvocation } from "../test/fake-claude.ts";

// Only what this file uses of playwright-core, which is loaded at run time from PLAYWRIGHT_CORE.
interface Locator {
  isVisible(): Promise<boolean>;
  isDisabled(): Promise<boolean>;
  count(): Promise<number>;
  innerText(): Promise<string>;
  allInnerTexts(): Promise<string[]>;
  focus(): Promise<void>;
  click(options?: { timeout?: number }): Promise<void>;
  first(): Locator;
}
interface Frame {
  url(): string;
  evaluate<T>(fn: () => T): Promise<T>;
  evaluate<A, T>(fn: (arg: A) => T, arg: A): Promise<T>;
  click(selector: string, options?: { position?: { x: number; y: number } }): Promise<void>;
  getByRole(role: string, options: { name: string }): Locator;
}
interface Route {
  abort(): Promise<void>;
  continue(): Promise<void>;
  fulfill(response: { status?: number; contentType?: string; body: string }): Promise<void>;
  request(): { url(): string; postData(): string | null };
}
interface Page {
  goto(url: string): Promise<unknown>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  reload(): Promise<unknown>;
  close(): Promise<void>;
  title(): Promise<string>;
  fill(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  hover(selector: string): Promise<void>;
  textContent(selector: string): Promise<string | null>;
  inputValue(selector: string): Promise<string>;
  setInputFiles(selector: string, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void>;
  getAttribute(selector: string, name: string): Promise<string | null>;
  locator(selector: string, options?: { hasText?: string }): Locator;
  getByRole(role: string, options: { name: string | RegExp; exact?: boolean }): Locator;
  on(event: "pageerror", handler: (error: Error) => void): void;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<T>(fn: () => T): Promise<T>;
  evaluate<A, T>(fn: (arg: A) => T, arg: A): Promise<T>;
  addInitScript(fn: () => void): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  mouse: { click(x: number, y: number): Promise<void>; down(): Promise<void>; move(x: number, y: number, options?: { steps: number }): Promise<void>; up(): Promise<void>; wheel(deltaX: number, deltaY: number): Promise<void> };
  frames(): Frame[];
  route(url: string, handler: (route: Route) => void | Promise<void>): Promise<void>;
  unroute(url: string): Promise<void>;
}
interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core") as { chromium: { launch(): Promise<Browser> } };

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");

// A map of pieces for a scenario: `flowmap.py pieces` writes the folder and builds it, as the skill does for a person.
const piece = (id: string, view: string, extra: object = {}) => ({ id, view, type: "service", title: id, lines: ["x"], summary: `Summary of ${id}.`, ...extra });
async function buildPiecesMap(root: string, pieces: { nodes: object[]; edges: object[]; session?: object; walkthroughs?: object[]; glossary?: object[]; risks?: object[]; decisions?: object[] }): Promise<string> {
  const folder = join(root, "map");
  const build = (args: string[]) => skillCli(["pieces", folder, ...args]);
  await build(["--new", "Scenario"]);
  await writeFile(join(folder, "pieces.json"), JSON.stringify({ title: "Scenario", walkthroughs: [], cards: [], risks: [], decisions: [], glossary: [], ...pieces }));
  await build([]);
  return folder;
}
const skillCli = (args: string[]) => new Promise<void>((done, fail) => {
  const p = spawn("python3", [join(import.meta.dirname, "..", "skill", "scripts", "flowmap.py"), ...args], { stdio: "ignore" });
  p.on("exit", (code) => (code === 0 ? done() : fail(new Error(`flowmap.py ${args.join(" ")} exited ${code}`))));
});
// A map of pieces with real captures: each gallery (flow title -> capture ids) is added with `flowmap.py add` before the pieces are built,
// because a piece can only list a capture that is already in the map in its `media`. The captures carry no meta, as the ones the skill adds.
async function buildGalleryMap(root: string, map: { nodes: object[]; edges: object[]; galleries: Record<string, string[]>; hide?: string[] }): Promise<string> {
  const folder = join(root, "map"), image = join(root, "capture.png");
  await writeFile(image, PNG);
  await skillCli(["pieces", folder, "--new", "Scenario"]);
  for (const [flow, ids] of Object.entries(map.galleries)) for (const id of ids) await skillCli(["add", folder, "--id", id, "--title", `Capture ${id}`, "--flow", flow, "--image", image]);
  for (const flow of map.hide ?? []) await skillCli(["flow", folder, "--id", flow.toLowerCase().replace(/\s+/g, "-"), "--hide"]);
  await writeFile(join(folder, "pieces.json"), JSON.stringify({ title: "Scenario", walkthroughs: [], cards: [], risks: [], decisions: [], glossary: [], nodes: map.nodes, edges: map.edges }));
  await skillCli(["pieces", folder]);
  return folder;
}
// Pieces, risks and decisions in every state of their life. "a" and "b" carry the status themselves and "b" is alone in its view; the risk "Done risk"
// is the only risk of "e" and one of the two of "c", whose other risk is still active.
const lifePieces = {
  nodes: [piece("a", "Main", { status: "done" }), piece("b", "Side", { status: "outdated" }), piece("c", "Main"), piece("d", "Main", { status: "active" }), piece("e", "Main")],
  edges: [{ from: "a", to: "c", label: "x", kind: "call" }, { from: "b", to: "d", label: "y", kind: "call" }],
  risks: [
    { id: "r-plain", title: "Plain risk", severity: "medium", why: "It breaks.", evidence: "verified", nodes: ["c"] },
    { id: "r-done", title: "Done risk", severity: "high", why: "It broke once.", evidence: "verified", status: "done", confirmed: "2000-01-01", nodes: ["c", "e"] },
    { id: "r-old", title: "Outdated risk", severity: "low", why: "Gone with the old code.", evidence: "read", status: "outdated", nodes: ["d"] }],
  decisions: [
    { id: "d-plain", title: "Plain decision", why: "It was cheaper.", evidence: "deduced", nodes: ["a"] },
    { id: "d-done", title: "Done decision", why: "It was cheaper.", evidence: "deduced", status: "done", confirmed: "2000-02-02", nodes: ["a"] },
    { id: "d-old", title: "Outdated decision", why: "It was cheaper.", evidence: "deduced", status: "outdated", confirmed: "2000-03-03", nodes: ["a"] }],
};
const SESSION_ID = "11111111-2222-3333-4444-555555555555";
const init = { type: "system", subtype: "init", session_id: SESSION_ID };
const result = (text: string, denials: object[] = []) => ({ type: "result", subtype: "success", is_error: false, result: text, session_id: SESSION_ID, permission_denials: denials });
const denial = (command: string) => ({ tool_name: "Bash", tool_use_id: "toolu_x", tool_input: { command } });
const failedRun = { type: "result", subtype: "error_during_execution", is_error: true, result: "Claude could not finish", session_id: SESSION_ID };
const progress = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });

async function world(invocations: FakeClaudeInvocation[]) {
  const root = await mkdtemp(join(tmpdir(), "fe-run-"));
  const folder = join(root, "map");
  await mkdir(join(folder, "screens"), { recursive: true });
  await writeFile(join(folder, "screens", "a1-home.png"), PNG);
  const writeMap = (title: string) => writeFile(join(folder, "map.json"), JSON.stringify({
    version: 1, title, platform: "web", entry: "a1-home", flows: [{ id: "main", title: "Main", color: "#5aa9e6" }],
    screens: [{ id: "a1-home", title: "a1-home", flow: "main", description: "", image: "screens/a1-home.png", width: 1, height: 1, status: "ok" }], edges: [], frontier: [] }));
  await writeMap("Run flow");
  if (process.env.LINKED) {
    await writeSession(join(root, "data"), folder, { socket: join(root, "dead.sock"), token: "FAKE" });  // a dead socket, in the data dir the server receives
  }
  const fake = await createFakeClaude({ mode: "stream", invocations });
  const server = await createServer({ port: 0, dataDir: join(root, "data"), claudeBin: fake.bin, workerTimeoutMs: 60_000, watchDebounceMs: 100 });
  const base = `http://127.0.0.1:${server.port}`;
  await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  return { base, page, fake, writeMap, folder, browser, dataDir: join(root, "data"), async close() { await browser.close(); await fake.cleanup(); await server.close(); await rm(root, { recursive: true, force: true }); } };
}
const until = async (what: string, fn: () => Promise<boolean>, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return; await new Promise((r) => setTimeout(r, 150)); } throw new Error("timed out: " + what); };

type World = Awaited<ReturnType<typeof world>>;
// a second screen reached from the first by an edge, written before the page is opened
async function addSecondScreen(w: World) {
  const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
  map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next", image: "screens/a1-home.png" });
  map.edges = [{ from: "a1-home", to: "a2-next", action: "tap", at: { x: 0, y: 0, w: 1, h: 1 } }];
  await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
  await new Promise((r) => setTimeout(r, 500));
}
const tab = (name: string) => `#ask >> role=tab[name="${name}"]`;
// the three requests live in a panel above the dock bar, closed until asked for: "Ask Claude" opens it, a tab picks the pane
const openPanel = async (page: Page, pane?: string) => {
  if (!(await page.locator("#askPanel").isVisible())) await page.click("#askOpen");
  if (pane) await page.click(tab(pane));
};
// copyShot and exportRoute live in the "⋯" menu of the tools row, closed until asked for
const openMenu = async (page: Page) => { if (!(await page.locator("#moreMenu").isVisible())) await page.click("#moreBtn"); };
const sendRun =async (w: World, text: string) => {
  await openPanel(w.page);
  await w.page.fill("#askText", text);
  if (process.env.LINKED) { await until("worker button", () => w.page.locator("#askWorker").isVisible()); await w.page.click("#askWorker"); }
  else await w.page.click("#askSend");
};
// "shown" | "hidden" | "missing" for each selector; a checkbox counts as its label, which is the clickable area
const visibility = (page: Page, selectors: string[]) => page.evaluate((sels: string[]) => Object.fromEntries(sels.map((sel) => {
  const el = document.querySelector(sel);
  if (!el) return [sel, "missing"];
  const target = el instanceof HTMLInputElement && el.type === "checkbox" ? (el.closest("label") ?? el) : el;
  const box = target.getBoundingClientRect();
  const hasBox = box.width > 0 && box.height > 0 || sel === "#askMsg"; // an empty status line has no size
  return [sel, target.checkVisibility({ visibilityProperty: true }) && hasBox ? "shown" : "hidden"];
})), selectors) as Promise<Record<string, string>>;
// records each write to the status line with whether the card was on screen when it happened: a change in a hidden node is not announced
const spyOnRunMsg = (page: Page) => page.evaluate(() => {
  const msg = document.getElementById("runMsg")!, card = document.getElementById("runCard")!;
  const writes: { text: string; visible: boolean }[] = [];
  const own = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")!;
  Object.defineProperty(msg, "textContent", { get() { return own.get!.call(msg); }, set(text: string) { writes.push({ text, visible: card.checkVisibility() }); own.set!.call(msg, text); } });
  (window as unknown as { runMsgWrites: typeof writes }).runMsgWrites = writes;
});
const rgb = (css: string) => (css.match(/\d+/g) ?? []).slice(0, 3).map(Number) as [number, number, number];
// a map with no screens, served on its own: the scratch map the server creates and opens on its first `GET /`
async function emptyWorld() {
  const root = await mkdtemp(join(tmpdir(), "fe-empty-"));
  const dataDir = join(root, "data");
  const folder = scratchFolderOf(dataDir);
  const fake = await createFakeClaude({ mode: "stream", invocations: [{ before: [init] }] });
  const server = await createServer({ port: 0, dataDir, claudeBin: fake.bin, watchDebounceMs: 100 });
  const base = `http://127.0.0.1:${server.port}`;
  await fetch(base + "/");  // creates the scratch map
  const browser = await chromium.launch();
  const page = await browser.newPage();
  return { base, page, folder, async close() { await browser.close(); await fake.cleanup(); await server.close(); await rm(root, { recursive: true, force: true }); } };
}
// A map served next to a fake `claude` that only lists sessions (`agents --json`), with fake sockets and registry files: the
// real claude and ~/.claude are never touched. Two sessions are in the map's project (one busy), one is in another project and
// one has no registry entry, so the app cannot reach it.
async function pickerWorld() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fe-picker-")));
  const repo = join(root, "repo");
  const folder = join(repo, "maps", "orbit");
  await mkdir(join(folder, "screens"), { recursive: true });
  await writeFile(join(folder, "screens", "a1-home.png"), PNG);
  await writeFile(join(folder, "map.json"), JSON.stringify({
    version: 1, title: "Picker map", platform: "web", entry: "a1-home", flows: [{ id: "main", title: "Main", color: "#5aa9e6" }],
    screens: [{ id: "a1-home", title: "a1-home", flow: "main", description: "", image: "screens/a1-home.png", width: 1, height: 1, status: "ok" }], edges: [], frontier: [] }));
  const sessionsDir = join(root, "sessions");
  await mkdir(sessionsDir);
  const sockets: ReturnType<typeof createSocketServer>[] = [];
  const sleepers: ReturnType<typeof spawn>[] = [];
  const listed: object[] = [];
  const now = Date.now();
  const addSession = async (sessionId: string, name: string, cwd: string, status: string, ageMs: number, reachable = true) => {
    const sleeper = spawn("sleep", ["600"], { stdio: "ignore" });
    sleepers.push(sleeper);
    listed.push({ pid: sleeper.pid, cwd, kind: "interactive", status, sessionId, name, updatedAt: now - ageMs });
    if (!reachable) return;
    const socket = join(root, `${sessionId}.sock`);
    const listener = createSocketServer((connection) => connection.on("data", () => {}));
    await new Promise<void>((done) => listener.listen(socket, done));
    sockets.push(listener);
    await writeFile(join(sessionsDir, `${sleeper.pid}.json`), JSON.stringify({ pid: sleeper.pid, messagingSocketPath: socket }));
  };
  await addSession("id-app", "orbit app", repo, "idle", 120_000);
  await addSession("id-wt", "orbit worktree", join(repo, "maps"), "busy", 12_000);
  await addSession("id-bill", "billing api", "/home/other/billing-api", "idle", 3_600_000);
  await addSession("id-notes", "notes", "/home/other/notes", "idle", 3_600_000, false);
  const claudeBin = join(root, "claude");
  await writeFile(claudeBin, '#!/bin/sh\ncat "$(dirname "$0")/agents.json"\n', { mode: 0o755 });
  await writeFile(join(root, "agents.json"), JSON.stringify(listed));
  const server = await createServer({ port: 0, dataDir: join(root, "data"), claudeBin, sessionsDir, watchDebounceMs: 100 });
  const base = `http://127.0.0.1:${server.port}`;
  await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  return { base, page, folder, async close() { await browser.close(); await server.close(); for (const listener of sockets) await new Promise<void>((done) => listener.close(() => done())); sleepers.forEach((sleeper) => sleeper.kill()); await rm(root, { recursive: true, force: true }); } };
}
// The two example stories kept with the tests (test/map-examples). What each one must show is written out here, not read back from its source:
// the text of a step has no "N · " in front, whatever its title says; a step with no `from` has no arrow and puts its number on its piece.
// A step that `fails` is red and says, under its line in the list, what shows the failure and how sure that is (`words`: the sureness as the map says it).
// A step that says what `travels` shows that name in its own element beside the text of its arrow (`.stag [data-travels=n]`) and on its line in the list (`li [data-travels]`);
// one with a `code` place shows `path · pattern` as code under its line, one without says "no source" in amber, and nothing else in the story is amber.
type StoryStep = { piece: string; from: string | null; text: string; fails?: { note: string; words: string }; travels?: string; code?: { path: string; pattern: string } };
const SURENESS_WORDS = ["checked against the code", "read earlier, not checked again", "deduced, not checked"];
const EXAMPLE_STORIES: { name: string; claim: string; pieces: Record<string, string>; steps: StoryStep[] }[] = [
  { name: "evals-story", claim: "A metric that is not declared disappears without error",
    pieces: { console: "Console", gateway: "Gateway", catalog: "Dataset catalog", worker: "Durable worker", runner: "Experiment runner", replay: "Replay service", scorers: "Scorers", judge: "LLM judge", store: "Results store" },
    steps: [
      { piece: "gateway", from: "console", text: "A person launches the experiment", travels: "experiment config", code: { path: "gateway/launch.py", pattern: "^def launch" } },
      { piece: "catalog", from: "gateway", text: "The dataset is looked up", travels: "dataset name", code: { path: "catalog/lookup.py", pattern: "^def find_dataset" } },
      { piece: "worker", from: "gateway", text: "The run is queued", travels: "run id" }, { piece: "runner", from: "worker", text: "The orchestrator starts" },
      { piece: "replay", from: "runner", text: "The runner replays", travels: "samples", code: { path: "runner/replay.py", pattern: "^def replay_samples" } },
      { piece: "scorers", from: "runner", text: "Every item is scored", travels: "item and metrics", code: { path: "scorers/score.py", pattern: "^def score_item" },
        fails: { note: "A metric that is not declared is dropped here and no error is raised.", words: "checked against the code" } },
      { piece: "judge", from: "scorers", text: "A judge grades an answer", code: { path: "judge/grade.py", pattern: "^def grade" }, fails: { note: "A grade that cannot be produced is skipped without a message.", words: "deduced, not checked" } },
      { piece: "store", from: "runner", text: "The scores are saved", travels: "scores", code: { path: "store/save.py", pattern: "^def save_scores" } }] },
  { name: "session-story", claim: "A reported defect becomes a test and then a fix",
    pieces: { claude: "Claude", tests: "Test suite", viewer: "Viewer", repo: "Repository" },
    steps: [
      { piece: "claude", from: null, text: "Receives a defect report" }, { piece: "tests", from: "claude", text: "Writes a test that fails" },
      { piece: "viewer", from: "claude", text: "Changes the viewer" }, { piece: "tests", from: "viewer", text: "The test runs against the change" },
      { piece: "claude", from: "tests", text: "The test passes" }, { piece: "repo", from: "claude", text: "Saves the change" }] },
];
const storyRoot = () => mkdtemp(join(tmpdir(), "fe-story-"));
const readExample = async (name: string) => JSON.parse(await readFile(join(import.meta.dirname, "..", "test", "map-examples", name, "pieces.json"), "utf8"));
// The server with one map open and a Chromium page of 1440 x 900 on it. `open` makes the server show another map folder.
async function openedMap(root: string, folder: string) {
  const server = await createServer({ port: 0, dataDir: join(root, "data") });
  const base = `http://127.0.0.1:${server.port}`;
  const open = (path: string) => fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
  await open(folder);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + "/");
  return { page, base, open, async close() { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); } };
}
type OpenedMap = Awaited<ReturnType<typeof openedMap>>;
// The story is a drawing of its own on the canvas of the atlas. Its panel is the element #story: the claim in its h1, the controls, `[data-phases]` and `ol[data-steps]` for the list.
// The drawing is `#storyDrawing`, a layer inside `#canvas` (so pan and zoom move it): a piece is `.sbox[data-piece=id]`, the arrow of step n is `path[data-arrow=n]`, the number of step n
// is the `.num` inside `.stag[data-step=n]` (the tag on its arrow with the title and what travels, `[data-travels]`; a step with no origin has no arrow and its tag holds only the number,
// on its piece), and a part is a lane `.lane[data-part=flow id]` headed by `.lane-name`. The replay marks them with aria-current="step" and the class `.later`.
// The atlas under it (`#canvas .node`, `#svg path`, `.lab`, `.part`, `.zone`) is not seen while the story is open.
const storyIsShown = (page: Page) => page.evaluate(() => { const s = document.getElementById("story"); return !!s && s.getClientRects().length > 0 && !!s.querySelector("h1"); });
type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
// The parts of a map of pieces: each square is `.part[data-part=<flow id>]` and its heading is `#zone-<flow id>`. Boxes are the on-screen rectangles
// (all of them under the same zoom), so a square and a card can be compared whatever the board is made of.
type PartsLook = { squares: Record<string, Box & { heading: string; headingBox: Box; border: string; fill: string; pointer: string }>; cards: Record<string, Box> };
const partsLook = (page: Page) => page.evaluate((): PartsLook => {
  const box = (e: Element): Box => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const squares: PartsLook["squares"] = {}, cards: PartsLook["cards"] = {};
  for (const e of Array.from(document.querySelectorAll<HTMLElement>("#canvas .part"))) {
    const id = e.dataset.part!, heading = document.getElementById("zone-" + id), css = getComputedStyle(e);
    squares[id] = { ...box(e), heading: heading?.textContent ?? "", headingBox: heading ? box(heading) : { x: 0, y: 0, w: 0, h: 0 }, border: css.borderTopStyle, fill: css.backgroundColor, pointer: css.pointerEvents };
  }
  for (const e of Array.from(document.querySelectorAll(".node"))) cards[e.id.replace("node-", "")] = box(e);
  return { squares, cards };
});
const holds = (outer: Box, inner: Box) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.w <= outer.x + outer.w + 0.5 && inner.y + inner.h <= outer.y + outer.h + 0.5;
// What story 23 asks of the squares of `parts` (flow id -> heading and pieces), as a list of problems
function partProblems(look: PartsLook, parts: Record<string, { title: string; pieces: string[] }>, where: string): string[] {
  const problems: string[] = [], ids = Object.keys(parts).sort();
  if (JSON.stringify(Object.keys(look.squares).sort()) !== JSON.stringify(ids)) return [`${where}: squares for [${Object.keys(look.squares).sort()}], expected [${ids}]`];
  for (const id of ids) {
    const square = look.squares[id]!, own = new Set(parts[id]!.pieces);
    if (square.heading !== parts[id]!.title) problems.push(`${where}: the heading of ${id} is "${square.heading}", expected "${parts[id]!.title}"`);
    if (!holds(square, square.headingBox)) problems.push(`${where}: the heading of ${id} is outside its square`);
    if (square.border !== "dashed") problems.push(`${where}: the border of ${id} is ${square.border}, expected dashed`);
    if (square.fill === "rgba(0, 0, 0, 0)") problems.push(`${where}: the square of ${id} has no fill`);
    if (square.pointer !== "none") problems.push(`${where}: the square of ${id} takes pointer events (${square.pointer})`);
    for (const [card, at] of Object.entries(look.cards)) {
      if (own.has(card) && !holds(square, at)) problems.push(`${where}: ${card} is not inside the square of ${id}`);
      if (!own.has(card) && overlaps(square, at)) problems.push(`${where}: ${card}, of another part, touches the square of ${id}`);
    }
    for (const other of ids) if (other > id && overlaps(square, look.squares[other]!)) problems.push(`${where}: the squares of ${id} and ${other} overlap`);
  }
  return problems;
}
// The tags of the drawing that are farther than `max` px from the line of their own arrow. The arrow of step n is sampled along its length with the SVG API, whatever its shape,
// and the smallest distance to the box of the whole tag is kept.
const tagsAwayFromTheirArrows = (page: Page, max: number) => page.evaluate((limit: number) => {
  return Array.from(document.querySelectorAll<SVGPathElement>("#storyDrawing path[data-arrow]")).flatMap((path) => {
    const n = path.getAttribute("data-arrow")!, tag = document.querySelector(`#storyDrawing .stag[data-step="${n}"]`)!.getBoundingClientRect();
    const ctm = path.getScreenCTM()!, length = path.getTotalLength();
    let nearest = Infinity;
    for (let at = 0; at <= length; at += 2) {
      const p = path.getPointAtLength(at).matrixTransform(ctm);
      nearest = Math.min(nearest, Math.hypot(Math.max(tag.left - p.x, 0, p.x - tag.right), Math.max(tag.top - p.y, 0, p.y - tag.bottom)));
    }
    return nearest > limit ? [`the tag of step ${n} is ${Math.round(nearest)} px from its arrow`] : [];
  });
}, max);
const buttonsNamed = (page: Page, name: string) => page.evaluate((n: string) => Array.from(document.querySelectorAll("button")).filter((b) => b.textContent?.trim() === n && b.getClientRects().length > 0).length, name);
const pressButton = (page: Page, name: string) => page.evaluate((n: string) => (Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === n && b.getClientRects().length > 0) as HTMLElement).click(), name);
// The pieces of the atlas, where each one is in the canvas (independent of the zoom)
const atlasPieces = (page: Page) => page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll("#canvas .node")).filter((n) => n.getClientRects().length > 0).map((n) => [n.id, [(n as HTMLElement).offsetLeft, (n as HTMLElement).offsetTop]])));
// The transitions of the fade end before the strength of anything is read
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => true));
// The replay of a story, as the reader sees it. The current step is marked with aria-current="step"; "dimmed" is the opacity the eye gets
// (the element's own times its ancestors'); the counter is the one text inside #story that reads "Step k of N" or "All N steps".
// The panel (counter, buttons, list) is in #story; the pieces, the arrows and the numbers of the steps are in the drawing on the canvas.
const replayLook = async (page: Page) => {
  await settled(page);
  return page.evaluate(() => {
    const story = document.getElementById("story")!, canvas = document.getElementById("canvas")!;
    const all = (selector: string) => Array.from(story.querySelectorAll(selector));
    const onCanvas = (selector: string) => Array.from(canvas.querySelectorAll(selector));
    const strength = (e: Element, root: Element) => { let o = 1; for (let n: Element | null = e; n && n !== root; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return Math.round(o * 100) / 100; };
    // "red" is a hue, not a hex: the red channel is well above the other two. The stroke of an arrow, the text, the border or the fill of a number each can carry it.
    const hueIsRed = (c: string) => { const n = c.match(/[\d.]+/g)?.map(Number) ?? []; return n.length >= 3 && (n[3] ?? 1) > 0 && n[0]! - Math.max(n[1]!, n[2]!) >= 60; };
    const isRed = (e: Element | null) => { if (!e) return false; const c = getComputedStyle(e); return [c.color, c.borderTopColor, c.backgroundColor, c.stroke].some(hueIsRed); };
    const look = (e: Element, root: Element) => ({ current: e.getAttribute("aria-current") === "step", strength: strength(e, root), red: isRed(e) });
    // a line of the list is red when both its number and its title are
    const lineLook = (e: Element) => ({ ...look(e, story), red: isRed(e.querySelector(".num")) && isRed(e.querySelector("b")), partlyRed: isRed(e.querySelector(".num")) || isRed(e.querySelector("b")) });
    const control = (name: string) => {
      const b = (Array.from(document.querySelectorAll("button")) as HTMLButtonElement[]).find((x) => x.textContent?.trim() === name && x.getClientRects().length > 0);
      return b ? { disabled: b.disabled || b.getAttribute("aria-disabled") === "true" } : null;
    };
    return {
      counters: all("*").filter((e) => e.children.length === 0 && /^(Step \d+ of \d+|All \d+ steps)$/.test(e.textContent?.trim() ?? "")).map((e) => e.textContent!.trim()),
      items: all("ol[data-steps] > li:not([data-phase])").map(lineLook),
      arrows: onCanvas("#storyDrawing path[data-arrow]").map((e) => ({ n: Number(e.getAttribute("data-arrow")), ...look(e, canvas) })),
      numbers: onCanvas("#storyDrawing .stag[data-step]").map((e) => ({ n: Number(e.getAttribute("data-step")), ...look(e, canvas), red: isRed(e.querySelector(".num")) })),
      pieces: onCanvas("#storyDrawing .sbox[data-piece]").map((e) => ({ id: e.getAttribute("data-piece")!, ...look(e, canvas) })),
      back: control("Back"), next: control("Next"), showAll: control("Show all"),
    };
  });
};
type ReplayLook = Awaited<ReturnType<typeof replayLook>>;
// What a replay at step `at` (null: every step shown) must look like, worked out from the steps written in EXAMPLE_STORIES: the drawing has a box for each piece of the story, a number for
// each step and an arrow for each step that has an origin; the current step is marked, the steps after it are dimmed, the ones up to it stay at full strength, and a piece is dimmed only
// while no step up to the current one names it. The arrow of a step is dimmed while the replay has not reached that step.
function replayProblems(story: (typeof EXAMPLE_STORIES)[number], look: ReplayLook, at: number | null): string[] {
  const problems: string[] = [], total = story.steps.length;
  const counter = at === null ? `All ${total} steps` : `Step ${at} of ${total}`;
  if (JSON.stringify(look.counters) !== JSON.stringify([counter])) problems.push(`the counter reads ${JSON.stringify(look.counters)}, expected ${JSON.stringify([counter])}`);
  const upTo = story.steps.slice(0, at ?? total), named = new Set<string | null>(upTo.flatMap((s) => [s.piece, s.from]));
  const current = new Set<string | null>(at === null ? [] : [story.steps[at - 1]!.piece, story.steps[at - 1]!.from]);
  const judge = (what: string, e: { current: boolean; strength: number; red: boolean }, isCurrent: boolean, full: boolean, fails?: boolean) => {
    if (e.current !== isCurrent) problems.push(`${what} is ${e.current ? "" : "not "}marked as current`);
    if (full ? e.strength !== 1 : e.strength >= 1) problems.push(`${what} is at strength ${e.strength}, expected ${full ? "full" : "dimmed"}`);
    if (fails !== undefined && e.red !== fails) problems.push(`${what} is ${e.red ? "" : "not "}red, expected ${fails ? "red (the step fails)" : "no red (the step does not fail)"}`);
  };
  const sameSet = (what: string, got: (string | number)[], want: (string | number)[]) => { if (JSON.stringify([...got].sort()) !== JSON.stringify([...want].sort())) problems.push(`the drawing has ${what} ${JSON.stringify([...got].sort())}, expected ${JSON.stringify([...want].sort())}`); };
  sameSet("the pieces", look.pieces.map((e) => e.id), Object.keys(story.pieces));
  sameSet("the numbers", look.numbers.map((e) => e.n), story.steps.map((_, i) => i + 1));
  sameSet("the arrows of the steps", look.arrows.map((e) => e.n), story.steps.flatMap((s, i) => (s.from ? [i + 1] : [])));
  if (look.items.length !== total) problems.push(`the list has ${look.items.length} lines, expected ${total}`);
  look.items.forEach((e, i) => {
    judge(`line ${i + 1} of the list`, e, i + 1 === at, at === null || i + 1 <= at, !!story.steps[i]?.fails);
    if (!story.steps[i]?.fails && e.partlyRed) problems.push(`line ${i + 1} of the list is partly red, the step does not fail`);
  });
  look.numbers.forEach((e) => judge(`the number of step ${e.n}`, e, e.n === at, at === null || e.n <= at, !!story.steps[e.n - 1]?.fails));
  look.arrows.forEach((e) => judge(`the arrow of step ${e.n}`, e, e.n === at, at === null || e.n <= at, !!story.steps[e.n - 1]?.fails));
  look.pieces.filter((e) => e.id in story.pieces).forEach((e) => judge(`the piece ${e.id}`, e, current.has(e.id), named.has(e.id)));
  return problems;
}
// Positions of what the story draws: the list and the controls may take any room, the boxes, the arrows, the tags and the lanes must not move
const drawingGeometry = (page: Page) => page.evaluate(() => JSON.stringify({
  pieces: Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .sbox[data-piece]")).map((n) => [n.dataset.piece, [n.offsetLeft, n.offsetTop]])),
  arrows: Array.from(document.querySelectorAll("#storyDrawing path[data-arrow]")).map((e) => e.getAttribute("d")),
  tags: Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .stag[data-step]")).map((e) => [e.offsetLeft, e.offsetTop]),
  lanes: Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .lane")).map((e) => [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight]),
}));
// Positions of what the atlas draws, whether it is seen or not: the pieces, the arrows and the labels of the arrows
const atlasGeometry = (page: Page) => page.evaluate(() => JSON.stringify({
  pieces: Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>("#canvas .node")).map((n) => [n.id, [n.offsetLeft, n.offsetTop]])),
  arrows: Array.from(document.querySelectorAll("#svg path[data-from][data-to]")).map((e) => e.getAttribute("d")),
  labels: Array.from(document.querySelectorAll<HTMLElement>("#canvas .lab")).map((e) => [e.offsetLeft, e.offsetTop]),
}));
// The page of a piece is a panel with a handle on its left edge: an element with the role separator and this label, that a pointer drags and the arrow keys move.
const READER_HANDLE = '[role="separator"][aria-label="Resize the page of the piece"]';
const readerWidth = (page: Page) => page.evaluate(() => document.getElementById("reader")!.offsetWidth);
// the room the board counts as free. `visibleW` is a const of the page, so it is read by an indirect eval (it is not a property of window)
const freeWidth = (page: Page) => page.evaluate(() => (0, eval)("visibleW()") as number);
// The reader's pointer: down on the handle, drag to x, up. False when the page has no handle to grab.
async function dragReaderHandle(page: Page, toX: number): Promise<boolean> {
  const at = await page.evaluate((selector: string) => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, READER_HANDLE);
  if (!at) return false;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(toX, at.y, { steps: 8 });
  await page.mouse.up();
  return true;
}
const openPage = (page: Page, id: string) => page.evaluate((x: string) => (globalThis as unknown as { openNav(id: string, fresh: boolean): void }).openNav(x, true), id);
const REPLAY_KEYS = { Next: "ArrowRight", Back: "ArrowLeft", "Show all": "Escape" };
async function replayPress(page: Page, how: "buttons" | "keys", move: keyof typeof REPLAY_KEYS) {
  if (how === "keys") return page.keyboard.press(REPLAY_KEYS[move]);
  if ((await buttonsNamed(page, move)) !== 1) throw new Error(`the story does not offer one control named ${move}`);
  await pressButton(page, move);
}

// The canvas moves with an animation of its own (requestAnimationFrame, which `settled` does not wait for): it is at rest when its transform has not changed for 150 ms.
async function canvasAtRest(page: Page) {
  let last = "";
  for (let n = 0; n < 40; n++) {
    const now = await page.evaluate(() => document.getElementById("canvas")!.style.transform);
    if (now === last) return;
    last = now;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("the canvas never came to rest");
}
// What the reader sees of a step once the canvas is at rest, as a list of problems: the zoom is at most 100%, the number of the step is at least 16 px wide on the screen, and the number,
// the two pieces and the arrow (when the step has one) lie inside the canvas, beside the panel while it is shown and anywhere in the window area when it is folded.
// The size, the limits and the places are read from the screen (getBoundingClientRect), never worked out with the viewer's own numbers. One line per step, all its problems in it.
async function stepInViewProblems(page: Page, step: { n: number; piece: string; from: string | null }, where: string): Promise<string[]> {
  await canvasAtRest(page);
  return page.evaluate(({ n, piece, from }: { n: number; piece: string; from: string | null }) => {
    const problems: string[] = [], view = document.getElementById("view")!.getBoundingClientRect(), panel = document.getElementById("story")!;
    const right = panel.getClientRects().length > 0 ? panel.getBoundingClientRect().left : view.right;
    const inside = (e: Element) => { const r = e.getBoundingClientRect(); return r.left >= view.left - 0.5 && r.right <= right + 0.5 && r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5; };
    const zoom = parseInt(document.getElementById("zlabel")!.textContent!, 10);
    if (zoom > 100) problems.push(`the zoom is ${zoom}%, it must not pass 100%`);
    const tag = document.querySelector(`#storyDrawing .stag[data-step="${n}"] .num`);
    if (!tag) return [[...problems, `the number of step ${n} is not on the canvas`].join(", ")];
    const width = tag.getBoundingClientRect().width;
    if (width < 15.99) problems.push(`the number of step ${n} is ${width.toFixed(1)} px wide, expected at least 16`);
    const seen: [string, Element | null][] = [["the number", tag], [`the piece ${piece}`, document.querySelector(`#storyDrawing .sbox[data-piece="${piece}"]`)], ...(from ? [[`the piece ${from}`, document.querySelector(`#storyDrawing .sbox[data-piece="${from}"]`)] as [string, Element | null], ["the arrow", document.querySelector(`#storyDrawing path[data-arrow="${n}"]`)] as [string, Element | null]] : [])];
    for (const [what, e] of seen) if (!e || !inside(e)) problems.push(`${what} is not in view`);
    return problems.length ? [problems.join(", ")] : [];
  }, step).then((found) => found.map((p) => `${where}: ${p}`));
}
// A reader who zoomed in by hand: the key + until the canvas stops at the largest zoom
async function zoomInByHand(page: Page) {
  for (let n = 0; n < 12; n++) await page.keyboard.press("+");
  await canvasAtRest(page);
  if ((await page.evaluate(() => document.getElementById("zlabel")!.textContent)) !== "200%") throw new Error("the zoom keys did not reach 200%");
}

// A map of captured screens made with the skill's own commands: `main` holds a1 -> a2 -> a3 -> a1 and `side`, a screen no other one leads to.
// With `journey` the map also says, in `meta.walkthroughs`, the numbered path a1, a2, a3, a1 (the shape `flowmap.py journey` writes).
async function buildScreensMap(root: string, journey: boolean): Promise<string> {
  const folder = join(root, "map"), image = join(root, "capture.png");
  await writeFile(image, PNG);
  await skillCli(["init", folder, "--title", "Screens"]);
  const add = (id: string, from?: string) => skillCli(["add", folder, "--id", id, "--title", `Screen ${id}`, "--flow", "Main", "--image", image, ...(from ? ["--from", from, "--action", `go ${id}`] : [])]);
  await add("a1"); await add("a2", "a1"); await add("a3", "a2"); await add("side");
  await skillCli(["link", folder, "--from", "a3", "--to", "a1", "--action", "back"]);
  if (journey) {
    const map = JSON.parse(await readFile(join(folder, "map.json"), "utf8"));
    map.meta = { walkthroughs: [{ id: "tour", title: "Tour", steps: [{ piece: "a1", title: "Start" }, { piece: "a2", from: "a1", title: "Second" }, { piece: "a3", from: "a2", title: "Third" }, { piece: "a1", from: "a3", title: "Back" }] }] };
    await writeFile(join(folder, "map.json"), JSON.stringify(map));
  }
  return folder;
}
// What the board shows of each screen: the number of its badge (`[data-step]`), whether the tour lights it, and its opacity once the fade has ended.
const journeyLook = async (page: Page) => {
  const read = () => page.evaluate(() => Object.fromEntries(["a1", "a2", "a3", "side"].map((id) => {
    const node = document.getElementById("node-" + id)!;
    return [id, { step: node.querySelector("[data-step]")?.textContent ?? null, lit: node.classList.contains("ton"), opacity: Number(getComputedStyle(node).opacity) }];
  })));
  let last = JSON.stringify(await read());
  for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 150)); const now = JSON.stringify(await read()); if (now === last) break; last = now; }
  return JSON.parse(last) as Record<string, { step: string | null; lit: boolean; opacity: number }>;
};
const badgesInPage = (page: Page) => page.evaluate(() => document.querySelectorAll("[data-step]").length);

// Story 29: the boxes of the story and the parts around them are dragged with the pointer, and one button puts everything back. A drag is a real mouse drag; where things end up is read from
// the rectangles on the screen (a box moves by the distance the pointer moved, at any zoom), and where an arrow starts and ends is read from its own path, whatever its shape.
// The parts of the evals story in three lanes, as the lanes scenario builds them: the pieces of a lane are the ones that part names.
const PART_OF = (id: string) => ["console", "gateway", "catalog"].includes(id) ? "Intake" : ["worker", "runner", "replay"].includes(id) ? "Runner" : "Scoring";
const evalsInThreeParts = async () => { const source = await readExample("evals-story"); return { ...source, nodes: source.nodes.map((n: { id: string }) => ({ ...n, view: PART_OF(n.id) })) }; };
type Point = { x: number; y: number };
const rectOf = (page: Page, selector: string) => page.evaluate((s: string): Box => { const r = document.querySelector(s)!.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, selector);
const storyBox = (page: Page, id: string) => rectOf(page, `#storyDrawing .sbox[data-piece="${id}"]`);
const middle = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const transformOf = (page: Page) => page.evaluate(() => document.getElementById("canvas")!.style.transform);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const movedBy = (before: Box, after: Box, by: Point) => Math.abs(after.x - before.x - by.x) <= 1.5 && Math.abs(after.y - before.y - by.y) <= 1.5;
// Where a box is from another box: a pan of the canvas moves both, so only a real move of the box changes it
const from = (b: Box, ref: Box): Box => ({ ...b, x: b.x - ref.x, y: b.y - ref.y });
const shown = (b: Box) => `${Math.round(b.x)},${Math.round(b.y)}`;
// The mouse goes down on `from`, moves by `by` in two halves and goes up; `halfway` runs with the button still down
async function dragFrom(page: Page, from: Point, by: Point, halfway?: (half: Point) => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 8 });
  await halfway?.({ x: by.x / 2, y: by.y / 2 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 8 });
  await page.mouse.up();
  await pause(300);
}
// The part of the canvas the panel of the story leaves free
const storyRoom = (page: Page) => page.evaluate((): Box => { const r = document.getElementById("view")!.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width - 340, h: r.height }; });
// What a reader does with a trackpad: the wheel pans the canvas until the box is in the middle of the room the panel leaves free (a box zoomed in on may be out of the window)
async function panTo(page: Page, id: string) {
  const free = await page.evaluate(() => { const r = document.getElementById("view")!.getBoundingClientRect(); return { x: r.left + (r.width - 340) / 2, y: r.top + r.height / 2 }; });
  const at = middle(await storyBox(page, id));
  await page.mouse.move(free.x, free.y);
  await page.mouse.wheel(at.x - free.x, at.y - free.y);
  await canvasAtRest(page);
  if (!holds(await storyRoom(page), await storyBox(page, id))) throw new Error(`the wheel did not bring ${id} into view`);
}
// Where an arrow starts and ends on the screen, and the face of a box a point lies on (the edge of its rectangle, 3 px of slack)
const arrowEnds = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll<SVGPathElement>("#storyDrawing path[data-arrow]")).map((path) => {
  const ctm = path.getScreenCTM()!, at = (length: number) => { const p = path.getPointAtLength(length).matrixTransform(ctm); return { x: p.x, y: p.y }; };
  return { n: Number(path.getAttribute("data-arrow")), start: at(0), end: at(path.getTotalLength()), current: path.getAttribute("aria-current") === "step" };
}));
type Face = "top" | "bottom" | "left" | "right";
function faceAt(p: Point, b: Box): Face | null {
  const slack = 3, inX = p.x >= b.x - slack && p.x <= b.x + b.w + slack, inY = p.y >= b.y - slack && p.y <= b.y + b.h + slack;
  if (inX && Math.abs(p.y - b.y) <= slack) return "top";
  if (inX && Math.abs(p.y - (b.y + b.h)) <= slack) return "bottom";
  if (inY && Math.abs(p.x - b.x) <= slack) return "left";
  if (inY && Math.abs(p.x - (b.x + b.w)) <= slack) return "right";
  return null;
}
// A face looks at the other box when the middle of the other box lies beyond that face
function looksAt(face: Face, own: Box, other: Box): boolean {
  const c = middle(other);
  return face === "top" ? c.y < own.y : face === "bottom" ? c.y > own.y + own.h : face === "left" ? c.x < own.x : c.x > own.x + own.w;
}
// Every arrow of the story starts and ends on the edge of its two boxes; with `faces`, it also leaves and arrives on the faces that look at the other box
async function arrowProblems(page: Page, story: (typeof EXAMPLE_STORIES)[number], faces: boolean): Promise<string[]> {
  const boxes: Record<string, Box> = {};
  for (const id of Object.keys(story.pieces)) boxes[id] = await storyBox(page, id);
  return (await arrowEnds(page)).flatMap(({ n, start, end }) => {
    const step = story.steps[n - 1]!, source = boxes[step.from!]!, target = boxes[step.piece]!, out = faceAt(start, source), into = faceAt(end, target), found: string[] = [];
    if (!out) found.push(`the arrow of step ${n} does not start on an edge of ${step.from}`);
    if (!into) found.push(`the arrow of step ${n} does not end on an edge of ${step.piece}`);
    if (faces && out && !looksAt(out, source, target)) found.push(`the arrow of step ${n} leaves ${step.from} by its ${out} face, which does not look at ${step.piece}`);
    if (faces && into && !looksAt(into, target, source)) found.push(`the arrow of step ${n} arrives at the ${into} face of ${step.piece}, which does not look at ${step.from}`);
    return found;
  });
}
// Story 30: a story whose pieces are all in one part and that has many layers. A chain of nine layers (stage0 .. stage8) with a side piece beside stage3, stage4 and stage5: 12 pieces, 11 steps,
// rows of one or two boxes, as the map of the evals story that came out as a column of nine layers. `source` is the map to open and `story` says what it shows, in the shape of EXAMPLE_STORIES.
const TALL_CHAIN = ["stage0", "stage1", "stage2", "stage3", "stage4", "stage5", "stage6", "stage7", "stage8"];
const tallStory = () => {
  const links: [string, string][] = [["stage1", "stage0"], ["stage2", "stage1"], ["stage3", "stage2"], ["side3", "stage2"], ["stage4", "stage3"], ["side4", "stage3"], ["stage5", "stage4"], ["side5", "stage4"],
    ["stage6", "stage5"], ["stage7", "stage6"], ["stage8", "stage7"]];  // [piece, from], in the order of the steps
  const ids = [...TALL_CHAIN, "side3", "side4", "side5"];
  const steps = links.map(([to, from], i) => ({ piece: to, from, text: `Step ${i + 1} hands the work over` }));
  const source = {
    nodes: ids.map((id) => piece(id, "Main")), edges: links.map(([to, from]) => ({ from, to, label: "hands over", kind: "call" })),
    walkthroughs: [{ id: "flow", title: "Flow", steps: steps.map((s) => ({ piece: s.piece, from: s.from, title: s.text, note: "The work moves on.", no_code: "A step of the test: it has no code." })) }],
    story: { flow: "flow", claim: "The work crosses nine stages" },
  };
  const story: (typeof EXAMPLE_STORIES)[number] = { name: "tall-story", claim: source.story.claim, pieces: Object.fromEntries(ids.map((id) => [id, id])), steps };
  return { source, story };
};
// What the reader sees of the boxes and the tags, as rectangles on the screen (all under the same zoom), and the fit zoom the label shows
const storyRects = (page: Page) => page.evaluate(() => {
  const box = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  return {
    zoom: parseInt(document.getElementById("zlabel")!.textContent!, 10),
    boxes: Object.fromEntries(Array.from(document.querySelectorAll("#storyDrawing .sbox[data-piece]")).map((e) => [e.getAttribute("data-piece")!, box(e)])),
    tags: Array.from(document.querySelectorAll("#storyDrawing .stag[data-step]")).map((e) => ({ n: Number(e.getAttribute("data-step")), box: box(e) })),
  };
});
// No two boxes overlap and no tag covers a box or another tag
function crowdingProblems(look: Awaited<ReturnType<typeof storyRects>>): string[] {
  const things = [...Object.entries(look.boxes).map(([id, b]) => ({ what: `the piece ${id}`, box: b })), ...look.tags.map((t) => ({ what: `the tag of step ${t.n}`, box: t.box }))];
  return things.flatMap((a, i) => things.slice(i + 1).filter((b) => overlaps(a.box, b.box)).map((b) => `${a.what} is drawn over ${b.what}`));
}
// The button that puts the view back: its look and whether a reader can use it
const resetLook = (page: Page) => settled(page).then(() => page.evaluate(() => {
  const b = document.getElementById("resetLayout") as HTMLButtonElement | null;
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { shown: b.getClientRects().length > 0, text: (b.textContent ?? "").trim(), inert: b.disabled || b.getAttribute("aria-disabled") === "true", opacity: Number(getComputedStyle(b).opacity), at: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
}));

// The icon of a type of piece, on a card of the atlas (inside its tag) or on a box of the story (inside the box): what a reader and a screen reader get from it, and whether it covers the text.
// `texts` are the elements the icon must not cover, found inside the box (the first one with text of its own); `holder` is where the icon must sit.
type IconRect = { x: number; y: number; w: number; h: number };
type IconLook = { id: string; icons: number; type: string | null; markup: string; hidden: string | null; focusable: string | null; named: boolean; text: string; icon: IconRect | null; holder: IconRect; texts: (IconRect | null)[] };
const iconLooks = (page: Page, where: { boxes: string; holder: string | null; texts: string[] }) => page.evaluate((w) => Array.from(document.querySelectorAll<HTMLElement>(w.boxes)).map((box): IconLook => {
  const holder = w.holder ? box.querySelector(w.holder)! : box, icon = holder.querySelector("svg"), rect = (e: Element | null) => { const r = e?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
  return {
    id: box.getAttribute("data-piece") ?? box.id.replace(/^node-/, ""), icons: holder.querySelectorAll("svg").length, type: icon?.getAttribute("data-icon") ?? null, markup: icon?.innerHTML ?? "",
    hidden: icon?.getAttribute("aria-hidden") ?? null, focusable: icon?.getAttribute("focusable") ?? null, named: !!icon && (!!icon.querySelector("title") || icon.hasAttribute("aria-label") || icon.hasAttribute("aria-labelledby")),
    text: (holder.textContent ?? "").replace(/\s+/g, " ").trim(), icon: rect(icon), holder: rect(holder)!,
    texts: w.texts.map((sel) => rect(Array.from(box.querySelectorAll(sel)).find((e) => (e.textContent ?? "").trim() !== "" && !e.querySelector("svg")) ?? null)),
  };
}), where);
// `fill` is the share of the height of its holder that the icon takes (it must be sized, not left at the 300 x 150 of a bare svg); `leftOfText`: the icon comes before the first text.
function iconProblems(look: IconLook, type: string, fill: [number, number], leftOfText: boolean): string[] {
  const bad: string[] = [], at = look.id, { icon, holder } = look;
  if (look.icons !== 1 || !icon) return [`${at}: has ${look.icons} icons, expected 1`];
  if (look.type !== type) bad.push(`${at}: the icon is "${look.type}", expected "${type}"`);
  if (look.hidden !== "true" || look.focusable !== "false") bad.push(`${at}: the icon is not hidden from a screen reader (aria-hidden=${look.hidden}, focusable=${look.focusable})`);
  if (look.named) bad.push(`${at}: the icon has a name of its own (a title or a label), so a screen reader would say it twice`);
  const share = icon.h / holder.h;
  if (icon.w <= 0 || share < fill[0] || share > fill[1]) bad.push(`${at}: the icon is ${icon.w} x ${icon.h} in a holder ${holder.h} high, expected ${fill[0]} to ${fill[1]} of its height`);
  if (icon.x < holder.x - 1 || icon.y < holder.y - 1 || icon.x + icon.w > holder.x + holder.w + 1 || icon.y + icon.h > holder.y + holder.h + 1) bad.push(`${at}: the icon sticks out of ${JSON.stringify(holder)}: ${JSON.stringify(icon)}`);
  look.texts.forEach((t, i) => {
    if (!t) return bad.push(`${at}: text ${i} was not found next to the icon`);
    if (icon.x < t.x + t.w && t.x < icon.x + icon.w && icon.y < t.y + t.h && t.y < icon.y + icon.h) bad.push(`${at}: the icon covers text ${i}`);
  });
  if (leftOfText && look.texts[0] && icon.x >= look.texts[0].x) bad.push(`${at}: the icon is not at the left of the name`);
  return bad;
}

const scenarios: Record<string, () => Promise<string>> = {
  // SP1: a map that was never linked can still ask Claude (the app's own worker)
  async unlinkedCanAsk() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box visible without a linked session", () => w.page.locator("#ask").isVisible());
      await openPanel(w.page);
      await w.page.fill("#askText", "Make it blue");
      await w.page.click("#askSend");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.fake.release();
      await until("result shown", async () => (await w.page.textContent("#askMsg")) === "All done");
      return "ok";
    } finally { await w.close(); }
  },
  // FE1: a reload in the middle of a run keeps following it, and the approval box comes back
  async reloadKeepsRun() {
    const w = await world([{ before: [init, result("Blocked", [denial("npm test")])] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Run the tests");
      await until("approval box", () => w.page.locator("#runApproval").isVisible());
      await w.writeMap("Changed by Claude"); // the watcher tells the page to reload
      await until("page reloaded", async () => (await w.page.title()).includes("Changed by Claude") || (await w.page.textContent("body"))!.includes("Changed by Claude"), 10000);
      await until("approval box again after the reload", () => w.page.locator("#runApproval").isVisible(), 10000);
      return "ok";
    } finally { await w.close(); }
  },
  // FE3: what was typed while a run went on survives the end of the run
  async typingSurvivesRun() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "first request");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.page.evaluate(() => { (document.getElementById("askText") as HTMLTextAreaElement).value = "the next request"; }); // the dock is hidden while a run goes on, so the box cannot be typed into
      await w.fake.release();
      await until("run finished", async () => (await w.page.textContent("#askMsg")) === "All done");
      const kept = await w.page.inputValue("#askText");
      if (kept !== "the next request") throw new Error(`typed text was lost: "${kept}"`);
      return "ok";
    } finally { await w.close(); }
  },
  // A run that is going on can be cancelled from the page, which shows the outcome and frees the box
  async cancelRun() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      if (await w.page.locator("#runCancel").isVisible()) throw new Error("Cancel is visible before any run");
      await sendRun(w, "a long request");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await until("Cancel button while running", () => w.page.locator("#runCancel").isVisible());
      await w.page.click("#runCancel");
      await until("cancelled outcome", async () => ((await w.page.textContent("#askMsg")) ?? "").includes("Cancelled by the designer."));
      await until("Cancel button hidden afterwards", async () => !(await w.page.locator("#runCancel").isVisible()));
      return "ok";
    } finally { await w.close(); }
  },
  // «Capture it now» asks Claude (the app's own worker when no session is open) to capture a new screen
  async captureNow() {
    const w = await world([{ before: [init], hold: true, after: [result("Captured")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await openPanel(w.page, "New screen");
      await until("capture button visible", () => w.page.locator("#nsCapture").isVisible());
      await w.page.fill("#nsTitle", "Order summary");
      await w.page.fill("#nsDescription", "https://example.test/summary");
      await w.page.click("#nsCapture");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.fake.release();
      await until("result shown", async () => (await w.page.textContent("#askMsg")) === "Captured");
      return "ok";
    } finally { await w.close(); }
  },
  // redesign 1: the header is one slim row and the map keeps the rest of the window
  async slimBarCanvasFirst() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const layout = await w.page.evaluate(() => {
        const header = document.querySelector("header")!;
        const inBar = ["chooseMap", "title", "legend", "q", "flowSel", "zout", "zlabel", "zin", "zfit", "changesBtn", "topMoreBtn"];
        const notInBar = ["ask", "newScreen", "designContract", "runEvents", "runApproval"];
        const view = document.getElementById("view")!.getBoundingClientRect();
        return {
          barHeight: header.getBoundingClientRect().height,
          missingFromBar: inBar.filter((id) => !header.contains(document.getElementById(id))),
          strayInBar: notInBar.filter((id) => header.contains(document.getElementById(id))),
          viewTop: view.top, viewBottom: view.bottom, viewHeight: view.height, windowHeight: innerHeight,
        };
      });
      if (layout.barHeight > 56) throw new Error(`the header is ${layout.barHeight}px tall, at most 56 allowed`);
      if (layout.missingFromBar.length) throw new Error(`not in the header: ${layout.missingFromBar.join(", ")}`);
      if (layout.strayInBar.length) throw new Error(`still in the header: ${layout.strayInBar.join(", ")}`);
      if (layout.viewTop > 56) throw new Error(`the map starts ${layout.viewTop}px from the top, at most 56 allowed`);
      if (Math.abs(layout.viewBottom - layout.windowHeight) > 1) throw new Error(`the map ends at ${layout.viewBottom}px, not at the bottom of the window (${layout.windowHeight}px)`);
      if (layout.viewHeight < 840) throw new Error(`the map is ${layout.viewHeight}px tall, at least 840 needed`);
      return "ok";
    } finally { await w.close(); }
  },
  // redesign 1: one dock at the bottom with three tabs; each tab shows only its own controls; Capture now posts like the old button
  async dockTabs() {
    const w = await world([{ before: [init], hold: true, after: [result("Captured")] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const dock = () => w.page.evaluate(() => {
        const ask = document.getElementById("ask")!;
        const box = ask.getBoundingClientRect();
        const nav = document.getElementById("nav")!;
        const drawerLeft = nav.hidden ? innerWidth : nav.getBoundingClientRect().left;
        return {
          position: getComputedStyle(ask).position, width: box.width, centre: box.left + box.width / 2, bottom: box.bottom,
          areaCentre: drawerLeft / 2, windowHeight: innerHeight,
          tabs: Array.from(ask.querySelectorAll('[role="tablist"] [role="tab"]')).map((t) => ({ name: t.textContent!.trim(), tag: t.tagName, selected: t.getAttribute("aria-selected") })),
          oldDisclosure: document.querySelector("details#newScreen, #newScreen > summary") !== null,
          attachLabel: (() => { const label = document.getElementById("askAttach")?.closest("label")?.getBoundingClientRect(); return label ? { width: label.width, height: label.height } : null; })(),
        };
      });
      const checkDock = (d: Awaited<ReturnType<typeof dock>>, where: string) => {
        if (!["fixed", "absolute"].includes(d.position)) throw new Error(`the dock is position:${d.position}, not fixed or absolute`);
        if (d.width > 800) throw new Error(`the dock is ${d.width}px wide, at most 800 allowed`);
        if (Math.abs(d.centre - d.areaCentre) > 24) throw new Error(`the dock is centred at ${d.centre}px, the area ${where} is centred at ${d.areaCentre}px`);
        if (d.windowHeight - d.bottom < 0 || d.windowHeight - d.bottom > 48) throw new Error(`the dock ends ${d.windowHeight - d.bottom}px from the bottom of the window, expected 0 to 48`);
      };
      if (await w.page.locator("#askPanel").isVisible()) throw new Error("the panel is open before anyone asked for it: the bar must be alone at the bottom");
      checkDock(await dock(), "of the window");
      await openPanel(w.page);
      const first = await dock();
      checkDock(first, "of the window");
      if (first.tabs.map((t) => t.name).join("|") !== "Change the map|New screen|Capture now") throw new Error(`tabs are: ${JSON.stringify(first.tabs)}`);
      if (first.tabs.some((t) => t.tag !== "BUTTON")) throw new Error("the tabs are not buttons");
      if (first.tabs.filter((t) => t.selected === "true").map((t) => t.name).join() !== "Change the map") throw new Error(`with screens the selected tab must be "Change the map": ${JSON.stringify(first.tabs)}`);
      if (first.oldDisclosure) throw new Error("the old <details id=newScreen> disclosure is still there");
      if (!first.attachLabel || first.attachLabel.width < 24 || first.attachLabel.height < 24) throw new Error(`the attach-comments label is ${JSON.stringify(first.attachLabel)}, at least 24x24 needed`);

      await w.page.evaluate(() => { location.hash = "#/s/a1-home"; });
      await until("drawer open", () => w.page.locator("#nav").isVisible());
      checkDock(await dock(), "left of the open drawer");

      const panes: Record<string, string[]> = {
        "Change the map": ["#askText", "#askSend", "#askAttach", "#askMsg"],
        "New screen": ["#nsTitle", "#nsDescription", "#nsAction", "#nsFromLabel", "#nsFrom", "#nsSend", "#nsCapture"],
        "Capture now": ["#capTitle", "#capNote", "#capSend"],
      };
      for (const name of Object.keys(panes)) {
        await w.page.click(tab(name));
        const seen = await visibility(w.page, Object.values(panes).flat());
        for (const [pane, controls] of Object.entries(panes)) {
          for (const sel of controls) {
            const want = pane === name ? "shown" : "hidden";
            if (seen[sel] === "missing") throw new Error(`${sel} does not exist`);
            if (seen[sel] !== want) throw new Error(`on the "${name}" tab ${sel} is ${seen[sel]}, expected ${want}`);
          }
        }
      }

      // Capture now: same route and body as the "Capture it now" button of the New screen pane
      const placeholder = (await w.page.getAttribute("#capNote", "placeholder")) ?? "";
      if (!/URL/.test(placeholder) || !/iOS simulator/.test(placeholder)) throw new Error(`the note placeholder does not say where the app is: "${placeholder}"`);
      if (((await w.page.textContent("#capSend")) ?? "").trim() !== "Capture it now") throw new Error("the submit button is not labelled \"Capture it now\"");
      const posted: { url?: string; body?: unknown } = {};
      await w.page.route("**/__flowmap-app/capture", async (route: Route) => { posted.body = JSON.parse(route.request().postData() ?? "null"); await route.continue(); });
      await w.page.fill("#capTitle", "Order summary");
      await w.page.fill("#capNote", "https://example.test/summary");
      await w.page.click("#capSend");
      await until("capture posted", async () => posted.body !== undefined);
      const body = posted.body as { title?: string; note?: string };
      if (body.title !== "Order summary" || body.note !== "https://example.test/summary") throw new Error(`the capture body is ${JSON.stringify(body)}`);
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.fake.release();
      await until("result shown", async () => (await w.page.textContent("#askMsg")) === "Captured");
      return "ok";
    } finally { await w.close(); }
  },
  // only one filled blue button at a time: Ask Claude is filled while the panel is closed, neutral while it shows another pane and pressed on its own pane
  async askOpenStates() {
    const w = await world([{ before: [init], after: [result("ok")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const look = () => w.page.evaluate(() => {
        const colour = (value: string) => { const probe = document.createElement("i"); probe.style.color = value; document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };
        const button = document.getElementById("askOpen")!, css = getComputedStyle(button);
        const box = css.boxShadow;
        return {
          filled: css.backgroundColor === colour("var(--accent)"), neutral: css.backgroundColor === colour("var(--panel2)"), pressed: css.backgroundColor === "rgba(140, 196, 238, 0.16)",
          textIsAccent: css.color === colour("var(--accent)"), textIsFg: css.color === colour("var(--fg)"),
          inset: box.includes("inset") && box.includes("rgba(140, 196, 238, 0.35)"), outerRing: box !== "none" && !box.includes("inset"),
          borderIsLine2: css.borderTopColor === colour("var(--line2)"), expanded: button.getAttribute("aria-expanded"), controls: button.getAttribute("aria-controls"),
        };
      });
      const check = async (state: string, want: "filled" | "neutral" | "pressed", expanded: string) => {
        await new Promise((r) => setTimeout(r, 300)); // the colours transition for 120ms
        const l = await look();
        const ok = want === "filled" ? l.filled && !l.outerRing
          : want === "neutral" ? l.neutral && l.textIsFg && l.borderIsLine2 && !l.outerRing && !l.inset
          : l.pressed && l.textIsAccent && l.inset && !l.outerRing;
        if (!ok || l.expanded !== expanded || l.controls !== "askPanel") throw new Error(`${state}: Ask Claude should be ${want} with aria-expanded=${expanded}, got ${JSON.stringify(l)}`);
      };
      for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 800 }]) {
        await w.page.setViewportSize(size);
        const at = `at ${size.width}px`;
        await check(`panel closed ${at}`, "filled", "false");
        await w.page.click("#askOpen");
        await check(`panel open on Change the map ${at}`, "pressed", "true");
        await w.page.click(tab("New screen"));
        await check(`panel open on New screen ${at}`, "neutral", "false");
        await w.page.click(tab("Capture now"));
        await check(`panel open on Capture now ${at}`, "neutral", "false");
        await w.page.click("#panelClose");
        await check(`panel closed again ${at}`, "filled", "false");
      }
      return "ok";
    } finally { await w.close(); }
  },
  // redesign 1: a run takes the dock's place with its own card; the session chip says in plain words how Claude is reached
  async runCardAndSessionChip() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    const socketPath = join(dirname(w.folder), "alive.sock");
    const live = createSocketServer();
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      const chip = async () => ({ text: ((await w.page.textContent("#askState")) ?? "").trim(), colour: rgb(await w.page.evaluate(() => getComputedStyle(document.querySelector("#askState .dot")!).backgroundColor)) });
      const reloadUntilChip = async (text: string) => { await w.page.reload(); await until(`chip "${text}"`, async () => (await chip()).text === text); return chip(); };

      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await until("chip", async () => (await chip()).text !== "");
      const unlinked = await chip();
      if (unlinked.text !== "Own Claude") throw new Error(`unlinked chip reads "${unlinked.text}"`);
      if (Math.max(...unlinked.colour) - Math.min(...unlinked.colour) > 30) throw new Error(`the unlinked chip is not grey: rgb(${unlinked.colour})`);

      // a run replaces the dock with the run card, which wraps the approval box and the cancel button
      await sendRun(w, "a long request");
      await until("run card", () => w.page.locator("#runCard").isVisible());
      await until("Cancel button while running", () => w.page.locator("#runCancel").isVisible());
      if (await w.page.locator("#ask").isVisible()) throw new Error("the dock is visible while a run is active");
      const owned = await w.page.evaluate(() => { const card = document.getElementById("runCard")!; return ["runEvents", "runApproval", "runCancel"].filter((id) => !card.contains(document.getElementById(id))); });
      if (owned.length) throw new Error(`not inside #runCard: ${owned.join(", ")}`);
      const cardBottom = await w.page.evaluate(() => innerHeight - document.getElementById("runCard")!.getBoundingClientRect().bottom);
      if (cardBottom < 0 || cardBottom > 48) throw new Error(`the run card ends ${cardBottom}px from the bottom of the window, expected 0 to 48`);
      await w.page.click("#runCancel");
      await until("run card hidden", async () => !(await w.page.locator("#runCard").isVisible()));
      await until("dock back", () => w.page.locator("#ask").isVisible());

      // linked and alive: green; linked but its socket is gone: amber
      await new Promise<void>((done) => live.listen(socketPath, done));
      await writeSession(join(dirname(w.folder), "data"), w.folder, { socket: socketPath, token: "FAKE" });
      const linked = await reloadUntilChip("Session linked");
      if (!(linked.colour[1] > linked.colour[0] + 40 && linked.colour[1] > linked.colour[2] + 20)) throw new Error(`the linked chip is not green: rgb(${linked.colour})`);
      await new Promise<void>((done) => live.close(() => done()));
      const gone = await reloadUntilChip("Session gone");
      if (!(gone.colour[0] > gone.colour[2] + 100 && gone.colour[0] > gone.colour[1] + 30)) throw new Error(`the gone chip is not amber: rgb(${gone.colour})`);
      return "ok";
    } finally { live.close(); await w.fake.release().catch(() => undefined); await w.close(); }
  },
  // A pasted image shows as a thumbnail that can be removed; other pastes are left alone
  async pasteImage() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await openPanel(w.page);
      const paste = (type: string) => w.page.evaluate(([mime, b64]: [string, string]) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], "pasted", { type: mime }));
        const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
        document.getElementById("askText")!.dispatchEvent(event);
        return event.defaultPrevented;
      }, [type, PNG.toString("base64")] as [string, string]);
      if (!(await paste("image/png"))) throw new Error("a pasted PNG was not taken");
      if (await paste("image/gif")) throw new Error("a pasted GIF must be left alone");
      await until("one thumbnail", async () => (await w.page.locator("#askImages .thumb").count()) === 1);
      await w.page.click("#askImages .thumb button");
      await until("thumbnail removed", async () => (await w.page.locator("#askImages .thumb").count()) === 0);
      await paste("image/png");
      await sendRun(w, "look at this");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.fake.release();
      await until("result and strip emptied", async () => (await w.page.textContent("#askMsg")) === "All done" && (await w.page.locator("#askImages .thumb").count()) === 0);
      return "ok";
    } finally { await w.close(); }
  },
  // FE7: when the app stops answering, the page says so instead of showing "Running…" forever
  async lostContact() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "go");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.page.route("**/__flowmap-app/runs/**", (route: Route) => route.abort());
      await until("lost-contact message", async () => /lost contact/i.test((await w.page.textContent("#askMsg")) ?? ""), 15000);
      return "ok";
    } finally { await w.close(); }
  },
  // FE2: a map change while the designer has a draft does not reload the page; a banner offers it instead
  async draftSurvivesChange() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await openPanel(w.page);
      await w.page.fill("#askText", "my unsent draft");
      await w.writeMap("Changed by Claude");
      await until("banner", () => w.page.locator("#mapChanged").isVisible(), 8000);
      if ((await w.page.inputValue("#askText")) !== "my unsent draft") throw new Error("the draft was lost");
      await w.page.click("#mapChangedReload");
      await until("page reloaded", async () => (await w.page.textContent("body"))!.includes("Changed by Claude"), 8000);
      return "ok";
    } finally { await w.close(); }
  },
  // FE2 (regression): without a draft the page still reloads by itself
  async noDraftReloads() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await w.writeMap("Changed by Claude");
      await until("page reloaded", async () => (await w.page.textContent("body"))!.includes("Changed by Claude"), 8000);
      return "ok";
    } finally { await w.close(); }
  },
  // FE8: the screen open in the detail stays highlighted on the map after a load
  async highlightAfterLoad() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/#/s/a1-home");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      await new Promise((r) => setTimeout(r, 2000));
      const n = await w.page.locator(".node.cur").count();
      if (n !== 1) throw new Error(`expected one highlighted node, found ${n}`);
      return "ok";
    } finally { await w.close(); }
  },
  // FE4: Re-capture names its target and is off when no screen is open
  async recaptureNamesTarget() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      if (!(await w.page.locator("#rcSend").isDisabled())) throw new Error("Re-capture is enabled with no screen open");
      await w.page.evaluate(() => { location.hash = "#/s/a1-home"; });
      await until("button names the screen", async () => /a1-home/.test((await w.page.getAttribute("#rcSend", "aria-label")) ?? ""));  // its visible label is the short "Re-capture"
      if (await w.page.locator("#rcSend").isDisabled()) throw new Error("Re-capture is disabled with a screen open");
      await w.page.click("#toMap");
      await until("disabled again after closing the detail", () => w.page.locator("#rcSend").isDisabled());
      return "ok";
    } finally { await w.close(); }
  },
  // the Send button waits while the app's own Claude runs
  async sendDisabledWhileRunning() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "go");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      if (!(await w.page.locator("#askSend").isDisabled())) throw new Error("Send is enabled during a run");
      await w.fake.release();
      await until("Send enabled again", async () => !(await w.page.locator("#askSend").isDisabled()));
      return "ok";
    } finally { await w.close(); }
  },
  // The start page: one search box over the list of every map, instead of a box to paste a folder path.
  // It also keeps FE5: the page labels its input, announces errors (role=alert) and reports a failing request.
  async chooserSearch() {
    const root = await mkdtemp(join(tmpdir(), "fe-choosesearch-"));
    const dataDir = join(root, "data");
    const folderOf = (name: string) => join(dataDir, "maps", name);
    const writeMap = async (folder: string, title: string, ageSeconds: number, pieces?: object) => {
      await mkdir(join(folder, "screens"), { recursive: true });
      await writeFile(join(folder, "screens", "a1-home.png"), PNG);
      await writeFile(join(folder, "map.json"), JSON.stringify({
        version: 1, title, platform: "web", entry: "a1-home", flows: [{ id: "main", title: "Main", color: "#5aa9e6" }],
        screens: [{ id: "a1-home", title: "a1-home", flow: "main", description: "", image: "screens/a1-home.png", width: 1, height: 1, status: "ok" }], edges: [], frontier: [] }));
      const files = ["map.json"];
      if (pieces) { await writeFile(join(folder, "pieces.json"), JSON.stringify({ title, ...pieces })); files.push("pieces.json"); }
      const at = Date.now() / 1000 - ageSeconds;
      for (const file of files) await utimes(join(folder, file), at, at);
    };
    const sessionFolder = join(folderOf("sessions"), "s1");
    await writeMap(sessionFolder, "Session notes", 10);
    await mkdir(join(dataDir, "live"), { recursive: true });
    await writeFile(join(dataDir, "live", "index.json"), JSON.stringify({ s1: { folder: sessionFolder, title: "Session notes", created: 1, last_seen: 1 } }));
    await writeMap(folderOf("billing"), "Billing architecture", 20, { nodes: [{ id: "gateway", title: "Gateway", summary: "Charges the invoice at close", tags: [] }] });
    await writeMap(folderOf("orders"), "Orders flow", 30);
    await writeMap(folderOf("shop"), "Shop flow", 40);

    const server = await createServer({ port: 0, dataDir });
    const base = `http://127.0.0.1:${server.port}`;
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const problems: string[] = [];
      const rows = () => page.evaluate(() => Array.from(document.querySelectorAll("#maps [data-path]")).map((row) => ({ path: (row as HTMLElement).dataset.path ?? "", text: row.textContent ?? "" })));
      const titles = async () => (await rows()).map(({ text }) => ["Session notes", "Billing architecture", "Orders flow", "Shop flow"].find((title) => text.includes(title)) ?? text);
      const opened = () => page.evaluate(() => location.pathname === "/" && !document.getElementById("choose-dialog"));
      const mapsOpen = async () => (await fetch(base + "/__flowmap-app/session")).status !== 404;

      await page.goto(`${base}/choose`);
      if ((await page.evaluate(() => document.activeElement?.id)) !== "map-search") problems.push("the search box does not have the focus when the page loads");
      if (!(await page.getAttribute("#map-search", "aria-label"))) problems.push("the search box has no aria-label");
      if ((await page.getAttribute("#open-error", "role")) !== "alert") problems.push("the error has no role=alert");
      if ((await page.evaluate(() => document.querySelectorAll("input").length)) !== 1 || (await page.locator("#typed-path").count()) !== 0) problems.push("the page still has a box to paste a folder path");
      if (!(await page.locator("#choose-dialog").isVisible())) problems.push("the Choose folder… button is missing");

      const all = await rows();
      const order = JSON.stringify(await titles());
      if (order !== JSON.stringify(["Session notes", "Billing architecture", "Orders flow", "Shop flow"])) problems.push(`the blank list is ${order}, expected every map, newest first`);
      const labelOf = (row: { path: string; text: string } | undefined, title: string) => (row?.text ?? "").replace(title, "").replace(row?.path ?? "", "");
      if (!/session/i.test(labelOf(all[0], "Session notes"))) problems.push("the session map is not labeled as a session");
      if (!/pieces/i.test(labelOf(all[1], "Billing architecture"))) problems.push("the pieces map is not labeled pieces");
      if (!/screens/i.test(labelOf(all[3], "Shop flow"))) problems.push("the screens map is not labeled screens");

      await page.fill("#map-search", "gateway");
      await until("only the map with the gateway", async () => (await titles()).join() === "Billing architecture");
      const hit = labelOf((await rows())[0], "Billing architecture");
      if (!/node/i.test(hit) || !hit.includes("Gateway")) problems.push(`the match shows ${JSON.stringify(hit)}, expected the field "node" and a snippet with "Gateway"`);

      // a slow answer for an old query must not replace the list of the newer one
      await page.route("**/__flowmap-app/maps**", async (route: Route) => {
        if (route.request().url().includes("q=slow")) await new Promise((done) => setTimeout(done, 1200));
        await route.continue();
      });
      await page.fill("#map-search", "slow");
      await new Promise((done) => setTimeout(done, 400));
      await page.fill("#map-search", "shop");
      await until("only the shop map", async () => (await titles()).join() === "Shop flow");
      await new Promise((done) => setTimeout(done, 1500));
      if ((await titles()).join() !== "Shop flow") problems.push(`a late answer for an old query changed the list to ${JSON.stringify(await titles())}`);
      await page.unroute("**/__flowmap-app/maps**");

      await page.fill("#map-search", "zzzz");
      await until("the empty message", async () => /no maps match/i.test((await page.textContent("#maps")) ?? ""));
      if ((await rows()).length) problems.push("rows are listed for a query that matches nothing");
      await page.fill("#map-search", "");
      await until("every map again", async () => (await rows()).length === 4);

      await page.fill("#map-search", "shop");
      await until("only the shop map", async () => (await titles()).join() === "Shop flow");
      await page.route("**/__flowmap-app/open", (route: Route) => route.abort());
      await page.click("#maps [data-path]");
      await until("error shown", async () => ((await page.textContent("#open-error")) ?? "").length > 0, 5000);
      await page.unroute("**/__flowmap-app/open");
      if (await mapsOpen()) problems.push("a map is open although the open request failed");

      await page.click("#maps [data-path]");
      await until("the map opened by a click", opened);
      if (!(await page.textContent("body"))?.includes("Shop flow")) problems.push("the click did not open the Shop flow map");

      await page.goto(`${base}/choose`);
      await page.fill("#map-search", "orders");
      await until("only the orders map", async () => (await titles()).join() === "Orders flow");
      await page.keyboard.press("Enter");
      await until("the map opened by Enter", opened);
      if (!(await page.textContent("body"))?.includes("Orders flow")) problems.push("Enter did not open the first result");

      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The chooser looks like the viewer: dark tokens, 32 px controls, cards for the working map and the recents, visible focus, readable text
  async chooserLook() {
    const root = await mkdtemp(join(tmpdir(), "fe-chooselook-"));
    const dataDir = join(root, "data");
    const recent = join(root, "recent-map");
    await mkdir(join(recent, "screens"), { recursive: true });
    await writeFile(join(recent, "screens", "a1-home.png"), PNG);
    await writeFile(join(recent, "map.json"), JSON.stringify({
      version: 1, title: "Recent map", platform: "web", entry: "a1-home", flows: [{ id: "main", title: "Main", color: "#5aa9e6" }],
      screens: [{ id: "a1-home", title: "a1-home", flow: "main", description: "", image: "screens/a1-home.png", width: 1, height: 1, status: "ok" }], edges: [], frontier: [] }));
    const server = await createServer({ port: 0, dataDir });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");  // creates the scratch map
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: recent }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(base + "/choose");
      const problems: string[] = [];
      const expectEqual = (what: string, actual: unknown, expected: unknown) => { if (actual !== expected) problems.push(`${what} is ${actual}, expected ${expected}`); };
      const styles = (selector: string) => page.evaluate((sel: string) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const css = getComputedStyle(el);
        return { height: el.getBoundingClientRect().height, background: css.backgroundColor, color: css.color, border: css.borderTopColor, borderWidth: css.borderTopWidth, radius: css.borderTopLeftRadius };
      }, selector);

      const body = await styles("body");
      expectEqual("the page background", body?.background, "rgb(11, 13, 16)");
      expectEqual("the text colour", body?.color, "rgb(238, 241, 244)");
      expectEqual("the heading", (await page.textContent("h1"))?.trim(), "Open a map");

      for (const [name, selector] of [["Choose folder…", "#choose-dialog"], ["the search input", "#map-search"]] as const) {
        const control = await styles(selector);
        if (!control) { problems.push(`${name} is missing`); continue; }
        if (Math.abs(control.height - 32) > 0.5) problems.push(`${name} is ${control.height}px tall, expected 32`);
        expectEqual(`the radius of ${name}`, control.radius, "8px");
        if (selector === "#choose-dialog") {
          expectEqual("the background of Choose folder…", control.background, "rgb(24, 30, 37)");
          expectEqual("the border of Choose folder…", control.border, "rgb(51, 61, 73)");
        } else expectEqual("the border of the search input", control.border, "rgb(51, 61, 73)");
      }

      const cards = await page.evaluate(() => Array.from(document.querySelectorAll("button[data-path]")).map((card, index) => {
        const css = getComputedStyle(card);
        const inside = (text: string) => Array.from(card.querySelectorAll("*")).find((el) => el.children.length === 0 && el.textContent?.trim() === text);
        const title = inside(index === 0 ? "Untitled" : "Recent map");
        const path = inside((card as HTMLElement).dataset.path ?? "");
        return {
          label: card.textContent ?? "", height: card.getBoundingClientRect().height, background: css.backgroundColor, border: css.borderTopColor, radius: css.borderTopLeftRadius,
          titleColor: title ? getComputedStyle(title).color : "missing", pathColor: path ? getComputedStyle(path).color : "missing", pathFont: path ? getComputedStyle(path).fontFamily : "missing",
        };
      }));
      expectEqual("the number of cards (working map + one recent)", cards.length, 2);
      if (cards[0] && !cards[0].label.includes("Working map")) problems.push(`the first card is not the Working map: "${cards[0].label}"`);
      for (const card of cards) {
        if (card.height < 56) problems.push(`a card is ${card.height}px tall, expected at least 56`);
        expectEqual("the card background", card.background, "rgb(18, 22, 27)");
        expectEqual("the card border", card.border, "rgb(37, 44, 53)");
        expectEqual("the card radius", card.radius, "12px");
        expectEqual("the card title colour", card.titleColor, "rgb(238, 241, 244)");
        expectEqual("the card path colour", card.pathColor, "rgb(154, 165, 177)");
        if (!/mono|menlo|courier/i.test(card.pathFont)) problems.push(`the card path font is ${card.pathFont}, expected a monospace`);
      }
      if (cards.length) {
        await page.hover("button[data-path]");
        await new Promise((r) => setTimeout(r, 300));
        expectEqual("the border of a hovered card", (await styles("button[data-path]"))?.border, "rgb(140, 196, 238)");
      }

      // Tab through every control: each one shows a 2 px accent outline (the search box has the focus on load, so it is the first one checked)
      const focusable = await page.evaluate(() => document.querySelectorAll("button, input, a[href]").length);
      for (let i = 0; i < focusable; i++) {
        if (i > 0) await page.keyboard.press("Tab");
        const ring = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          const css = getComputedStyle(el);
          return { what: el.id || el.className || el.tagName, style: css.outlineStyle, width: css.outlineWidth, color: css.outlineColor };
        });
        if (ring.style === "none" || ring.width !== "2px" || ring.color !== "rgb(140, 196, 238)") problems.push(`focus ring of ${ring.what} is ${ring.style} ${ring.width} ${ring.color}, expected 2px accent`);
      }

      const lowContrast = await page.evaluate(() => {
        const parse = (css: string) => (css.match(/[\d.]+/g) ?? []).map(Number);
        const luminance = ([r, g, b]: number[]) => [r, g, b].map((v) => { const c = v! / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
        const backgroundOf = (el: Element): number[] => {
          for (let node: Element | null = el; node; node = node.parentElement) {
            const [r, g, b, a = 1] = parse(getComputedStyle(node).backgroundColor);
            if (a > 0) return [r!, g!, b!];
          }
          return [255, 255, 255];
        };
        const found: string[] = [];
        for (const el of Array.from(document.body.querySelectorAll("*"))) {
          if (["SCRIPT", "STYLE"].includes(el.tagName)) continue;
          const text = Array.from(el.childNodes).filter((node) => node.nodeType === 3).map((node) => node.textContent?.trim()).join("");
          if (!text) continue;
          const fg = luminance(parse(getComputedStyle(el).color));
          const bg = luminance(backgroundOf(el));
          const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          if (ratio < 4.5) found.push(`"${text.slice(0, 30)}" ${ratio.toFixed(2)}:1`);
        }
        return found;
      });
      if (lowContrast.length) problems.push(`text below 4.5:1: ${lowContrast.join(", ")}`);

      if (problems.length) throw new Error(problems.join("; "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // FE1 (review 2): after giving up, the approval box is gone too
  async approvalHiddenOnLostContact() {
    const w = await world([{ before: [init, result("Blocked", [denial("npm test")])] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Run the tests");
      await until("approval box", () => w.page.locator("#runApproval").isVisible());
      await w.page.route("**/__flowmap-app/runs/**", (route: Route) => route.abort());
      await until("lost contact", async () => /lost contact/i.test((await w.page.textContent("#askMsg")) ?? ""), 15000);
      if (await w.page.locator("#runApproval").isVisible()) throw new Error("approval box still visible after giving up");
      return "ok";
    } finally { await w.close(); }
  },
  // FE2 (review 2): a failed re-capture click does not make the followed request's text a draft
  async failedRecaptureKeepsSent() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Make it blue");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.page.evaluate(() => { location.hash = "#/s/a1-home"; });
      await until("re-capture enabled", async () => !(await w.page.locator("#rcSend").isDisabled()));
      await w.page.evaluate(() => (document.getElementById("rcSend") as HTMLButtonElement).click()); // opens the note field
      await w.page.evaluate(() => (document.getElementById("rcGo") as HTMLButtonElement).click()); // 409: a run is already in progress
      await until("busy message", async () => /already in progress/i.test((await w.page.textContent("#askMsg")) ?? ""));
      await w.writeMap("Changed by Claude");
      await until("page reloaded by itself", async () => (await w.page.textContent("body"))!.includes("Changed by Claude"), 8000);
      if (await w.page.locator("#mapChanged").isVisible().catch(() => false)) throw new Error("banner shown instead of reloading");
      return "ok";
    } finally { await w.close(); }
  },
  // the dock keeps what was sent from it: the list is inside the dock panel, newest first, and survives a reload
  async dockListsSentRequests() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    const sessionDir = await mkdtemp(join("/tmp", "fm-"));
    const listener = createSocketServer((connection) => connection.on("data", () => {}));
    await new Promise<void>((done) => listener.listen(join(sessionDir, "live.sock"), done));
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const send = async (text: string, answer: RegExp) => {
        await openPanel(w.page);
        await w.page.fill("#askText", text);
        await w.page.click("#askSend");
        await until(`the answer to "${text}"`, async () => answer.test((await w.page.textContent("#askMsg")) ?? ""));
      };
      const reload = async (chip: string) => {
        await w.page.reload();
        await until(`chip ${chip}`, async () => ((await w.page.textContent("#askStateText")) ?? "").trim() === chip);
      };

      await send("Make it blue", /Running/);  // no session is linked: the own Claude takes it
      await w.fake.release();
      await until("the run is over", async () => (await w.page.textContent("#askMsg")) === "All done");
      await writeSession(w.dataDir, w.folder, { socket: join(sessionDir, "live.sock"), token: "FAKE" });
      await reload("Session linked");
      await send("Move the logo", /Sent to the linked session/);
      await new Promise<void>((done) => listener.close(() => done()));  // the session goes away while the page still shows it linked
      await send("Add a footer", /closed/);

      const rows = () => w.page.evaluate(() => [...document.querySelectorAll("#askPanel .pickRow")].map((row) => ({ text: row.textContent ?? "", hasTime: row.querySelector("time[datetime]") !== null })));
      const check = async (when: string) => {
        await openPanel(w.page);
        await until(`${when}: 3 requests listed`, async () => (await rows()).length === 3, 5000);
        const [newest, middle, oldest] = await rows();
        const expectations: [string, { text: string; hasTime: boolean }, string[]][] = [
          ["newest", newest, ["Add a footer", "Change the map", "Linked session", "Failed", "closed"]],
          ["middle", middle, ["Move the logo", "Change the map", "Linked session", "Sent"]],
          ["oldest", oldest, ["Make it blue", "Change the map", "Own Claude", "Started"]],
        ];
        for (const [which, row, parts] of expectations) {
          for (const part of parts) if (!row.text.includes(part)) throw new Error(`${when}: the ${which} row lacks "${part}": "${row.text}"`);
          if (!row.hasTime) throw new Error(`${when}: the ${which} row has no <time datetime>`);
        }
      };
      await check("after sending");
      await reload("Session gone");
      await check("after a reload");
      return "ok";
    } finally { listener.close(); await rm(sessionDir, { recursive: true, force: true }); await w.close(); }
  },
  // FE3 (review 2): an open group form with a name typed is a draft
  async groupNameIsDraft() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await w.page.evaluate(() => { const f = document.getElementById("groupForm") as HTMLElement; f.hidden = false; (document.getElementById("groupName") as HTMLInputElement).value = "My group"; });
      await w.writeMap("Changed by Claude");
      await until("banner", () => w.page.locator("#mapChanged").isVisible(), 8000);
      return "ok";
    } finally { await w.close(); }
  },
  // FE5 (review 2): a run that ended before the reloaded page re-attached still shows its result
  async resultAfterReload() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "go");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.page.route("**/__flowmap-app/runs/**", (route: Route) => route.abort()); // the page cannot see the end
      await w.fake.release();
      await until("run over on the server", async () => (await fetch(w.base + "/__flowmap-app/runs/current")).status === 404, 10000);
      await w.page.unroute("**/__flowmap-app/runs/**");
      await w.page.reload();
      await until("result shown after the reload", async () => (await w.page.textContent("#askMsg")) === "All done", 8000);
      return "ok";
    } finally { await w.close(); }
  },
  // polling never has two requests for the same run in flight, even when the app answers slowly
  async pollNeverOverlaps() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "go");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      let inFlight = 0, most = 0;
      await w.page.route("**/__flowmap-app/runs/*", async (route: Route) => {
        inFlight++; most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 3500));
        inFlight--; await route.continue();
      });
      await new Promise((r) => setTimeout(r, 9000));
      if (most > 1) throw new Error(`${most} polls were in flight at once`);
      await w.page.unroute("**/__flowmap-app/runs/*");
      return "ok";
    } finally { await w.close(); }
  },
  // a screen can be picked for a group from the keyboard: Space toggles, and the state is announced
  async keyboardPicksScreens() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      await until("annotations loaded", async () => (await w.page.evaluate(() => document.body.innerText.length)) > 0);
      await new Promise((r) => setTimeout(r, 1500));
      await w.page.locator(".node").first().focus();
      await w.page.keyboard.press("Space");
      await until("picked", async () => (await w.page.locator(".node.picked").count()) === 1, 4000);
      if ((await w.page.locator('.node[aria-pressed="true"]').count()) !== 1) throw new Error("picked node is not aria-pressed");
      if (await w.page.locator("#nav").isVisible()) throw new Error("Space opened the detail instead of picking");
      await w.page.keyboard.press("Space");
      await until("unpicked", async () => (await w.page.locator(".node.picked").count()) === 0, 4000);
      return "ok";
    } finally { await w.close(); }
  },
  // the route to the open screen can be exported as a video from the detail
  async exportsRouteVideo() {
    const w = await world([{ before: [init] }]);
    try {
      // two screens joined by an edge, so there is a route from the entry to the second one
      await w.page.close();
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next", image: "screens/a1-home.png" });
      map.edges = [{ from: "a1-home", to: "a2-next", action: "tap", at: { x: 0, y: 0, w: 1, h: 1 } }];
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await new Promise((r) => setTimeout(r, 500));
      const page = await w.browser.newPage();
      await page.goto(w.base + "/#/s/a2-next");
      await until("menu button", () => page.locator("#moreBtn").isVisible());
      await openMenu(page);
      await until("export button", () => page.locator("#exportRoute").isVisible());
      await page.click("#exportRoute");
      await until("saved message", async () => /Saved: .*route-a1-home-to-a2-next\.mp4/.test((await page.textContent("#exportMsg")) ?? ""), 60000);
      await until("copy button", () => page.locator("#exportCopy").isVisible());
      return "ok";
    } finally { await w.close(); }
  },
  // the export button belongs to a screen other than the entry, and its message belongs to the screen it was started for
  async exportButtonAndMessage() {
    const w = await world([{ before: [init] }]);
    try {
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next", image: "screens/a1-home.png" });
      map.edges = [{ from: "a1-home", to: "a2-next", action: "tap", at: { x: 0, y: 0, w: 1, h: 1 } }];
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await new Promise((r) => setTimeout(r, 500));
      const page = await w.browser.newPage();
      await page.goto(w.base + "/#/s/a1-home");
      await until("export button present", async () => (await page.locator("#exportRoute").count()) === 1);
      await new Promise((r) => setTimeout(r, 800));
      if (!(await page.locator("#exportRoute").isDisabled())) throw new Error("export is enabled on the entry screen");
      await page.evaluate(() => { location.hash = "#/s/a2-next"; });
      await until("export enabled on another screen", async () => !(await page.locator("#exportRoute").isDisabled()));
      await page.route("**/__flowmap-app/export-route", async (route: Route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
      await openMenu(page);
      await page.click("#exportRoute");
      await page.evaluate(() => { location.hash = "#/s/a1-home"; }); // leave the screen while it renders
      await new Promise((r) => setTimeout(r, 400));
      const progress = (await page.textContent("#exportMsg")) ?? "";
      if (progress.trim() !== "") throw new Error(`the progress text of another screen is shown: "${progress}"`);
      await new Promise((r) => setTimeout(r, 5600));
      const text = (await page.textContent("#exportMsg")) ?? "";
      if (/Saved/.test(text)) throw new Error(`the message of another screen is shown: "${text}"`);
      return "ok";
    } finally { await w.close(); }
  },
  // an empty map says what to do and where it lives, and its "New screen" section is open and ready to use
  async emptyMapStart() {
    const { page, base, folder, close } = await emptyWorld();
    try {
      await page.goto(base + "/");
      await until("empty state shown", () => page.locator("#empty").isVisible());
      const text = (await page.textContent("#empty")) ?? "";
      if (!text.includes("Describe the first screen below, or start from an example.")) throw new Error(`the empty state does not tell what to do: "${text}"`);
      const real = await realpath(folder);
      if (!text.includes(real)) throw new Error(`the empty state does not show the map folder ${real}: "${text}"`);
      if ((await page.locator('#empty button[aria-label="Copy the folder path"]').count()) !== 1) throw new Error("the empty state has no Copy button named \"Copy the folder path\"");
      if ((await page.getAttribute(tab("New screen"), "aria-selected")) !== "true") throw new Error("the New screen tab is not selected on an empty map");
      if (!(await page.locator("#nsTitle").isVisible()) || (await page.locator("#nsTitle").isDisabled())) throw new Error("the title field is not usable");
      if (await page.locator("#nsSend").isDisabled()) throw new Error("Ask for the screen is disabled with no screen selected");
      return "ok";
    } finally { await close(); }
  },
  // redesign 2: an empty map opens a starter card with examples that fill the New screen form
  async emptyStarter() {
    const e = await emptyWorld();
    try {
      await e.page.setViewportSize({ width: 1440, height: 900 });
      await e.page.goto(e.base + "/");
      await until("empty state shown", () => e.page.locator("#empty").isVisible());
      await until("dock shown", () => e.page.locator("#ask").isVisible());
      const geo = await e.page.evaluate(() => {
        const box = (id: string) => document.getElementById(id)!.getBoundingClientRect();
        const empty = box("empty"), view = box("view"), dock = box("ask");
        const link = Array.from(document.querySelectorAll("#empty a")).find((a) => a.textContent!.trim() === "Open another map…");
        return {
          width: empty.width, top: empty.top, bottom: empty.bottom, centreOffset: Math.abs(empty.left + empty.width / 2 - (view.left + view.width / 2)), dockTop: dock.top,
          heading: Array.from(document.querySelectorAll("#empty h1, #empty h2, #empty h3")).map((h) => h.textContent!.trim()),
          code: document.querySelector("#empty code")?.textContent ?? null,
          codeTitle: document.querySelector<HTMLElement>("#empty code")?.title ?? null,
          codeWidth: document.querySelector("#empty code")?.getBoundingClientRect().width ?? 0,
          codeOverflow: getComputedStyle(document.querySelector("#empty code")!).textOverflow,
          footer: document.querySelector("#empty .where")?.textContent ?? null,
          separatorHidden: document.querySelector("#empty .where span[aria-hidden]")?.getAttribute("aria-hidden") ?? null,
          paragraphs: Array.from(document.querySelectorAll("#empty p")).map((p) => p.textContent ?? ""),
          link: link ? { path: new URL((link as HTMLAnchorElement).href).pathname, height: link.getBoundingClientRect().height } : null,
        };
      });
      if (geo.centreOffset > 48) throw new Error(`the starter is ${geo.centreOffset}px off the horizontal centre of the canvas, at most 48 allowed`);
      if (geo.width > 800) throw new Error(`the starter is ${geo.width}px wide: it should be a card, at most 800 allowed`);
      if (geo.top < 48 || geo.bottom > geo.dockTop) throw new Error(`the starter spans ${geo.top}..${geo.bottom}px, it must sit below the bar (48) and above the dock (${geo.dockTop})`);
      if (!geo.heading.includes("Start your map")) throw new Error(`no heading "Start your map" in the empty state: ${JSON.stringify(geo.heading)}`);
      const real = await realpath(e.folder);
      if (geo.code !== real) throw new Error(`the folder path in <code> is ${JSON.stringify(geo.code)}, expected ${real}`);
      if ((await e.page.locator('#empty button[aria-label="Copy the folder path"]').count()) !== 1) throw new Error("the Copy button is gone");
      if (!geo.link || geo.link.path !== "/choose" || geo.link.height < 32) throw new Error(`"Open another map…" link is ${JSON.stringify(geo.link)}, expected /choose and at least 32px tall`);
      if (geo.codeTitle !== real) throw new Error(`the title of the folder path is ${JSON.stringify(geo.codeTitle)}, expected the full path ${real}`);
      if (geo.codeWidth > 262) throw new Error(`the folder path is ${geo.codeWidth}px wide, at most 260 allowed (it truncates with an ellipsis)`);
      if (geo.codeOverflow !== "ellipsis") throw new Error(`the folder path overflows as ${JSON.stringify(geo.codeOverflow)}, expected an ellipsis`);
      if (geo.footer !== "Saved in" + real + "Copy·Open another map…") throw new Error(`the footer row reads ${JSON.stringify(geo.footer)}`);
      if (geo.separatorHidden !== "true") throw new Error("the separator of the footer row is not aria-hidden");
      if (geo.paragraphs.some((t) => /no screens yet/i.test(t))) throw new Error("the old empty-state sentence is still there");

      const titles: string[] = [];
      for (const example of ["Sign in screen", "Home dashboard", "Welcome / onboarding"]) {
        await e.page.click(tab("Change the map"));
        await e.page.click(`#empty button:has-text("${example}")`);
        const title = await e.page.inputValue("#nsTitle");
        if (!title || !(await e.page.inputValue("#nsDescription"))) throw new Error(`"${example}" left the title or the description empty`);
        titles.push(title);
        if ((await e.page.getAttribute(tab("New screen"), "aria-selected")) !== "true") throw new Error(`"${example}" did not select the New screen tab`);
        const focused = await e.page.evaluate(() => document.activeElement?.id);
        if (focused !== "nsDescription") throw new Error(`after "${example}" the focus is on #${focused}, expected #nsDescription`);
      }
      if (new Set(titles).size !== 3) throw new Error(`the three examples fill the same title: ${JSON.stringify(titles)}`);

      // on a phone the open panel covers the lower half: the footer row (path, Copy, Open another map) must stay above it
      await e.page.setViewportSize({ width: 390, height: 800 });
      const phone = await e.page.evaluate(() => ({ footerBottom: document.querySelector("#empty .where")!.getBoundingClientRect().bottom, panelTop: document.getElementById("askPanel")!.getBoundingClientRect().top }));
      if (phone.footerBottom > phone.panelTop) throw new Error(`at 390px the footer row ends at ${phone.footerBottom}px, under the panel that starts at ${phone.panelTop}px`);
      await e.page.setViewportSize({ width: 1440, height: 900 });

      const w = await world([{ before: [init] }]);
      try {
        await w.page.goto(w.base + "/");
        await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
        if (await w.page.locator("#empty").isVisible()) throw new Error("the starter is visible on a map with screens");
      } finally { await w.close(); }
      return "ok";
    } finally { await e.close(); }
  },
  // redesign 2: a failed run stays on its card with the error; Try again re-sends the same request, Dismiss brings the dock back
  async tryAgain() {
    const failure = { type: "result", subtype: "error_during_execution", is_error: true, result: "Claude could not finish", session_id: SESSION_ID };
    const w = await world([{ before: [init], hold: true, after: [failure] }, { before: [init], hold: true, after: [failure] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      const posts: { path: string; body: string | null }[] = [];
      await w.page.route("**/__flowmap-app/request", async (route: Route) => { posts.push({ path: new URL(route.request().url()).pathname, body: route.request().postData() }); await route.continue(); });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const card = () => w.page.evaluate(() => {
        const el = document.getElementById("runCard")!;
        return { visible: el.checkVisibility(), failed: el.classList.contains("fail") || el.dataset.state === "failed", text: el.textContent ?? "" };
      });
      const failedCard = async () => { const c = await card(); return c.visible && c.failed; };
      await sendRun(w, "Make it blue");
      await until("Running…", async () => (await w.page.textContent("#askMsg")) === "Running…");
      await w.fake.release();
      await until("failed card", failedCard);
      const failed = await card();
      if (!failed.text.includes("Claude could not finish")) throw new Error(`the failed card does not show the error: "${failed.text}"`);
      if ((await w.page.textContent("#runRetry"))?.trim() !== "Try again") throw new Error("no #runRetry button labelled \"Try again\"");
      if ((await w.page.textContent("#runDismiss"))?.trim() !== "Dismiss") throw new Error("no #runDismiss button labelled \"Dismiss\"");
      if (await w.page.locator("#ask").isVisible()) throw new Error("the dock is visible while the failed card waits for an answer");

      // the retry sends what failed, not what the box says now
      await w.page.evaluate(() => { (document.getElementById("askText") as HTMLTextAreaElement).value = "something else"; });
      await w.page.click("#runRetry");
      await until("second request posted", async () => posts.length === 2);
      if (posts[0].path !== "/__flowmap-app/request" || !posts[0].body?.includes("Make it blue")) throw new Error(`the first request is ${JSON.stringify(posts[0])}`);
      if (posts[1].path !== posts[0].path || posts[1].body !== posts[0].body) throw new Error(`the retry sent ${JSON.stringify(posts[1])}, not the request that failed ${JSON.stringify(posts[0])}`);
      await until("card back to running", async () => { const c = await card(); return c.visible && !c.failed; });
      if (await w.page.locator("#runRetry").isVisible()) throw new Error("Try again is still visible while the run goes on");

      await w.fake.release();
      await until("failed card again", failedCard);
      await w.page.click("#runDismiss");
      await until("card hidden", async () => !(await card()).visible);
      await until("dock back", () => w.page.locator("#ask").isVisible());
      return "ok";
    } finally { await w.close(); }
  },
  // redesign 2: a + button picks images into the same pending strip as paste, and the comments checkbox says how many comments it attaches
  async attachButtonAndCount() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const label = async () => ((await w.page.evaluate(() => document.getElementById("askAttach")!.closest("label")!.textContent)) ?? "").trim();
      if ((await label()) !== "Attach my comments (0)") throw new Error(`the label reads "${await label()}" with no comments, expected "Attach my comments (0)"`);
      await mkdir(join(w.folder, "temp"), { recursive: true });
      const comment = (n: number) => ({ id: `a1-home-0${n}`, screen: "a1-home", rect: { x: 0, y: 0, w: 1, h: 1 }, comment: `Comment ${n}`, crop: `temp/a1-home-0${n}.png`, fingerprint: "f", at: "2026-11-07T00:00:00+00:00" });
      await writeFile(join(w.folder, "temp", "annotations.json"), JSON.stringify({ version: 1, seq: { "a1-home": 2 }, annotations: [comment(1), comment(2)] }));
      await w.page.reload();
      await until("label counts the saved comments", async () => (await label()) === "Attach my comments (2)");

      await openPanel(w.page);
      const button = await w.page.evaluate(() => {
        const b = document.getElementById("askAttachBtn"), input = document.getElementById("askFile") as HTMLInputElement | null;
        const box = b?.getBoundingClientRect();
        return { label: b?.getAttribute("aria-label") ?? null, width: box?.width ?? 0, height: box?.height ?? 0, inForm: Boolean(b?.closest("#askForm")), type: input?.type ?? null, accept: input?.accept ?? null, hidden: input?.hidden ?? null };
      });
      if (button.label !== "Attach an image" || button.width < 32 || button.height < 32 || !button.inForm) throw new Error(`#askAttachBtn is ${JSON.stringify(button)}, expected an "Attach an image" button of at least 32x32 in the Change pane`);
      if (button.type !== "file" || button.accept !== "image/png,image/jpeg" || button.hidden !== true) throw new Error(`#askFile is ${JSON.stringify(button)}, expected a hidden file input accepting image/png,image/jpeg`);
      await w.page.evaluate(() => { (window as unknown as { pickerOpened: boolean }).pickerOpened = false; document.getElementById("askFile")!.addEventListener("click", (ev) => { ev.preventDefault(); (window as unknown as { pickerOpened: boolean }).pickerOpened = true; }); });
      await w.page.click("#askAttachBtn");
      if (!(await w.page.evaluate(() => (window as unknown as { pickerOpened: boolean }).pickerOpened))) throw new Error("clicking #askAttachBtn did not open the file picker");

      const png = (name: string, size = PNG.length) => ({ name, mimeType: "image/png", buffer: size === PNG.length ? PNG : Buffer.concat([PNG, Buffer.alloc(size - PNG.length)]) });
      const thumbs = () => w.page.locator("#askImages .thumb").count();
      await w.page.setInputFiles("#askFile", [png("one.png")]);
      await until("one thumbnail", async () => (await thumbs()) === 1);
      const remove = await w.page.evaluate(() => { const box = document.querySelector("#askImages .thumb button")!.getBoundingClientRect(); return { width: box.width, height: box.height }; });
      if (remove.width < 24 || remove.height < 24) throw new Error(`the remove button of a thumbnail is ${remove.width}x${remove.height}, at least 24x24 needed`);
      await w.page.setInputFiles("#askFile", [{ name: "anim.gif", mimeType: "image/gif", buffer: PNG }]);
      await new Promise((r) => setTimeout(r, 500));
      if ((await thumbs()) !== 1) throw new Error("a GIF from the picker was taken");
      await w.page.setInputFiles("#askFile", [png("big.png", 5 * 1024 * 1024 + 1)]);
      await until("over 5 MB message", async () => (await w.page.textContent("#askMsg")) === "That image is over 5 MB.");
      if ((await thumbs()) !== 1) throw new Error("an image over 5 MB was taken");
      await w.page.setInputFiles("#askFile", [png("two.png"), png("three.png"), png("four.png")]);
      await until("at most 3 message", async () => (await w.page.textContent("#askMsg")) === "At most 3 images per request.");
      if ((await thumbs()) !== 3) throw new Error(`${await thumbs()} thumbnails after picking past the limit, expected 3`);

      // the picked images travel with the request like pasted ones
      let sent: { images?: unknown[] } = {};
      await w.page.route("**/__flowmap-app/request", async (route: Route) => { sent = JSON.parse(route.request().postData() ?? "{}"); await route.continue(); });
      await sendRun(w, "look at these");
      await until("request posted", async () => sent.images !== undefined);
      if (sent.images!.length !== 3) throw new Error(`the request carried ${sent.images!.length} images, expected 3`);
      return "ok";
    } finally { await w.close(); }
  },
  // redesign 2: the drawer is a 400 px column under the bar, with eyebrow section titles over flat sections and one row of 32 px tools under the capture
  async drawerLayout() {
    const w = await world([{ before: [init] }]);
    try {
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next", image: "screens/a1-home.png" });
      map.edges = [{ from: "a1-home", to: "a2-next", action: "tap", at: { x: 0, y: 0, w: 1, h: 1 } }];
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await new Promise((r) => setTimeout(r, 500));
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/#/s/a2-next");
      await until("drawer open", () => w.page.locator("#nav").isVisible());
      const actions = ["rcSend", "moreBtn"];  // Compare needs an earlier capture and Hotspots an exit with a zone: this screen has neither
      await until("the tools are visible", async () => Object.values(await visibility(w.page, actions.map((id) => "#" + id))).every((v) => v === "shown"));
      const m = await w.page.evaluate((ids: string[]) => {
        const nav = document.getElementById("nav")!, box = nav.getBoundingClientRect();
        const sections = ["#outRail", 'nav[aria-label="Where you came from"]', "#history", "#annWrap"].map((sel) => {
          const section = document.querySelector(sel)!, h = section.querySelector("h3")!;
          const title = h.cloneNode(true) as HTMLElement;
          title.querySelectorAll(".count").forEach((c) => c.remove());
          const style = getComputedStyle(h);
          return { sel, border: getComputedStyle(section).borderTopWidth, title: title.textContent!.trim(), transform: style.textTransform, fontSize: parseFloat(style.fontSize), chip: h.querySelector(".count") !== null };
        });
        const buttons = ids.map((id) => document.getElementById(id)!);
        return {
          background: getComputedStyle(nav).backgroundColor, width: box.width, top: box.top, bottom: box.bottom, windowHeight: innerHeight,
          titleInHead: document.getElementById("navHead")!.contains(document.getElementById("stitle")),
          sections,
          heights: buttons.map((b) => b.getBoundingClientRect().height),
          rows: new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size,
          inTools: buttons.every((b) => b.closest("#tools") !== null),
          tools: { display: getComputedStyle(document.getElementById("tools")!).display, wrap: getComputedStyle(document.getElementById("tools")!).flexWrap },
        };
      }, actions);
      const problems: string[] = [];
      if (rgb(m.background).join() !== "18,22,27") problems.push(`#nav background is ${m.background}, expected the --panel token rgb(18, 22, 27)`);
      if (Math.abs(m.width - 400) > 0.5) problems.push(`#nav is ${m.width}px wide, expected 400`);
      if (Math.abs(m.top - 48) > 1) problems.push(`#nav starts ${m.top}px from the top, expected 48 (under the bar)`);
      if (Math.abs(m.bottom - m.windowHeight) > 1) problems.push(`#nav ends at ${m.bottom}px, expected the bottom of the window (${m.windowHeight}px)`);
      if (!m.titleInHead) problems.push("#stitle is not inside the head row #navHead");
      const names = ["leads to", "reached from", "history", "comments"];
      m.sections.forEach((s, i) => {
        if (s.border !== "1px") problems.push(`${s.sel} has a top border of ${s.border}, expected the 1px line of a flat section`);
        if (s.title.toLowerCase() !== names[i] && !s.title.toLowerCase().startsWith(names[i] + " ")) problems.push(`the title of ${s.sel} reads "${s.title}", expected "${names[i]}"`);
        if (s.transform !== "uppercase" || s.fontSize > 12) problems.push(`the title of ${s.sel} is ${s.transform} ${s.fontSize}px, expected an uppercase eyebrow of at most 12px`);
        if (!s.chip) problems.push(`the title of ${s.sel} has no count chip`);
      });
      if (m.heights.some((h) => Math.abs(h - 32) > 0.5)) problems.push(`the tools are ${m.heights.join("/")}px tall (Re-capture, ⋯), expected 32 each`);
      if (m.rows !== 1) problems.push(`the tools take ${m.rows} rows at 1440 px, expected 1`);
      if (!m.inTools || m.tools.display !== "flex" || m.tools.wrap !== "wrap") problems.push(`the tools are not in the wrapping flex row #tools: inside ${m.inTools}, ${m.tools.display}, ${m.tools.wrap}`);
      if (problems.length) throw new Error(problems.join("; "));
      return "ok";
    } finally { await w.close(); }
  },
  // simpler drawer: capture, tools, description, exits, comments, history, footer, in that order; the corner switch, the "⋯" menu, the re-capture note and the 2-line description
  async drawerOrderAndMenu() {
    const w = await world([{ before: [init] }]);
    try {
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      const long = "Send money to a saved contact or a new one. Amount, recipient and note; shows the fee before the person confirms. The fee is shown in the currency of the account the money leaves, with the exchange rate used.";
      map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next", description: long, html: "screens-src/next.html" });
      map.screens[0].description = "Short.";
      map.edges = [{ from: "a1-home", to: "a2-next", action: "tap", at: { x: 0, y: 0, w: 1, h: 1 } }];
      await mkdir(join(w.folder, "screens-src"), { recursive: true });
      await writeFile(join(w.folder, "screens-src", "next.html"), "<body>Next</body>");
      await mkdir(join(w.folder, "history", "a2-next"), { recursive: true });
      await writeFile(join(w.folder, "history", "a2-next", "20260101T000000Z.png"), PNG);
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await new Promise((r) => setTimeout(r, 500));
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/#/s/a2-next");
      await until("drawer open with its history", async () => (await w.page.locator("#history").isVisible()) && (await w.page.locator("#annWrap").isVisible()));
      const problems: string[] = [];
      const attr = (selector: string, name: string) => w.page.getAttribute(selector, name);
      const inside = (container: string) => w.page.evaluate((c: string) => document.querySelector(c)!.contains(document.activeElement), container);
      const onButton = () => w.page.evaluate(() => document.activeElement === document.getElementById("moreBtn"));

      // order of the sections, top to bottom
      const tops = await w.page.evaluate(() => ["#route", "#shotArea", "#tools", "#sdesc", "#outRail", 'nav[aria-label="Where you came from"]', "#annWrap", "#history", "#drawerMore"].map((sel) => [sel, document.querySelector(sel)!.getBoundingClientRect().top] as [string, number]));
      tops.forEach(([sel, top], i) => { if (i && top <= tops[i - 1][1]) problems.push(`${sel} (${top}px) is not under ${tops[i - 1][0]} (${tops[i - 1][1]}px)`); });

      // the Capture | HTML switch floats in the top-left corner of the capture, and its selected side is not amber
      const toggle = await w.page.evaluate(() => {
        const area = document.getElementById("shotArea")!.getBoundingClientRect(), box = document.getElementById("viewToggle")!.getBoundingClientRect();
        return { inArea: document.getElementById("shotArea")!.contains(document.getElementById("viewToggle")), dx: box.left - area.left, dy: box.top - area.top, selected: getComputedStyle(document.getElementById("viewCapture")!).backgroundColor };
      });
      if (!toggle.inArea || toggle.dx > 16 || toggle.dy > 16) problems.push(`the Capture|HTML switch is not in the top-left corner of the capture: ${JSON.stringify(toggle)}`);
      if (rgb(toggle.selected).join() !== "29,36,45") problems.push(`the selected side of the switch is ${toggle.selected}, expected the --raise colour rgb(29, 36, 45), not amber`);
      if ((await attr("#viewCapture", "aria-pressed")) !== "true" || (await attr("#viewHtml", "aria-pressed")) !== "false") problems.push("the switch does not mark Capture as pressed");
      await w.page.click("#viewHtml");
      if ((await attr("#viewHtml", "aria-pressed")) !== "true") problems.push("clicking HTML does not press it");
      await w.page.click("#viewCapture");

      // the "⋯" menu holds Copy screenshot and Export route; Esc, a click outside and Tab close it
      if ((await attr("#moreBtn", "aria-haspopup")) !== "menu" || (await attr("#moreBtn", "aria-expanded")) !== "false") problems.push("the ⋯ button is not a closed menu button");
      if (await w.page.locator("#moreMenu").isVisible()) problems.push("the menu is open at the start");
      await w.page.click("#moreBtn");
      if (!(await w.page.locator("#moreMenu").isVisible()) || (await attr("#moreBtn", "aria-expanded")) !== "true") problems.push("clicking ⋯ does not open the menu");
      if ((await attr("#moreMenu", "role")) !== "menu" || (await attr("#copyShot", "role")) !== "menuitem" || (await attr("#exportRoute", "role")) !== "menuitem") problems.push("the menu does not use the menu and menuitem roles");
      if (!(await inside("#moreMenu"))) problems.push("opening the menu does not move the focus into it");
      await w.page.keyboard.press("Escape");
      if (await w.page.locator("#moreMenu").isVisible()) problems.push("Esc does not close the menu");
      if (!(await onButton())) problems.push("after Esc the focus is not on the ⋯ button");
      if (!(await w.page.locator("#nav").isVisible())) problems.push("Esc closed the drawer instead of only the menu");
      await w.page.click("#moreBtn");
      await w.page.click("#stitle");
      if (await w.page.locator("#moreMenu").isVisible()) problems.push("a click outside does not close the menu");
      await w.page.click("#moreBtn");
      await w.page.keyboard.press("Tab");
      if (await w.page.locator("#moreMenu").isVisible()) problems.push("Tab leaves the menu open (a keyboard trap)");
      await w.page.keyboard.press("Escape");  // nothing is open: the focus is on a drawer control and Esc closes the drawer, as before
      await until("Esc closes the drawer when no menu is open", async () => !(await w.page.locator("#nav").isVisible()));
      await w.page.goto(w.base + "/#/s/a2-next");
      await until("drawer open again", () => w.page.locator("#nav").isVisible());

      // the re-capture note opens from Re-capture and closes with Cancel, back on the button
      if (await w.page.locator("#recapture").isVisible()) problems.push("the re-capture note is open at the start");
      await w.page.click("#rcSend");
      if (!(await w.page.locator("#rcNote").isVisible()) || (await attr("#rcSend", "aria-expanded")) !== "true") problems.push("Re-capture does not open the note");
      await w.page.click("#rcCancel");
      if (await w.page.locator("#recapture").isVisible()) problems.push("Cancel does not close the note");
      if (!(await w.page.evaluate(() => document.activeElement === document.getElementById("rcSend")))) problems.push("after Cancel the focus is not on Re-capture");

      // the description shows two lines and More / Less opens it; a short one has no toggle
      const clamp = () => w.page.evaluate(() => { const d = document.getElementById("sdesc")!; return d.scrollHeight > d.clientHeight + 1; });
      if (!(await w.page.locator("#descMore").isVisible()) || !(await clamp())) problems.push("a long description is not clamped with a More button");
      if ((await attr("#descMore", "aria-expanded")) !== "false") problems.push("More is not aria-expanded=false at the start");
      await w.page.click("#descMore");
      if (await clamp() || (await attr("#descMore", "aria-expanded")) !== "true" || (await w.page.textContent("#descMore")) !== "Less") problems.push("More does not open the whole description");
      await w.page.click("#descMore");
      if (!(await clamp())) problems.push("Less does not clamp the description again");
      await w.page.evaluate(() => { location.hash = "#/s/a1-home"; });
      await until("short description shown", async () => (await w.page.textContent("#sdesc")) === "Short.");
      if (await w.page.locator("#descMore").isVisible()) problems.push("a short description has a More button");

      // a bottom sheet on a phone does not scroll sideways
      await w.page.setViewportSize({ width: 390, height: 800 });
      await w.page.evaluate(() => { location.hash = "#/s/a2-next"; });
      await until("sheet laid out", () => w.page.locator("#moreBtn").isVisible());
      const sideways = await w.page.evaluate(() => { const stage = document.getElementById("stage")!; return stage.scrollWidth - stage.clientWidth; });
      if (sideways > 0) problems.push(`the phone sheet scrolls sideways by ${sideways}px`);
      if (problems.length) throw new Error(problems.join("; "));
      return "ok";
    } finally { await w.close(); }
  },
  // the reset button is a confirmation step, not a toggle; the group hint tells how to pick from the keyboard
  async togglesAndHints() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      await new Promise((r) => setTimeout(r, 1000));
      if ((await w.page.getAttribute("#resetBtn", "aria-pressed")) !== null) throw new Error("resetBtn has aria-pressed");
      const hints = (await w.page.textContent("body")) + (await w.page.evaluate(() => Array.from(document.querySelectorAll("[title]")).map((e) => e.getAttribute("title")).join(" ")));
      if (!/Space/.test(hints)) throw new Error("no hint mentions the Space key");
      return "ok";
    } finally { await w.close(); }
  },
  // the dock is ONE container: closed it is the bar; open, the panel or the picker is its top part and the bar its bottom row, with no box of their own
  async unifiedDock() {
    const w = await pickerWorld();
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("chip", async () => ((await w.page.textContent("#askState")) ?? "").trim() === "Own Claude");
      const geometry = () => w.page.evaluate(() => {
        const box = (id: string) => { const b = document.getElementById(id)!.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width }; };
        const own = (id: string) => {
          const style = getComputedStyle(document.getElementById(id)!);
          return { border: [style.borderTopWidth, style.borderRightWidth, style.borderLeftWidth], shadow: style.boxShadow, background: style.backgroundColor, radius: style.borderTopLeftRadius, bottomBorder: style.borderBottomWidth };
        };
        const ask = document.getElementById("ask")!;
        return {
          ask: box("ask"), bar: box("dockBar"), panel: box("askPanel"), picker: box("sessionPicker"), mark: box("dockMark"), askOpen: box("askOpen"),
          container: { ...own("ask"), overflow: getComputedStyle(ask).overflowX },
          inside: { panel: document.getElementById("askPanel")!.parentElement === ask, picker: document.getElementById("sessionPicker")!.parentElement === ask, bar: document.getElementById("dockBar")!.parentElement === ask },
          own: { bar: own("dockBar"), panel: own("askPanel"), picker: own("sessionPicker") },
          sepShown: document.querySelector(".dockSep.afterTools")!.checkVisibility(),
        };
      });
      type Geometry = Awaited<ReturnType<typeof geometry>>;
      const near = (a: number, b: number) => Math.abs(a - b) < 1;
      const noBox = (name: string, own: Geometry["own"]["bar"], hairline: boolean) => {
        if (own.border.some((width) => width !== "0px") || (!hairline && own.bottomBorder !== "0px") || own.shadow !== "none" || own.radius !== "0px" || own.background !== "rgba(0, 0, 0, 0)") throw new Error(`${name} keeps a box of its own: ${JSON.stringify(own)}`);
      };
      const checkOpen = (g: Geometry, part: "panel" | "picker", width: number) => {
        const top = g[part];
        if (!g.inside.panel || !g.inside.picker || !g.inside.bar) throw new Error(`the panel, the picker and the bar are not children of #ask: ${JSON.stringify(g.inside)}`);
        if (!near(g.ask.width, width)) throw new Error(`with the ${part} open the dock is ${g.ask.width}px wide, expected ${width}`);
        if (!near(top.left, g.bar.left) || !near(top.right, g.bar.right) || !near(top.left, g.ask.left + 1) || !near(top.right, g.ask.right - 1)) throw new Error(`the ${part} and the bar do not share left and right edges: ${JSON.stringify({ top, bar: g.bar, ask: g.ask })}`);
        if (!near(top.bottom, g.bar.top)) throw new Error(`there is a ${g.bar.top - top.bottom}px gap between the ${part} and the bar`);
        noBox(part, g.own[part], true);
        noBox("the bar", g.own.bar, false);
        if (g.sepShown) throw new Error("the separator between the tools and the chip is still shown with the dock open");
        if (g.mark.left - g.ask.left > 12 || g.ask.right - g.askOpen.right > 12) throw new Error(`the tools are not at the left and Ask Claude at the right of the open dock: ${JSON.stringify({ ask: g.ask, mark: g.mark, askOpen: g.askOpen })}`);
      };

      const closed = await geometry();
      if (!near(closed.ask.width, closed.bar.width + 2) || !near(closed.ask.left + 1, closed.bar.left)) throw new Error(`closed, the dock is not just the bar: ${JSON.stringify({ ask: closed.ask, bar: closed.bar })}`);
      noBox("the bar", closed.own.bar, false);
      if (closed.container.border.some((width) => width !== "1px") || closed.container.shadow === "none" || closed.container.radius !== "16px" || closed.container.overflow !== "hidden") throw new Error(`the container does not own the border, shadow, radius and clipping: ${JSON.stringify(closed.container)}`);

      await openPanel(w.page);
      checkOpen(await geometry(), "panel", 640);
      await w.page.click("#askState");
      await until("the list", async () => (await w.page.locator(".pickRow").count()) === 4);
      checkOpen(await geometry(), "picker", 460);

      await w.page.setViewportSize({ width: 390, height: 800 });
      for (const part of ["picker", "panel"] as const) {
        const g = await geometry();
        if (g.ask.left < 0 || g.ask.right > 390 || g.ask.width < 374 - 1) throw new Error(`at 390 px with the ${part} open the dock spans ${g.ask.left}..${g.ask.right}, expected it inside the window with 8px at each side`);
        if (part === "picker") await openPanel(w.page);
      }
      return "ok";
    } finally { await w.close(); }
  },
  // story claude#15: the chip opens a picker with the open sessions ranked in two groups; picking one asks for confirmation and links the map; one the app cannot reach shows the command to run inside it
  async sessionPicker() {
    const w = await pickerWorld();
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("chip", async () => ((await w.page.textContent("#askState")) ?? "").trim() === "Own Claude");
      if (await w.page.locator("#sessionPicker").isVisible()) throw new Error("the picker is open before the chip was pressed");
      if ((await w.page.getAttribute("#askState", "aria-expanded")) !== "false") throw new Error("the chip does not say the picker is closed");

      const rows = () => w.page.evaluate(() => Array.from(document.querySelectorAll("#pickGroups .pickGroup, #pickGroups .pickRow")).map((n) => n.classList.contains("pickGroup")
        ? "# " + n.textContent!.trim()
        : [n.getAttribute("role"), n.querySelector(".pickName")!.textContent, n.querySelector(".pickState")!.textContent!.replace(/\d+ (s|min|h) ago/, "<ago>")].join(" | ")));
      const wanted = ["# In this project", "radio | orbit worktree | Busy<ago>", "radio | orbit app | Idle<ago>", "# Other projects", "radio | billing api | Idle<ago>", "radio | notes | Not reachablefrom here"];
      await w.page.click("#askState");
      await until("the list", async () => (await w.page.locator(".pickRow").count()) === 4);
      if ((await w.page.getAttribute("#askState", "aria-expanded")) !== "true") throw new Error("the chip does not say the picker is open");
      if (JSON.stringify(await rows()) !== JSON.stringify(wanted)) throw new Error(`the list is ${JSON.stringify(await rows())}, expected ${JSON.stringify(wanted)}`);
      if ((await w.page.locator("#pickGroups .tag").count()) !== 0) throw new Error("a row says it is linked on a map that has no link");
      if (((await w.page.textContent("#askStateLive")) ?? "") !== "") throw new Error("the first render of the chip was announced");
      if (await w.page.locator("#askPanel").isVisible()) throw new Error("the panel and the picker are open together");
      const groups = await w.page.evaluate(() => Array.from(document.querySelectorAll("#pickGroups [role=radiogroup]")).map((g) => g.getAttribute("aria-label")));
      if (groups.join("|") !== "In this project|Other projects") throw new Error(`the radiogroups are ${JSON.stringify(groups)}`);

      // the arrows walk the rows; Esc closes the picker and gives the focus back to the chip
      await w.page.locator(".pickRow").first().focus();
      await w.page.keyboard.press("ArrowDown");
      if ((await w.page.evaluate(() => document.activeElement?.querySelector(".pickName")?.textContent)) !== "orbit app") throw new Error("ArrowDown did not move to the next row");
      await w.page.keyboard.press("Escape");
      await until("picker closed by Esc", async () => !(await w.page.locator("#sessionPicker").isVisible()));
      if ((await w.page.evaluate(() => document.activeElement?.id)) !== "askState") throw new Error("the focus did not return to the chip");

      // the panel opens above the bar and closes the picker; Ask Claude says it is expanded
      await w.page.click("#askState");
      await until("the list again", async () => (await w.page.locator(".pickRow").count()) === 4);
      await w.page.click("#askOpen");
      if (await w.page.locator("#sessionPicker").isVisible()) throw new Error("the picker stayed open when the panel opened");
      if ((await w.page.getAttribute("#askOpen", "aria-expanded")) !== "true") throw new Error("Ask Claude does not say the panel is open");
      await w.page.keyboard.press("Escape");
      await until("panel closed by Esc", async () => !(await w.page.locator("#askPanel").isVisible()));

      // a session the app cannot reach: the command to run inside it, with the map folder, and a way back
      await w.page.click("#askState");
      await until("the list for the unreachable one", async () => (await w.page.locator(".pickRow").count()) === 4);
      await w.page.click(".pickRow.off");
      await until("not reachable view", () => w.page.locator("#pickOff").isVisible());
      const command = (await w.page.textContent("#offCommand")) ?? "";
      if (command !== `flow-map link ${w.folder}`) throw new Error(`the command is "${command}", expected the map folder ${w.folder}`);
      if (!(await w.page.textContent("#pickOff"))!.includes("notes")) throw new Error("the not reachable view does not name the session");
      if (((await w.page.textContent("#pickOff button.pri")) ?? "").trim() !== "Copy command") throw new Error("no Copy command button");
      await w.page.click("#offBack");
      await until("back to the list", async () => (await w.page.locator("#pickList").isVisible()) && (await w.page.locator(".pickRow").count()) === 4);
      if ((await w.page.textContent("#askState"))!.trim() !== "Own Claude") throw new Error("the map was linked by looking at an unreachable session");

      // a busy session asks for confirmation and says it is working; a refused link keeps the picker and says why
      await w.page.click(".pickRow >> nth=0");
      await until("confirm view", () => w.page.locator("#pickConfirm").isVisible());
      const confirm = (await w.page.textContent("#pickConfirm")) ?? "";
      if (!confirm.includes("orbit worktree") || !confirm.includes(join(w.folder, "..")) || !/working now/.test(confirm)) throw new Error(`the confirmation reads "${confirm}"`);
      if (/Replaces the current link/.test(confirm)) throw new Error("it says it replaces a link on a map that has none");
      await w.page.route("**/__flowmap-app/link-session", (route: Route) => route.abort());
      await w.page.click("#pickLink");
      await until("the refusal is said", async () => ((await w.page.textContent("#pickMsg")) ?? "") !== "");
      if (!(await w.page.locator("#pickConfirm").isVisible()) || (await w.page.locator("#pickLink").isDisabled())) throw new Error("after a failed link the confirmation is gone or its button stays off");
      await w.page.unroute("**/__flowmap-app/link-session");

      // linking: the body carries the session id only, the chip changes and the map is linked in the app
      const posted: { body?: unknown } = {};
      await w.page.route("**/__flowmap-app/link-session", async (route: Route) => { posted.body = JSON.parse(route.request().postData() ?? "null"); await route.continue(); });
      await w.page.click("#pickLink");
      await until("chip says linked", async () => ((await w.page.textContent("#askState")) ?? "").trim() === "Session linked");
      if (JSON.stringify(posted.body) !== JSON.stringify({ sessionId: "id-wt" })) throw new Error(`the link body is ${JSON.stringify(posted.body)}`);
      if (((await w.page.textContent("#askStateLive")) ?? "") !== "Session linked") throw new Error("the change of the chip to Session linked was not announced in #askStateLive");
      await w.page.evaluate(() => { document.getElementById("askStateLive")!.textContent = ""; return (window as unknown as { showAskBox(): Promise<void> }).showAskBox(); });
      if (((await w.page.textContent("#askStateLive")) ?? "") !== "") throw new Error("an unchanged chip was announced again");
      if (await w.page.locator("#sessionPicker").isVisible()) throw new Error("the picker stayed open after linking");
      const status = await (await fetch(w.base + "/__flowmap-app/session")).json() as { linked: boolean; alive: boolean; sessionId?: string };
      if (!status.linked || !status.alive || status.sessionId !== "id-wt") throw new Error(`the app says ${JSON.stringify(status)} after linking`);

      // with a link in place the confirmation says it replaces it; the page never carries the socket
      await w.page.click("#askState");
      await until("the list with a link", async () => (await w.page.locator(".pickRow").count()) === 4);
      // item 6: only the linked row carries the "Linked" tag (11 px, green, bordered pill) and its accessible name says so
      const linkedRows = () => w.page.evaluate(() => Array.from(document.querySelectorAll("#pickGroups .pickRow")).filter((row) => row.querySelector(".tag.cur")).map((row) => row.querySelector(".pickName")!.textContent));
      await until("the Linked tag", async () => (await linkedRows()).join() === "orbit worktree");
      const tag = await w.page.evaluate(() => { const t = getComputedStyle(document.querySelector("#pickGroups .tag.cur")!); return { text: document.querySelector("#pickGroups .tag.cur")!.textContent, size: t.fontSize, border: t.borderTopWidth, color: t.color, radius: parseFloat(t.borderTopLeftRadius) }; });
      if (tag.text !== "Linked" || tag.size !== "11px" || tag.border !== "1px" || rgb(tag.color).join() !== "111,207,151" || tag.radius < 8) throw new Error(`the Linked tag is ${JSON.stringify(tag)}`);
      if ((await w.page.locator("role=radio[name=/linked/i]").count()) !== 1) throw new Error("exactly one row should have 'linked' in its accessible name");
      // it is refreshed when the picker opens: the map is linked to another session behind the page's back, no waiting for the 10 s poll
      await w.page.keyboard.press("Escape");
      await until("picker closed to relink", async () => !(await w.page.locator("#sessionPicker").isVisible()));
      const relinked = await fetch(w.base + "/__flowmap-app/link-session", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: "id-app" }) });
      if (!relinked.ok) throw new Error(`relinking behind the page failed: ${relinked.status}`);
      await w.page.click("#askState");
      await until("the Linked tag moved on opening", async () => (await w.page.locator(".pickRow").count()) === 4 && (await linkedRows()).join() === "orbit app");
      await w.page.click(".pickRow >> nth=1");
      await until("confirm view with a link", () => w.page.locator("#pickConfirm").isVisible());
      if (!/Replaces the current link/.test((await w.page.textContent("#pickConfirm")) ?? "")) throw new Error("the confirmation does not say it replaces the link");
      const html = await w.page.evaluate(() => document.documentElement.outerHTML);
      if (html.includes(".sock")) throw new Error("a socket path reached the page");
      return "ok";
    } finally { await w.close(); }
  },
  // polish fixes 1, 2 and 4: no empty flow selector, "Attach my comments" off with no comments, "Ask" beside the icon on a phone
  // (5 and 6, the chip announcement and the Linked tag, are asserted in sessionPicker, which is the scenario that changes the link)
  async polishFixes() {
    const empty = await emptyWorld();
    try {
      await empty.page.goto(empty.base + "/");
      await until("empty state shown", () => empty.page.locator("#empty").isVisible());
      const flowSel = () => empty.page.evaluate(() => ({ options: (document.getElementById("flowSel") as HTMLSelectElement).options.length, shown: document.getElementById("flowSel")!.checkVisibility() }));
      const noFlows = await flowSel();
      if (noFlows.options !== 0 || noFlows.shown) throw new Error(`on a map with no flows #flowSel is ${JSON.stringify(noFlows)}, expected no options and hidden`);
    } finally { await empty.close(); }

    const w = await world([{ before: [init] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const flows = await w.page.evaluate(() => ({ options: (document.getElementById("flowSel") as HTMLSelectElement).options.length, shown: document.getElementById("flowSel")!.checkVisibility() }));
      if (flows.options !== 1 || !flows.shown) throw new Error(`on a map with a flow #flowSel is ${JSON.stringify(flows)}, expected one option and shown`);

      // 2: with no comments the checkbox is disabled, muted, and says why in its title and its accessible description
      const attach = () => w.page.evaluate(() => {
        const input = document.getElementById("askAttach") as HTMLInputElement, label = input.closest("label")!;
        const describedBy = input.getAttribute("aria-describedby");
        return { disabled: input.disabled, checked: input.checked, title: label.title, text: label.textContent!.trim(), color: getComputedStyle(label).color, description: describedBy ? document.getElementById(describedBy)?.textContent ?? null : null };
      });
      const none = await attach();
      if (!none.disabled || none.checked || none.title !== "No comments to attach yet" || none.description !== "No comments to attach yet" || none.text !== "Attach my comments (0)") throw new Error(`with no comments the checkbox is ${JSON.stringify(none)}`);
      if (rgb(none.color).join() !== "154,165,177") throw new Error(`the disabled label is ${none.color}, expected the muted colour rgb(154, 165, 177)`);
      await mkdir(join(w.folder, "temp"), { recursive: true });
      const comment = { id: "a1-home-01", screen: "a1-home", rect: { x: 0, y: 0, w: 1, h: 1 }, comment: "Comment 1", crop: "temp/a1-home-01.png", fingerprint: "f", at: "2026-11-07T00:00:00+00:00" };
      await writeFile(join(w.folder, "temp", "annotations.json"), JSON.stringify({ version: 1, seq: { "a1-home": 1 }, annotations: [comment] }));
      await w.page.reload();
      await until("the checkbox is enabled with one comment", async () => !(await attach()).disabled);
      const some = await attach();
      if (!some.checked || some.title !== "" || some.description !== null || some.text !== "Attach my comments (1)") throw new Error(`with a comment the checkbox is ${JSON.stringify(some)}`);
      await openPanel(w.page);
      // the person's own choice (uncheck, check again), then the last comment goes: the box must end disabled and unchecked
      await w.page.click("#askAttach");
      await w.page.click("#askAttach");
      if (!(await attach()).checked) throw new Error("the checkbox could not be checked by hand");
      await w.page.evaluate(() => (window as unknown as { removeAnn(a: { id: string }): Promise<void> }).removeAnn({ id: "a1-home-01" }));
      await until("the checkbox is off again when the count drops to 0", async () => (await attach()).disabled);
      const dropped = await attach();
      if (dropped.checked || dropped.text !== "Attach my comments (0)") throw new Error(`after the last comment went the checkbox is ${JSON.stringify(dropped)}, expected unchecked and (0)`);

      // 4: "Ask" shows beside the icon at 390 px and the long label stays on a wide screen; the name does not depend on either
      const ask = () => w.page.evaluate(() => {
        const button = document.getElementById("askOpen")!, short = button.querySelector(".short")!, long = button.querySelector(".lbl")!;
        const bar = document.getElementById("dockBar")!;
        const kids = Array.from(bar.children).filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect());
        return {
          name: button.getAttribute("aria-label"), shortHidden: short.getAttribute("aria-hidden"), shortText: short.textContent, shortShown: short.checkVisibility(), longShown: long.checkVisibility(),
          oneRow: kids.every((box) => Math.abs(box.top - kids[0].top) < 12), fits: bar.scrollWidth <= bar.clientWidth && bar.getBoundingClientRect().right <= innerWidth && bar.getBoundingClientRect().left >= 0,
          visible: ["dockMark", "dockNew", "dockCapture", "askState", "askOpen"].filter((id) => document.getElementById(id)!.checkVisibility()),
        };
      });
      const wide = await ask();
      if (wide.name !== "Ask Claude" || wide.shortShown || !wide.longShown) throw new Error(`at 1440 px the Ask button is ${JSON.stringify(wide)}`);
      await w.page.setViewportSize({ width: 390, height: 800 });
      const phone = await ask();
      if (phone.name !== "Ask Claude" || phone.shortText !== "Ask" || phone.shortHidden !== "true" || !phone.shortShown || phone.longShown) throw new Error(`at 390 px the Ask button is ${JSON.stringify(phone)}`);
      if (!phone.oneRow || !phone.fits || phone.visible.length !== 5) throw new Error(`at 390 px the bar does not fit on one row: ${JSON.stringify(phone)}`);
      if ((await w.page.locator('role=button[name="Ask Claude"]').count()) !== 1) throw new Error("the accessible name of the Ask button is not 'Ask Claude'");
      return "ok";
    } finally { await w.close(); }
  },
  // review FE1: the dock tabs follow the tabs pattern; their arrow keys do not drive the open screen behind them
  async tabKeyboard() {
    const w = await world([{ before: [init] }]);
    try {
      await addSecondScreen(w);
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/#/s/a1-home");
      await until("ask box and drawer", async () => (await w.page.locator("#ask").isVisible()) && (await w.page.locator("#nav").isVisible()));
      await openPanel(w.page);
      const state = () => w.page.evaluate(() => ({
        selected: Array.from(document.querySelectorAll("#dockTabs [role=tab]")).filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.id).join(),
        tabindex: Array.from(document.querySelectorAll("#dockTabs [role=tab]")).map((t) => `${t.id}=${t.getAttribute("tabindex")}`).join(" "),
        focused: document.activeElement?.id ?? "",
        screen: document.getElementById("stitle")!.textContent,
      }));
      const expectState = async (selected: string, tabindex: string, what: string) => {
        const s = await state();
        if (s.selected !== selected || s.tabindex !== tabindex || s.focused !== selected || s.screen !== "a1-home") throw new Error(`${what}: ${JSON.stringify(s)}, expected ${selected} selected, focused, ${tabindex}, and the open screen still a1-home`);
      };
      const rest = (zero: string) => ["tabChange", "tabNew", "tabCapture"].map((id) => `${id}=${id === zero ? 0 : -1}`).join(" ");
      if ((await state()).tabindex !== rest("tabChange")) throw new Error(`at the start: ${(await state()).tabindex}, expected ${rest("tabChange")}`);

      await w.page.locator("#tabNew").focus();
      await w.page.keyboard.press("ArrowRight");
      await expectState("tabCapture", rest("tabCapture"), "ArrowRight from New screen");
      await w.page.keyboard.press("ArrowRight");
      await expectState("tabChange", rest("tabChange"), "ArrowRight wraps to the first tab");
      await w.page.keyboard.press("ArrowLeft");
      await expectState("tabCapture", rest("tabCapture"), "ArrowLeft wraps to the last tab");
      await w.page.keyboard.press("Home");
      await expectState("tabChange", rest("tabChange"), "Home");
      await w.page.keyboard.press("End");
      await expectState("tabCapture", rest("tabCapture"), "End");

      await w.page.click("#tabNew");
      const clicked = await state();
      if (clicked.selected !== "tabNew" || clicked.tabindex !== rest("tabNew")) throw new Error(`after clicking New screen: ${JSON.stringify(clicked)}`);
      return "ok";
    } finally { await w.close(); }
  },
  // review FE2: on a phone the run card stacks above the open drawer, so its approval buttons can be pressed
  async mobileRunCardAboveDrawer() {
    const w = await world([{ before: [init, result("Blocked", [denial("npm test")])] }]);
    try {
      await w.page.setViewportSize({ width: 390, height: 844 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Run the tests");
      await until("approval box", () => w.page.locator("#runApproval").isVisible());
      await w.page.evaluate(() => { location.hash = "#/s/a1-home"; });
      await until("drawer open", () => w.page.locator("#nav").isVisible());
      const hit = await w.page.evaluate(() => {
        const centre = (id: string) => { const b = document.getElementById(id)!.getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); };
        return { approvalInCard: Boolean(centre("runApproval")?.closest("#runCard")), closeIsClose: centre("toMap")?.id === "toMap" };
      });
      if (!hit.approvalInCard) throw new Error("the centre of #runApproval is covered by something outside #runCard (the drawer)");
      if (!hit.closeIsClose) throw new Error("the drawer's close button is not reachable while the run card is open");
      return "ok";
    } finally { await w.close(); }
  },
  // review FE3: the header never clips: it wraps onto a second row, and what sits under it starts at its real bottom
  async headerWraps() {
    const w = await world([{ before: [init] }]);
    try {
      await w.page.setViewportSize({ width: 390, height: 844 });
      await w.page.goto(w.base + "/");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      const bar = () => w.page.evaluate(() => {
        const header = document.querySelector("header")!, box = header.getBoundingClientRect();
        const controls = Array.from(document.querySelectorAll(".tools button, .tools input, .tools select")).filter((el) => el.checkVisibility());
        const title = document.getElementById("title")!.getBoundingClientRect();
        const nav = document.getElementById("nav")!;
        return {
          width: innerWidth, bottom: box.bottom, scroll: header.scrollWidth, client: header.clientWidth, title: title.width,
          clipped: controls.filter((el) => { const b = el.getBoundingClientRect(); return b.right > innerWidth + 0.5 || b.left < -0.5; }).map((el) => el.id || el.tagName),
          unreachable: ["topMoreBtn", "changesBtn"].filter((id) => { const b = document.getElementById(id)!.getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.id !== id; }),
          viewTop: document.getElementById("view")!.getBoundingClientRect().top,
          navTop: nav.hidden ? null : nav.getBoundingClientRect().top,
        };
      });
      const check = async (where: string, drawer: boolean) => {
        let b = await bar();
        await until(`what is under the header starts at its bottom ${where}`, async () => { b = await bar(); return Math.abs(b.viewTop - b.bottom) <= 1 && (!drawer || b.navTop !== null && Math.abs(b.navTop - b.bottom) <= 1); });
        const problems: string[] = [];
        if (b.clipped.length) problems.push(`controls past the window edge: ${b.clipped.join(", ")}`);
        if (b.unreachable.length) problems.push(`not reachable: ${b.unreachable.join(", ")}`);
        if (b.scroll > b.client) problems.push(`the header overflows (${b.scroll} > ${b.client})`);
        if (b.title < 1) problems.push(`the title has ${b.title}px`);
        if (problems.length) throw new Error(`${where}: ${problems.join("; ")}`);
      };
      await w.page.evaluate(() => {  // what the bar can show beyond its usual controls: the group form and the count on Changes
        document.getElementById("groupForm")!.hidden = false;
        const badge = document.getElementById("changesBadge")!; badge.hidden = false; badge.textContent = "12";
      });
      await check("at 390 wide", false);

      await w.page.setViewportSize({ width: 1100, height: 800 });
      await w.page.evaluate(() => { location.hash = "#/s/a1-home"; });
      await until("drawer open", () => w.page.locator("#nav").isVisible());
      await check("at 1100 wide with the group form and the changes count", true);
      return "ok";
    } finally { await w.close(); }
  },
  // review FE4: on a phone the message of a failed run gets room to be read
  async mobileFailedMessage() {
    const w = await world([{ before: [init], hold: true, after: [failedRun] }]);
    try {
      await w.page.setViewportSize({ width: 390, height: 844 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Make it blue");
      await until("Cancel button", () => w.page.locator("#runCancel").isVisible());
      await w.fake.release();
      await until("failed card", () => w.page.locator("#runRetry").isVisible());
      const width = await w.page.evaluate(() => document.getElementById("runMsg")!.getBoundingClientRect().width);
      if (width < 200) throw new Error(`the failure message is ${width}px wide, at least 200 needed`);
      return "ok";
    } finally { await w.close(); }
  },
  // review FE5: only the status line is a live region, the events are rewritten only when they change, the card's name follows the state
  async runLiveRegion() {
    const w = await world([{ before: [init, progress("Reading the map")], hold: true, after: [failedRun] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await spyOnRunMsg(w.page);
      await sendRun(w, "Make it blue");
      await until("events shown", async () => ((await w.page.textContent("#runEvents")) ?? "").includes("Reading the map"));
      const card = () => w.page.evaluate(() => {
        const el = document.getElementById("runCard")!, events = document.getElementById("runEvents")!, approval = document.getElementById("runApproval")!;
        const live = [el, ...Array.from(el.querySelectorAll("*"))].filter((n) => n.hasAttribute("aria-live") || ["status", "alert", "log"].includes(n.getAttribute("role") ?? ""));
        return { label: el.getAttribute("aria-label"), live: live.map((n) => ({ id: n.id || n.tagName, holdsEvents: n.contains(events), holdsApproval: n.contains(approval) })) };
      });
      const running = await card();
      if (running.label !== "Claude is working") throw new Error(`the running card is named "${running.label}"`);
      if (running.live.length === 0) throw new Error("the card has no live region for its status");
      const wide = running.live.filter((n) => n.holdsEvents || n.holdsApproval);
      if (wide.length) throw new Error(`the live region holds the events or the approval box: ${JSON.stringify(wide)}`);

      await w.page.evaluate(() => {
        (window as unknown as { eventWrites: number }).eventWrites = 0;
        new MutationObserver((records) => { (window as unknown as { eventWrites: number }).eventWrites += records.length; })
          .observe(document.getElementById("runEvents")!, { childList: true, characterData: true, subtree: true, attributes: true });
      });
      await new Promise((r) => setTimeout(r, 6500)); // three polls that bring the same events
      const writes = await w.page.evaluate(() => (window as unknown as { eventWrites: number }).eventWrites);
      if (writes !== 0) throw new Error(`#runEvents was rewritten ${writes} times over three polls that brought the same events`);

      await w.fake.release();
      await until("failed card", () => w.page.locator("#runRetry").isVisible());
      const stopped = await card();
      if (stopped.label !== "Claude stopped") throw new Error(`the failed card is named "${stopped.label}"`);
      const announced = await w.page.evaluate(() => (window as unknown as { runMsgWrites: { text: string; visible: boolean }[] }).runMsgWrites.filter((write) => write.text === "Claude could not finish"));
      if (announced.length === 0 || !announced[announced.length - 1].visible) throw new Error(`the failure text was written ${JSON.stringify(announced)}; it must be written while the card is visible to be announced`);
      return "ok";
    } finally { await w.close(); }
  },
  // review FE6: when the card or the dock swaps, the focus goes to the control that replaced the one pressed instead of being lost
  async focusAfterSwap() {
    const w = await world([{ before: [init], hold: true, after: [failedRun] }, { before: [init], hold: true, after: [failedRun] }, { before: [init], hold: true, after: [failedRun] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      const focus = () => w.page.evaluate(() => ({ id: document.activeElement?.id ?? "", inDock: document.getElementById("ask")!.contains(document.activeElement) && document.getElementById("ask")!.checkVisibility() }));
      await sendRun(w, "Make it blue");
      await until("focus on Cancel after Send", async () => (await focus()).id === "runCancel");
      await w.fake.release();
      await until("failed card", () => w.page.locator("#runDismiss").isVisible());
      await w.page.click("#runDismiss");
      await until("focus back in the dock after Dismiss", async () => (await focus()).inDock);

      await sendRun(w, "Make it red");
      await until("Cancel button", () => w.page.locator("#runCancel").isVisible());
      await w.fake.release();
      await until("failed card again", () => w.page.locator("#runRetry").isVisible());
      await w.page.click("#runRetry");
      await until("focus on Cancel after Try again", async () => (await focus()).id === "runCancel");
      await w.fake.release();
      return "ok";
    } finally { await w.close(); }
  },
  // review FE7: a retried run that rewrites the map reloads the page by itself: the request it sends again is not a draft
  async retryReloads() {
    const w = await world([{ before: [init], hold: true, after: [failedRun] }, { before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Make it blue");
      await until("Cancel button", () => w.page.locator("#runCancel").isVisible());
      await w.fake.release();
      await until("failed card", () => w.page.locator("#runRetry").isVisible());
      await w.page.click("#runRetry");
      await until("retried run going", async () => !(await w.page.locator("#runRetry").isVisible()) && (await w.page.locator("#runCancel").isVisible()));
      await w.page.evaluate(() => { (window as unknown as { sameDocument: boolean }).sameDocument = true; });
      await w.writeMap("Rewritten by the retry");
      const reloaded = () => w.page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument === undefined);
      await until("the page reloaded or offered the banner", async () => (await reloaded()) || (await w.page.locator("#mapChanged").isVisible()));
      if (!(await reloaded())) throw new Error("the page did not reload: #mapChanged was shown because the retried request still counted as a draft");
      if (await w.page.locator("#mapChanged").isVisible()) throw new Error("#mapChanged is shown after the reload");
      await w.fake.release();
      return "ok";
    } finally { await w.close(); }
  },
  // residual review R1: the zoom controls are one group that never splits across rows
  async zoomGroup() {
    const w = await world([{ before: [init] }]);
    try {
      const group = () => w.page.evaluate(() => {
        const el = document.getElementById("zoomGroup");
        const ids = ["zout", "zlabel", "zin", "zfit"];
        const tops = ids.map((id) => document.getElementById(id)!.getBoundingClientRect().top);
        const box = el?.getBoundingClientRect();
        const style = el && getComputedStyle(el);
        return {
          exists: Boolean(el), role: el?.getAttribute("role"), label: el?.getAttribute("aria-label"),
          holdsAll: ids.filter((id) => !el?.contains(document.getElementById(id))),
          spread: Math.max(...tops) - Math.min(...tops),
          left: box?.left, right: box?.right, height: box?.height, border: style?.borderTopWidth, radius: style?.borderTopLeftRadius,
          headerHeight: document.querySelector("header")!.getBoundingClientRect().height, width: innerWidth,
        };
      });
      await w.page.setViewportSize({ width: 390, height: 844 });
      await w.page.goto(w.base + "/");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      const phone = await group();
      if (!phone.exists) throw new Error("there is no #zoomGroup around the zoom controls");
      if (phone.role !== "group" || phone.label !== "Zoom") throw new Error(`#zoomGroup is role=${phone.role} aria-label=${phone.label}, expected group / Zoom`);
      if (phone.holdsAll.length) throw new Error(`not inside #zoomGroup: ${phone.holdsAll.join(", ")}`);
      if (phone.spread > 2) throw new Error(`at 390 wide the zoom controls are on different rows: their tops differ by ${phone.spread}px`);
      if (phone.left! < 0 || phone.right! > phone.width + 0.5) throw new Error(`at 390 wide #zoomGroup spans ${phone.left}..${phone.right} of a ${phone.width}px window`);

      await w.page.setViewportSize({ width: 1440, height: 900 });
      await until("header back to one row", async () => Math.abs((await group()).headerHeight - 48) <= 1);
      const desktop = await group();
      if (desktop.height !== 32) throw new Error(`#zoomGroup is ${desktop.height}px tall, expected 32`);
      if (desktop.border !== "1px" || parseFloat(desktop.radius!) < 8) throw new Error(`#zoomGroup is not one bordered pill: border ${desktop.border}, radius ${desktop.radius}`);
      return "ok";
    } finally { await w.close(); }
  },
  // residual review R2: answering the approval box leaves the focus on the card's Cancel button, not on the page body
  async approvalFocus() {
    const w = await world([
      { before: [init, result("Blocked", [denial("npm test")])] }, { before: [init], hold: true, after: [result("All done")] },
      { before: [init, result("Blocked again", [denial("npm run build")])] },
    ]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      // the focus at the moment the approval box goes away, which is when the pressed button disappears
      await w.page.evaluate(() => {
        const box = document.getElementById("runApproval")!, seen: string[] = [];
        // only the change from shown to hidden counts: ending the run sets `hidden` again on a box that is already hidden
        new MutationObserver((records) => { for (const record of records) if (record.oldValue === null) seen.push(document.activeElement?.id || document.activeElement?.tagName || ""); }).observe(box, { attributes: true, attributeFilter: ["hidden"], attributeOldValue: true });
        (window as unknown as { focusAtDecision: string[] }).focusAtDecision = seen;
      });
      const answered = () => w.page.evaluate(() => (window as unknown as { focusAtDecision: string[] }).focusAtDecision);

      await sendRun(w, "Run the tests");
      await until("approval box", () => w.page.locator("#runApproval").isVisible());
      await w.page.click("#runApproval input[type=checkbox]");
      await w.page.click("#runApproval button.pri");
      await until("approval box answered", async () => (await answered()).length === 1);
      const afterAllow = (await answered())[0];
      if (afterAllow !== "runCancel") throw new Error(`after Allow the focus is on "${afterAllow}", expected runCancel`);
      await w.fake.release();
      await until("run done", async () => !(await w.page.locator("#runCard").isVisible()));

      await sendRun(w, "Build it");
      await until("approval box again", () => w.page.locator("#runApproval").isVisible());
      await w.page.click("#runApproval .actions button:not(.pri)");
      await until("approval box denied", async () => (await answered()).length === 2);
      const afterDeny = (await answered())[1];
      if (afterDeny !== "runCancel") throw new Error(`after Deny the focus is on "${afterDeny}", expected runCancel`);
      return "ok";
    } finally { await w.close(); }
  },
  // residual review R3: on a phone the approval text is read in full: it wraps instead of ending in an ellipsis
  async mobileApprovalText() {
    const command = "cat /Users/someone/projects/a-very-long-folder-name/another-long-folder-name/the-file-name-that-is-long.txt";
    const w = await world([{ before: [init, result("Blocked", [denial(command)])] }]);
    try {
      await w.page.setViewportSize({ width: 390, height: 844 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await sendRun(w, "Show the file");
      await until("approval box", () => w.page.locator("#runApproval").isVisible());
      await until("permission text", async () => (await w.page.textContent("#runMsg")) === "Claude needs your permission to continue.");
      const lines = await w.page.evaluate(() => {
        const card = document.getElementById("runCard")!.getBoundingClientRect();
        return [document.getElementById("runMsg")!, ...Array.from(document.querySelectorAll<HTMLElement>("#runApproval label"))].map((el) => {
          const style = getComputedStyle(el);
          return { name: el.id || (el.textContent ?? "").slice(0, 30), scroll: el.scrollWidth, client: el.clientWidth, overflow: style.textOverflow, wrap: style.whiteSpace, past: el.getBoundingClientRect().right - card.right };
        });
      });
      const problems = lines.filter((line) => line.scroll > line.client || line.overflow === "ellipsis" || line.wrap === "nowrap" || line.past > 0.5);
      if (problems.length) throw new Error(`text clipped on a phone: ${JSON.stringify(problems)}`);
      return "ok";
    } finally { await w.close(); }
  },
  // residual review R4: "Running…" is written to the status line while the run card is on screen, so it is announced
  async runningAnnounced() {
    const w = await world([{ before: [init], hold: true, after: [result("All done")] }]);
    try {
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      await until("ask box", () => w.page.locator("#ask").isVisible());
      await spyOnRunMsg(w.page);
      await sendRun(w, "Make it blue");
      await until("Cancel button", () => w.page.locator("#runCancel").isVisible());
      const writes = await w.page.evaluate(() => (window as unknown as { runMsgWrites: { text: string; visible: boolean }[] }).runMsgWrites.filter((write) => write.text === "Running…"));
      if (writes.length === 0) throw new Error("\"Running…\" was never written to #runMsg");
      if (writes.some((write) => !write.visible)) throw new Error(`"Running…" was written while the run card was hidden: ${JSON.stringify(writes)}`);
      await w.fake.release();
      return "ok";
    } finally { await w.close(); }
  },
  // the bar keeps the controls used all the time; the rest is in the "⋯" menu, which says with a dot when something in it is not at its default
  async topBarMenu() {
    const w = await world([{ before: [init] }]);
    try {
      const problems: string[] = [];
      const visible = (sel: string) => w.page.locator(sel).isVisible();
      const text = (sel: string) => w.page.evaluate((s: string) => document.querySelector(s)!.textContent, sel);
      await w.page.goto(w.base + "/");
      await until("nodes drawn", async () => (await w.page.locator(".node").count()) > 0);
      // the counts: a part that is zero is not shown
      const plain = await text("#legend");
      if (/unexplored|changed/.test(plain ?? "")) problems.push(`the counts show a zero part: "${plain}"`);
      if (await visible("#changesBadge")) problems.push("Changes has a count when nothing changed");

      // a map with a changed screen, an unexplored branch, a "before" and two flows
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      map.flows.push({ id: "other", title: "Other", color: "#6fcf97" });
      map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next", status: "changed", previous: "screens/a1-home.png" }, { ...map.screens[0], id: "a3-other", title: "Other", flow: "other" });
      map.frontier = [{ from: "a2-next", action: "open settings" }];
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await until("the page reloads with the new map", async () => (await w.page.locator(".node").count()) === 3);
      const counts = await text("#legend");
      if (counts !== "3 screens · 1 unexplored branch · 1 changed") problems.push(`the counts are "${counts}"`);
      if ((await text("#changesBadge")) !== "1" || !(await visible("#changesBadge"))) problems.push("Changes does not show the number of changed screens");

      // the bar and the closed menu
      const onBar = ["#q", "#flowSel", "#zoomGroup", "#compareGroup", "#changesBtn", "#topMoreBtn"], inMenu = ["#edgesBtn", "#flowsBtn", "#navBtn"];
      for (const sel of onBar) if (!(await visible(sel))) problems.push(`${sel} is not on the bar`);
      for (const sel of inMenu) if (await visible(sel)) problems.push(`${sel} is on the bar, it belongs in the menu`);
      const attr = (sel: string, name: string) => w.page.getAttribute(sel, name);
      if ((await attr("#topMoreBtn", "aria-haspopup")) !== "menu" || (await attr("#topMoreBtn", "aria-expanded")) !== "false" || (await attr("#topMoreBtn", "aria-label")) !== "More options") problems.push("the ⋯ button is not a closed menu button named More options");
      if (await visible("#topMoreDot")) problems.push("the dot shows with everything at its default");
      // selected is not amber
      const amber = await w.page.evaluate(() => { const b = document.querySelector("#compareGroup button.active")!, c = getComputedStyle(b); return `${c.color} ${c.backgroundColor}`.includes("232, 176, 74"); });
      if (amber) problems.push("the selected button of the compare group is amber");

      // the open menu: roles, order and focus
      await w.page.click("#topMoreBtn");
      if (!(await visible("#topMoreMenu")) || (await attr("#topMoreBtn", "aria-expanded")) !== "true") problems.push("clicking ⋯ does not open the menu");
      if ((await attr("#topMoreMenu", "role")) !== "menu" || (await attr("#edgesBtn", "role")) !== "menuitemcheckbox" || (await attr("#edgesBtn", "aria-checked")) !== "true") problems.push("the menu or Connections do not use the menu and menuitemcheckbox roles");
      if (!(await w.page.evaluate(() => document.getElementById("topMoreMenu")!.contains(document.activeElement)))) problems.push("opening the menu does not move the focus into it");
      const order = await w.page.evaluate(() => Array.from(document.querySelectorAll("#topMoreMenu > *")).map((n) => n.id || n.getAttribute("role")).join(","));
      if (order !== "edgesBtn,flowsBtn,collapseBtn,groupBtn,resetBtn,separator,copyTop,navBtn") problems.push(`the menu items are in this order: ${order}`);
      await w.page.keyboard.press("ArrowDown");
      if ((await w.page.evaluate(() => document.activeElement?.id)) !== "flowsBtn") problems.push("ArrowDown does not go to the next item");
      await w.page.keyboard.press("End");
      if ((await w.page.evaluate(() => document.activeElement?.id)) !== "navBtn") problems.push("End does not go to the last visible item");

      // Connections off: the checkbox and the dot say so, and the menu stays open
      await w.page.click("#edgesBtn");
      if ((await attr("#edgesBtn", "aria-checked")) !== "false" || !(await visible("#topMoreDot")) || !(await visible("#topMoreMenu"))) problems.push("hiding the connections does not show the dot and keep the menu open");
      await w.page.click("#edgesBtn");
      if (await visible("#topMoreDot")) problems.push("the dot stays after the connections are shown again");

      // Esc closes and returns the focus; a click outside closes
      await w.page.keyboard.press("Escape");
      if (await visible("#topMoreMenu") || !(await w.page.evaluate(() => document.activeElement?.id === "topMoreBtn"))) problems.push("Esc does not close the menu and focus ⋯");
      await w.page.click("#topMoreBtn");
      await w.page.click("#title");
      if (await visible("#topMoreMenu")) problems.push("a click outside does not close the menu");

      // Flows: the item closes the menu and opens its list; hiding a flow is noted in the menu and with the dot
      await w.page.click("#topMoreBtn");
      await w.page.click("#flowsBtn");
      if (await visible("#topMoreMenu") || !(await visible("#flowsPop"))) problems.push("Flows does not close the menu and open its list");
      await w.page.click("#flowsPop label:nth-of-type(2) input");
      await until("the flow is hidden", async () => (await w.page.locator(".node").count()) === 2);
      if (!(await visible("#topMoreDot"))) problems.push("the dot does not show with a flow hidden");
      await w.page.click("#topMoreBtn");
      if ((await text("#flowsNote")) !== "1 hidden") problems.push("the menu does not say how many flows are hidden");
      await w.page.keyboard.press("Escape");

      // every item, for the order and the separator
      await w.page.evaluate(() => { for (const id of ["collapseBtn", "groupBtn", "resetBtn", "copyTop"]) document.getElementById(id)!.hidden = false; });
      await w.page.click("#topMoreBtn");
      const all = await w.page.evaluate(() => Array.from(document.querySelectorAll("#topMoreMenu [role^=menuitem]")).filter((b) => b.checkVisibility()).map((b) => b.id).join(","));
      if (all !== "edgesBtn,flowsBtn,collapseBtn,groupBtn,resetBtn,copyTop,navBtn") problems.push(`with every item shown the menu has: ${all}`);
      if (problems.length) throw new Error(problems.join("; "));
      return "ok";
    } finally { await w.close(); }
  },
  // the Connections button hides every edge (line, arrowhead, label) without redrawing the map, remembers the choice per browser, and E toggles it
  async connectionsToggle() {
    const w = await world([{ before: [init] }]);
    try {
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      const screen = (id: string) => ({ ...map.screens[0], id, title: id });
      map.screens = [screen("a1-home"), screen("a2-next"), screen("a3-last")];
      map.edges = [
        { from: "a1-home", to: "a2-next", action: "tap start", at: { x: 0, y: 0, w: 1, h: 1 } },
        { from: "a2-next", to: "a3-last", action: "tap continue", at: { x: 0, y: 0, w: 1, h: 1 } },
      ];
      map.frontier = [{ from: "a3-last", action: "open settings" }];
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await w.page.setViewportSize({ width: 1440, height: 900 });
      await w.page.goto(w.base + "/");
      const ready = async () => (await w.page.locator(".node").count()) === 3;
      await until("three nodes drawn", ready);
      await new Promise((r) => setTimeout(r, 1000));  // the map file was just written: the page may still reload once, which would close the menu
      await until("three nodes drawn after the reload", ready);
      // what is on screen: edge lines and labels (the unexplored stub and its label are not connections yet), screens, their title tags and the flow headings
      const look = () => w.page.evaluate(() => {
        const shown = (el: Element) => { const b = el.getBoundingClientRect(); return el.checkVisibility() && (b.width > 0 || b.height > 0); };
        const count = (sel: string) => Array.from(document.querySelectorAll(sel)).filter(shown).length;
        return {
          pressed: document.getElementById("edgesBtn")?.getAttribute("aria-checked") ?? "missing",
          edgeLines: count('#svg > path:not([stroke="#e0a63a"])'), edgeLabels: count(".lab:not(.f)"),
          nodes: count(".node"), tags: count(".node .tag"), zones: count(".zone"), frontier: count(".lab.f"),
        };
      });
      const start = await look();
      if (start.pressed !== "true") throw new Error(`by default aria-checked is ${start.pressed}, expected true`);
      if (start.edgeLines < 2 || start.edgeLabels !== 2) throw new Error(`by default the edges are not drawn: ${JSON.stringify(start)}`);
      if (start.nodes !== 3 || start.zones < 1 || start.frontier !== 1) throw new Error(`the fixture is not what the scenario expects: ${JSON.stringify(start)}`);
      const hiddenState = { ...start, pressed: "false", edgeLines: 0, edgeLabels: 0 };
      const expectHidden = async (when: string) => {
        const now = await look();
        if (JSON.stringify(now) !== JSON.stringify(hiddenState)) throw new Error(`${when}: expected ${JSON.stringify(hiddenState)}, got ${JSON.stringify(now)}`);
      };

      await w.page.click("#topMoreBtn");
      await w.page.click("#edgesBtn");
      await expectHidden("after clicking Connections");
      if (!(await w.page.locator("#topMoreMenu").isVisible())) throw new Error("the menu closed when a checkbox was toggled");
      await w.page.click("#edgesBtn");
      await w.page.keyboard.press("Escape");
      const again = await look();
      if (JSON.stringify(again) !== JSON.stringify(start)) throw new Error(`clicking again did not restore the map: ${JSON.stringify(again)} vs ${JSON.stringify(start)}`);

      await w.page.keyboard.press("e");
      await expectHidden("after pressing E");
      await w.page.locator("#q").focus();
      await w.page.keyboard.press("e");
      await w.page.fill("#q", "");
      await expectHidden("after typing an e in the search box");

      await w.page.reload();
      await until("three nodes drawn after the reload", ready);
      await expectHidden("after a reload");
      await w.page.evaluate(() => localStorage.clear());
      await w.page.reload();
      await until("three nodes drawn after clearing the storage", ready);
      const cleared = await look();
      if (JSON.stringify(cleared) !== JSON.stringify(start)) throw new Error(`with the storage cleared the connections are not shown: ${JSON.stringify(cleared)}`);

      await w.page.addInitScript(() => {
        const refuse = () => { throw new DOMException("blocked", "SecurityError"); };
        Storage.prototype.getItem = refuse;
        Storage.prototype.setItem = refuse;
      });
      await w.page.reload();
      await until("three nodes drawn with the storage blocked", ready);
      const blocked = await look();
      if (JSON.stringify(blocked) !== JSON.stringify(start)) throw new Error(`with the storage blocked the connections are not shown: ${JSON.stringify(blocked)}`);
      return "ok";
    } finally { await w.close(); }
  },
  // The label of an arrow that passes over a piece is not drawn on that piece, a short label stays on one line, and a tall piece
  // (one with many tags) does not reach the piece under it
  async edgeLabelsClearOfPieces() {
    const root = await mkdtemp(join(tmpdir(), "fe-labels-"));
    const folder = await buildPiecesMap(root, {
      nodes: [piece("a", "Main"), piece("b", "Main", { tags: ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"] }), piece("c", "Main")],
      edges: [{ from: "a", to: "b", label: "asks for it", kind: "call" }, { from: "b", to: "c", label: "stores it", kind: "write" }, { from: "a", to: "c", label: "reads the scores in time", kind: "read" }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(base + "/");
      await until("three labels drawn", async () => page.evaluate(() => document.querySelectorAll("#canvas button.lab").length === 3));
      const problems = await page.evaluate(() => {
        const box = (n: Element) => n.getBoundingClientRect();
        const nodes = Array.from(document.querySelectorAll("#canvas .node")), found: string[] = [];
        nodes.forEach((n, i) => nodes.slice(i + 1).forEach((m) => {
          const a = box(n), b = box(m);
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) found.push(`the piece ${n.id} is drawn over the piece ${m.id}`);
        }));
        document.querySelectorAll("#canvas button.lab").forEach((lab) => {
          const l = box(lab);
          const under = nodes.find((n) => { const r = box(n); return l.left < r.right && l.right > r.left && l.top < r.bottom && l.bottom > r.top; });
          if (under) found.push(`"${lab.textContent}" is drawn over the piece ${under.id}`);
          if (l.height > 1.9 * parseFloat(getComputedStyle(lab).lineHeight) + 10) found.push(`"${lab.textContent}" wraps to ${Math.round(l.height)}px high`);
        });
        return found;
      });
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The reading panel of a piece with an inside offers the entry the card has: a button that closes the panel and shows only that inside
  async readerOpensInside() {
    const root = await mkdtemp(join(tmpdir(), "fe-reader-"));
    const folder = await buildPiecesMap(root, {
      nodes: [piece("top", "Top", { opens: "Inside" }), piece("leaf", "Top"), piece("a", "Inside"), piece("b", "Inside"), piece("plain", "Top")],
      edges: [{ from: "top", to: "leaf", label: "x", kind: "call" }, { from: "a", to: "b", label: "y", kind: "call" }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 5));
      const readerButtons = () => page.evaluate(() => Array.from(document.querySelectorAll("#reader header button")).map((b) => b.textContent));
      await page.evaluate(() => openNav("top"));
      await until("reader open", async () => page.evaluate(() => !document.getElementById("reader")!.hidden));
      const withInside = await readerButtons();
      if (!withInside.includes("Open · 2 pieces inside")) throw new Error(`the reader of a piece with an inside has no entry: ${JSON.stringify(withInside)}`);
      await page.evaluate(() => openNav("plain"));
      await until("reader of the other piece", async () => page.evaluate(() => document.getElementById("reader")!.dataset.piece === "plain"));
      const without = await readerButtons();
      if (without.some((t) => (t ?? "").startsWith("Open"))) throw new Error(`a piece with no inside offers one: ${JSON.stringify(without)}`);
      await page.evaluate(() => openNav("top"));
      await until("reader back on top", async () => page.evaluate(() => document.getElementById("reader")!.dataset.piece === "top"));
      await page.evaluate(() => (Array.from(document.querySelectorAll("#reader header button")).find((b) => b.textContent?.startsWith("Open")) as HTMLElement).click());
      await until("the inside is shown and the reader closed", async () => page.evaluate(() => document.getElementById("reader")!.hidden && /inside/i.test(document.getElementById("crumbs")!.textContent ?? "")));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // Finishing a tour that went into another view puts the flows back and shows them again: the board is not left looking at empty space
  async tourFinishShowsTheMap() {
    const root = await mkdtemp(join(tmpdir(), "fe-tour-"));
    const chain = Array.from({ length: 12 }, (_, i) => `n${i}`);
    const folder = await buildPiecesMap(root, {
      nodes: [piece("top", "Top", { opens: "Inside" }), piece("leaf", "Top"), ...chain.map((id) => piece(id, "Inside"))],
      edges: [{ from: "top", to: "leaf", label: "x", kind: "call" }, ...chain.slice(1).map((id, i) => ({ from: chain[i], to: id, label: "y", kind: "call" }))],
      walkthroughs: [{ id: "t", title: "T", steps: chain.slice(1).map((id, i) => ({ piece: id, from: chain[i], title: id, note: "n" })) }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 14));
      await page.evaluate(() => tourStart());
      for (let i = 0; i < 11; i++) {
        await page.evaluate(() => (Array.from(document.querySelectorAll("#tour .tbtns button")).find((b) => /Next|Finish/.test(b.textContent ?? "")) as HTMLElement).click());
      }
      await until("tour closed", async () => page.evaluate(() => document.getElementById("tour")!.hidden));
      await new Promise((r) => setTimeout(r, 700));  // the camera animates
      const shown = await page.evaluate(() => {
        const view = document.getElementById("view")!.getBoundingClientRect();
        return ["top", "leaf"].map((id) => { const r = nodeEl(id)?.getBoundingClientRect(); return !!r && r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom; });
      });
      if (shown.includes(false)) throw new Error(`after the tour the pieces of the top view are outside the window: ${JSON.stringify(shown)}`);
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The reading panel does not cover what the page shows: a sheet (Glossary, Cards, Critical) and the free width of the board stop at its edge
  async readerLeavesRoomForTheView() {
    const root = await mkdtemp(join(tmpdir(), "fe-room-"));
    const folder = await buildPiecesMap(root, {
      nodes: [piece("top", "Top", { opens: "Inside" }), piece("a", "Inside"), piece("b", "Inside")], edges: [{ from: "a", to: "b", label: "y", kind: "call" }],
      glossary: [{ id: "g", term: "term", def: "A word." }, { id: "h", term: "other", def: "Another word." }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 3));
      await page.evaluate(() => openNav("top"));
      await until("reader open", async () => page.evaluate(() => !document.getElementById("reader")!.hidden));
      await page.evaluate(() => setView("glossary"));
      const m = await page.evaluate(() => ({ sheet: document.getElementById("sheet")!.getBoundingClientRect().right, reader: document.getElementById("reader")!.getBoundingClientRect().left, open: !document.getElementById("reader")!.hidden, free: visibleW(), view: document.getElementById("view")!.clientWidth, readerW: document.getElementById("reader")!.offsetWidth }));
      if (!m.open) throw new Error("the reader closed when the view changed");
      if (m.sheet > m.reader + 1) throw new Error(`the sheet reaches x=${m.sheet} and the reader starts at x=${m.reader}: the reader covers it`);
      if (m.free > m.view - m.readerW) throw new Error(`the board counts ${m.free}px free with the reader open, but only ${m.view - m.readerW}px are`);
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The page of a piece is a panel the reader resizes with a real pointer on its left edge (above the iframe) or with the arrow keys on the handle: between 360 px and 80% of the window,
  // the canvas keeps what is left, and the width stays for the next piece and after Close. Below 900 px the panel takes the whole window, with no handle and Close reachable.
  async readerPanelResizes() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, { nodes: [piece("a", "Main"), piece("b", "Main")], edges: [{ from: "a", to: "b", label: "y", kind: "call" }],
      glossary: [{ id: "g", term: "term", def: "A word." }] }));
    const page = w.page, WINDOW = 1440;
    const setView = (view: string) => page.evaluate((v: string) => (globalThis as unknown as { setView(v: string): void }).setView(v), view);
    // the panel is `px` wide and the board counts as free what is left of the canvas
    const widthIs = async (what: string, px: number) => {
      await until(`${what}: the panel is ${px}px wide`, async () => Math.abs((await readerWidth(page)) - px) <= 1, 1500).catch(() => null);
      const [now, free, view] = [await readerWidth(page), await freeWidth(page), await page.evaluate(() => document.getElementById("view")!.clientWidth)];
      if (Math.abs(now - px) > 1) say(`${what}: the panel is ${now}px wide, expected ${px}px`);
      else if (Math.abs(free - (view - px - 24)) > 1) say(`${what}: the board counts ${free}px free, expected ${view - px - 24}px (the canvas ${view}px, the panel ${px}px and a margin of 24px)`);
    };
    try {
      await until("the pieces are drawn", () => page.evaluate(() => document.querySelectorAll("#canvas .node").length >= 2));
      await openPage(page, "a");
      await until("the page of a opens", () => page.evaluate(() => !document.getElementById("reader")!.hidden));
      if (!(await page.locator(READER_HANDLE).count())) throw new Error(`the page of a piece has no handle (no element with role "separator" labelled "Resize the page of the piece")`);
      if ((await page.getAttribute(READER_HANDLE, "tabindex")) !== "0") say("the handle is not focusable (tabindex is not 0)");

      await dragReaderHandle(page, 700);
      await widthIs("dragging the edge to x=700", WINDOW - 700);
      await setView("glossary");  // a sheet stops at the edge of the panel
      const edges = await page.evaluate(() => ({ sheet: document.getElementById("sheet")!.getBoundingClientRect().right, reader: document.getElementById("reader")!.getBoundingClientRect().left }));
      if (edges.sheet > edges.reader + 1) say(`with the panel at 740px the Glossary sheet reaches x=${edges.sheet} and the panel starts at x=${edges.reader}`);
      await setView("explain");
      await dragReaderHandle(page, 0);
      await widthIs("dragging the edge past the left of the window", Math.round(WINDOW * 0.8));
      await dragReaderHandle(page, WINDOW - 10);
      await widthIs("dragging the edge past the minimum", 360);

      await page.locator(READER_HANDLE).focus();
      await page.keyboard.press("ArrowRight");
      await widthIs("ArrowRight at the minimum", 360);
      for (const [key, px] of [["ArrowLeft", 384], ["ArrowLeft", 408], ["ArrowLeft", 432], ["ArrowRight", 408], ["ArrowLeft", 432]] as const) {
        await page.keyboard.press(key);
        await widthIs(`${key} on the handle`, px);
      }

      await openPage(page, "b");  // the next piece, and then the same panel closed and opened again
      await until("the page of b opens", () => page.evaluate(() => document.getElementById("reader")!.dataset.piece === "b"));
      await widthIs("the next piece", 432);
      await pressButton(page, "Close");
      await openPage(page, "a");
      await until("the page of a opens again", () => page.evaluate(() => !document.getElementById("reader")!.hidden));
      await widthIs("the page reopened after Close", 432);

      await page.setViewportSize({ width: 800, height: 700 });
      await until("the panel takes the narrow window", async () => (await readerWidth(page)) === 800, 1500).catch(() => null);
      const narrow = await page.evaluate((selector: string) => {
        const close = Array.from(document.querySelectorAll("#reader header button")).find((b) => b.textContent?.trim() === "Close") as HTMLElement | undefined, c = close?.getBoundingClientRect();
        return { width: document.getElementById("reader")!.offsetWidth, handle: !!document.querySelector(selector)?.getClientRects().length,
          closeReachable: !!close && !!c && c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight && document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2)?.closest("button") === close };
      }, READER_HANDLE);
      if (narrow.width !== 800) say(`at 800px of window the panel is ${narrow.width}px wide, expected the whole window`);
      if (narrow.handle) say("at 800px of window the handle is still shown");
      if (!narrow.closeReachable) say("at 800px of window the Close button is not inside the window or something covers it");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The piece that is selected stays in the part of the canvas the panel leaves free, on the atlas and on the drawing of the story: when its page opens (the canvas moves only if the
  // panel covers it) and when the panel is widened. Close and Escape give the canvas its whole room again.
  async readerKeepsTheSelectedPieceInView() {
    const problems: string[] = [];
    const cases = [
      { name: "atlas", story: false, source: { nodes: ["a", "b", "c", "d"].map((id) => piece(id, "Main")), edges: [["a", "b"], ["b", "c"], ["c", "d"]].map(([from, to]) => ({ from, to, label: "y", kind: "call" })) } },
      { name: "story", story: true, source: await readExample("evals-story") },
    ];
    for (const { name, story, source } of cases) {
      const root = await storyRoot(), w = await openedMap(root, await buildPiecesMap(root, source)), page = w.page;
      const say = (problem: string) => problems.push(`${name}: ${problem}`);
      const pieces = () => page.evaluate((onStory: boolean) => Array.from(document.querySelectorAll<HTMLElement>(onStory ? "#storyDrawing .sbox[data-piece]" : "#canvas .node"))
        .map((e) => ({ id: onStory ? e.dataset.piece! : e.id.replace(/^node-/, ""), left: e.getBoundingClientRect().left })).sort((a, b) => a.left - b.left), story);
      const boxOf = (id: string) => page.evaluate(({ id, onStory }: { id: string; onStory: boolean }) => {
        const e = onStory ? document.querySelector(`#storyDrawing .sbox[data-piece="${id}"]`) : document.getElementById("node-" + id), r = e?.getBoundingClientRect();
        return { left: r?.left ?? 0, right: r?.right ?? 0, panel: document.getElementById("reader")!.getBoundingClientRect().left, view: document.getElementById("view")!.getBoundingClientRect().left };
      }, { id, onStory: story });
      // the canvas is at rest when the piece stops moving (the move is animated)
      const atRest = async (id: string) => { let last = ""; for (let i = 0; i < 20; i++) { const now = JSON.stringify(await boxOf(id)); if (now === last) return; last = now; await new Promise((r) => setTimeout(r, 200)); } };
      const inFreePart = async (what: string, id: string) => {
        await atRest(id);
        const b = await boxOf(id);
        if (b.left < b.view - 1 || b.right > b.panel + 1) say(`${what}: the piece ${id} is at x=${Math.round(b.left)}..${Math.round(b.right)} and the free part of the canvas is x=${Math.round(b.view)}..${Math.round(b.panel)}`);
      };
      const open = async (id: string) => { await openPage(page, id); await until(`the page of ${id} opens`, () => page.evaluate((x: string) => document.getElementById("reader")!.dataset.piece === x, id)); };
      try {
        await until("the map is drawn", () => (story ? storyIsShown(page) : page.evaluate(() => document.querySelectorAll("#canvas .node").length >= 4)));
        const room = await freeWidth(page), order = await pieces(), left = order[0]!.id, right = order.at(-1)!.id;
        if (left === right) { say("fixture: the pieces are not laid out side by side"); continue; }

        const before = await boxOf(left);
        await open(left);
        await atRest(left);
        const after = await boxOf(left);
        if (before.right + 24 > after.panel) say(`fixture: the leftmost piece ${left} is already under the panel at its default width`);
        else if (Math.abs(after.left - before.left) > 1) say(`the canvas moved (${Math.round(before.left)} to ${Math.round(after.left)}) to show the piece ${left}, which the panel did not cover`);

        await open(right);
        await inFreePart(`opening the page of ${right}`, right);
        if (await dragReaderHandle(page, 440)) await inFreePart(`widening the panel to 1000px with ${right} selected`, right);
        else say("the page of a piece has no handle to resize it");

        for (const how of ["the Close button", "Escape"]) {
          if (how === "Escape") await open(right);
          if (how === "Escape") await page.keyboard.press("Escape"); else await pressButton(page, "Close");
          const closed = await page.evaluate(() => ({ shown: document.getElementById("reader")!.getClientRects().length > 0 }));
          if (closed.shown) say(`${how} did not close the page`);
          const free = await freeWidth(page);
          if (Math.abs(free - room) > 1) say(`after ${how} the board counts ${free}px free, expected the ${room}px it had before the page opened`);
        }
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // With the reading panel open the sheets use the room the sheet has: wide Critical cards with labelled chips, and the Glossary as a definition list
  async sheetsFitBesideTheReader() {
    const root = await mkdtemp(join(tmpdir(), "fe-sheets-"));
    const folder = await buildPiecesMap(root, {
      nodes: [piece("top", "Top", { opens: "Inside" }), piece("a", "Inside"), piece("b", "Inside")], edges: [{ from: "a", to: "b", label: "y", kind: "call" }],
      risks: [{ id: "r", title: "Risk title", severity: "high", why: "It breaks.", evidence: "verified", nodes: ["a"] }],
      decisions: [{ id: "d", title: "Decision title", why: "It was cheaper.", evidence: "deduced", nodes: ["a"] }],
      glossary: [{ id: "g", term: "term", def: "A word." }, { id: "h", term: "other", def: "Another word." }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1750, height: 1000 } });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 3));
      await page.evaluate(() => openNav("top"));
      await until("reader open", async () => page.evaluate(() => !document.getElementById("reader")!.hidden));
      const problems: string[] = [];

      await page.evaluate(() => setView("critical"));
      const critical = await page.evaluate(() => {
        const text = (sel: string) => document.querySelector(sel)?.textContent ?? null;
        return { width: document.querySelector("#sheet .it.high")?.getBoundingClientRect().width ?? 0,
          title: text("#sheet .it.high b"), severity: text("#sheet .it.high .chip.sev"), evidence: text("#sheet .it.high .chip.ev"), decisionEvidence: text("#sheet .it.low .chip.ev") };
      });
      if (critical.width < 300) problems.push(`A1: a Critical card is ${Math.round(critical.width)}px wide with the reader open, expected at least 300px`);
      const chips = { title: "Risk title", severity: "high", evidence: "checked against the code", decisionEvidence: "deduced, not checked" };
      for (const [key, expected] of Object.entries(chips) as [keyof typeof chips, string][]) {
        if (critical[key] !== expected) problems.push(`A2: ${key} is ${JSON.stringify(critical[key])}, expected ${JSON.stringify(expected)} (the severity and the evidence are chips of their own, the title is only the title)`);
      }

      await page.evaluate(() => setView("glossary"));
      const glossary = await page.evaluate(() => {
        const dt = document.querySelector("#sheet dl dt")?.getBoundingClientRect(), dd = document.querySelector("#sheet dl dd")?.getBoundingClientRect();
        return { cards: document.querySelectorAll("#sheet .it").length, terms: document.querySelectorAll("#sheet dl dt").length, defs: document.querySelectorAll("#sheet dl dd").length,
          twoColumns: !!dt && !!dd && dt.right <= dd.left + 1 && Math.abs(dt.top - dd.top) < 8, sheet: document.getElementById("sheet")!.getBoundingClientRect().right, reader: document.getElementById("reader")!.getBoundingClientRect().left };
      });
      if (glossary.cards) problems.push(`A3: the Glossary still holds ${glossary.cards} cards (.it)`);
      if (glossary.terms !== 2 || glossary.defs !== 2) problems.push(`A3: the Glossary has ${glossary.terms} dt and ${glossary.defs} dd in a dl, expected 2 and 2`);
      else if (!glossary.twoColumns) problems.push("A3: the term and its definition are not side by side");
      if (glossary.sheet > glossary.reader + 1) problems.push(`A3: the Glossary sheet reaches x=${glossary.sheet} and the reader starts at x=${glossary.reader}`);

      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The page of a piece is shown in the iframe of the reader: a click on a UML diagram opens it big in an overlay that can be zoomed and closed
  async umlDiagramEnlarges() {
    const root = await mkdtemp(join(tmpdir(), "fe-uml-"));
    const folder = await buildPiecesMap(root, { nodes: [piece("a", "Main"), piece("b", "Main")], edges: [{ from: "a", to: "b", label: "x", kind: "call" }] });
    // the shape Mermaid writes: width 100% with a max-width in style, so the page CSS (max-width:100%) and the viewBox decide the size
    await mkdir(join(folder, "uml"));
    await writeFile(join(folder, "uml", "big.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 3000px;" viewBox="0 0 3000 2000"><rect width="3000" height="2000" fill="#345"/></svg>');
    await writeFile(join(folder, "pieces.json"), JSON.stringify({ title: "Scenario", walkthroughs: [], cards: [], risks: [], decisions: [], glossary: [], edges: [{ from: "a", to: "b", label: "x", kind: "call" }],
      nodes: [piece("a", "Main", { uml: [{ title: "Big flow", kind: "secuencia", file: "uml/big.svg" }] }), piece("b", "Main")] }));
    await skillCli(["pieces", folder]);
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 2));
      await page.evaluate(() => openNav("a"));
      const pageOfPiece = () => page.frames().find((f) => f.url().endsWith("a.html"));
      await until("the piece page has its diagram", async () => (await pageOfPiece()?.evaluate(() => !!document.querySelector(".uml .box svg"))) === true);
      const frame = pageOfPiece()!;
      const problems: string[] = [];
      const wait = () => new Promise((r) => setTimeout(r, 200));
      // the enlarged diagram: is the overlay visible, and how big is the diagram in it, against the window of the page
      const shown = () => frame.evaluate(() => {
        const dialog = document.querySelector("[role=dialog]"), r = dialog?.querySelector("svg")?.getBoundingClientRect();
        return { open: !!dialog && getComputedStyle(dialog).visibility !== "hidden" && dialog.getClientRects().length > 0, w: r?.width ?? 0, h: r?.height ?? 0, winW: innerWidth, winH: innerHeight };
      });
      const open = async () => { await frame.click(".uml .box svg"); await wait(); };
      const press = async (name: string) => { await frame.getByRole("button", { name }).click(); await wait(); };
      const scrolls = () => frame.evaluate(() => {  // some element of the overlay is larger than its box and moves when scrolled
        const dialog = document.querySelector("[role=dialog]")!;
        const box = [dialog, ...dialog.querySelectorAll("*")].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1);
        if (!box) return false;
        box.scrollLeft = 100;
        return box.scrollLeft > 0;
      });

      // the reader panel: its iframe is the window of the piece page; the enlarged view must take the whole browser window and give the panel back
      const readerRect = () => page.evaluate(() => {
        const r = document.querySelector("#reader iframe")!.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, winW: innerWidth, winH: innerHeight };
      });
      const iframeOnTop = (points: number[][]) => page.evaluate((at: number[][]) => at.map(([x, y]) => document.elementFromPoint(x!, y!) === document.querySelector("#reader iframe")), points);
      const panel = await readerRect();
      await frame.evaluate(() => { Object.assign(window, { marker: "same page" }); });
      const panelBack = async (how: string) => {
        const back = await readerRect();
        if (["x", "y", "w", "h"].some((k) => Math.abs(back[k as "x"] - panel[k as "x"]) > 1)) problems.push(`4: after ${how} the reader is ${Math.round(back.w)}x${Math.round(back.h)} at (${Math.round(back.x)},${Math.round(back.y)}), expected its panel ${Math.round(panel.w)}x${Math.round(panel.h)} at (${Math.round(panel.x)},${Math.round(panel.y)})`);
        if (!(await frame.evaluate(() => "marker" in window))) problems.push(`4: after ${how} the piece page was loaded again, expected it as it was`);
      };

      if ((await shown()).open) problems.push("1: the overlay is open before any click");
      await open();
      const fit = await shown();
      if (!fit.open) problems.push("1: a click on the diagram did not open an overlay (role=dialog)");
      else {
        if (fit.w > fit.winW + 1 || fit.h > fit.winH + 1) problems.push(`1: the enlarged diagram is ${Math.round(fit.w)}x${Math.round(fit.h)} in a window of ${fit.winW}x${fit.winH}, expected it to fit`);
        if (fit.w < fit.winW / 2 && fit.h < fit.winH / 2) problems.push(`1: the enlarged diagram is ${Math.round(fit.w)}x${Math.round(fit.h)} in a window of ${fit.winW}x${fit.winH}, expected it to fill the window`);
        const cover = await readerRect();
        if (Math.abs(cover.x) > 1 || Math.abs(cover.y) > 1 || Math.abs(cover.w - cover.winW) > 1 || Math.abs(cover.h - cover.winH) > 1) {
          problems.push(`4: with the enlarged view open the reader is ${Math.round(cover.w)}x${Math.round(cover.h)} at (${Math.round(cover.x)},${Math.round(cover.y)}), expected the whole window ${cover.winW}x${cover.winH} at (0,0)`);
        }
        const points = [[cover.winW / 2, cover.winH / 2], [2, 2], [cover.winW - 2, cover.winH - 2], [50, 300]];
        const onTop = await iframeOnTop(points);
        if (onTop.some((hit) => !hit)) problems.push(`4: with the enlarged view open the reader is not the element on top at ${points.filter((_, i) => !onTop[i]).map(([x, y]) => `(${Math.round(x!)},${Math.round(y!)})`).join(" ")}`);
        // everything else is inert while the view is open, so a hit test never shows a wrong paint order: compare the stacking numbers
        const layers = await page.evaluate(() => {
          const z = (e: Element) => parseInt(getComputedStyle(e).zIndex) || 0, reader = document.getElementById("reader")!;
          const others = Array.from(document.body.children).filter((e) => e !== reader && getComputedStyle(e).position !== "static").map((e) => ({ name: e.id || e.tagName.toLowerCase(), z: z(e) }));
          return { iframe: z(reader.querySelector("iframe")!), header: z(reader.querySelector("header")!), reader: z(reader), others };
        });
        if (layers.iframe <= layers.header) problems.push(`4: with the enlarged view open the page of the piece (z-index ${layers.iframe}) is not above the header of the reader (z-index ${layers.header}), which is drawn over it`);
        const above = layers.others.filter((o) => o.z >= layers.reader);
        if (above.length) problems.push(`4: with the enlarged view open the reader (z-index ${layers.reader}) is not above ${above.map((o) => `${o.name} (z-index ${o.z})`).join(", ")}`);
        // the fit is computed once when the view opens: it must be the one of the big stage, not of the panel it grew from
        if (fit.h < cover.winH - 64 - 2 && fit.w < cover.winW - 32 - 2) problems.push(`4: the enlarged diagram is ${Math.round(fit.w)}x${Math.round(fit.h)} in a window of ${cover.winW}x${cover.winH}, expected it fitted to the whole window`);

        for (let i = 0; i < 4; i++) await press("Zoom in");
        const zoomedIn = await shown();
        if (zoomedIn.w <= fit.w + 1) problems.push(`2: Zoom in did not widen the diagram (${Math.round(fit.w)}px before, ${Math.round(zoomedIn.w)}px after)`);
        if (!(await scrolls())) problems.push("2: a diagram larger than the window cannot be scrolled");
        await press("Zoom out");
        const zoomedOut = await shown();
        if (zoomedOut.w >= zoomedIn.w - 1) problems.push(`2: Zoom out did not narrow the diagram (${Math.round(zoomedIn.w)}px before, ${Math.round(zoomedOut.w)}px after)`);
        await press("Reset");
        const reset = await shown();
        if (Math.abs(reset.w - fit.w) > 1) problems.push(`2: Reset left the diagram at ${Math.round(reset.w)}px, expected the fitted ${Math.round(fit.w)}px`);

        await frame.click("[role=dialog] svg"); await wait();
        if (!(await shown()).open) problems.push("3: a click on the enlarged diagram closed the overlay");
        await page.keyboard.press("Escape"); await wait();
        if ((await shown()).open) problems.push("3: Escape did not close the overlay");
        await panelBack("Escape");
        await open(); await press("Close");
        if ((await shown()).open) problems.push("3: the Close button did not close the overlay");
        await panelBack("Close");
        await open(); await frame.click("[role=dialog]", { position: { x: 3, y: fit.winH - 3 } }); await wait();
        if ((await shown()).open) problems.push("3: a click on the backdrop did not close the overlay");
      }
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // In a big map each lane starts after the real width of the one before it, so a narrow lane leaves no hole next to a wide one
  async lanesStartAfterTheRealWidthOfThePreviousLane() {
    const root = await mkdtemp(join(tmpdir(), "fe-lanes-"));
    const inView = (view: string, count: number) => Array.from({ length: count }, (_, i) => piece(`${view.toLowerCase()}-${i}`, view));
    // 31 pieces with no arrows, so every view is one band: Wide (6 columns of 4) takes lane 0, Narrow (1 column) lane 1, Third (2 columns) lane 2
    const folder = await buildPiecesMap(root, { nodes: [...inView("Wide", 24), ...inView("Narrow", 2), ...inView("Third", 5)], edges: [] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length === 31));
      const extent = await page.evaluate(() => {
        const out: Record<string, { left: number; right: number }> = {};
        for (const s of screens) {
          const card = document.getElementById(NODE_PREFIX + s.id)!;
          const box = out[s.flow] ??= { left: Infinity, right: -Infinity };
          box.left = Math.min(box.left, card.offsetLeft); box.right = Math.max(box.right, card.offsetLeft + card.offsetWidth);
        }
        return out;
      });
      const { narrow, third } = extent;
      if (!narrow || !third) throw new Error(`F1: expected the views narrow and third on the board, found ${Object.keys(extent).join(", ")}`);
      // the lane gap is 120px plus the 210px that ends every column; 20px of slack
      const hole = third.left - narrow.right;
      if (hole > 350) throw new Error(`F1: the hole between the narrow lane (right edge x=${narrow.right}) and the next lane (left edge x=${third.left}) is ${hole}px, expected at most 350px`);
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // Going inside a piece keeps the thread: the path from the top, each step a way back, and what the piece is
  async insideKeepsTheThread() {
    const root = await mkdtemp(join(tmpdir(), "fe-thread-"));
    const folder = await buildPiecesMap(root, {
      nodes: [piece("top", "Top", { opens: "Mid" }), piece("mid", "Mid", { opens: "Deep" }), piece("mid2", "Mid"), piece("d1", "Deep"), piece("d2", "Deep")],
      edges: [{ from: "mid", to: "mid2", label: "x", kind: "call" }, { from: "d1", to: "d2", label: "y", kind: "call" }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 5));
      await page.evaluate(() => { enterLevel(byId["top"]); });
      await page.evaluate(() => { enterLevel(byId["mid"]); });
      const crumbs = () => page.evaluate(() => ({ buttons: Array.from(document.querySelectorAll("#crumbs .ctrail button")).map((b) => b.textContent), current: document.querySelector("#crumbs .ctrail b")?.textContent ?? null, note: document.querySelector("#crumbs .cnote")?.textContent ?? "", flows: visibleFlows().map((f: { title: string }) => f.title) }));
      const deep = await crumbs();
      if (JSON.stringify(deep.buttons) !== JSON.stringify(["Top", "Mid"]) || deep.current !== "Deep") throw new Error(`the path inside two levels is ${JSON.stringify(deep)}, expected Top › Mid › Deep`);
      if (!deep.note.includes("Summary of mid.")) throw new Error(`the bar does not say what the piece is: ${JSON.stringify(deep.note)}`);
      await page.evaluate(() => (Array.from(document.querySelectorAll("#crumbs .ctrail button")).find((b) => b.textContent === "Mid") as HTMLElement).click());
      const mid = await crumbs();
      if (JSON.stringify(mid.flows) !== JSON.stringify(["Mid"]) || mid.current !== "Mid") throw new Error(`jumping to Mid shows ${JSON.stringify(mid)}`);
      await page.evaluate(() => (Array.from(document.querySelectorAll("#crumbs .ctrail button")).find((b) => b.textContent === "Top") as HTMLElement).click());
      const top = await crumbs();
      if (JSON.stringify(top.flows) !== JSON.stringify(["Top"]) || top.buttons.length) throw new Error(`jumping to Top shows ${JSON.stringify(top)}`);
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The reading panel of a piece on the map of a Claude session: no "Ask for a capture", and the node of the session can ask for its summary
  async sessionMapReader() {
    const root = await mkdtemp(join(tmpdir(), "fe-session-reader-"));
    const plainRoot = join(root, "plain");
    const sessionId = "aaaaaaaa-1111-2222-3333-444444444444";
    const folder = await buildPiecesMap(root, {
      nodes: [piece("session", "Sesión", { type: "actor", title: "Esta sesión" }), piece("other", "Sesión")], edges: [{ from: "session", to: "other", label: "x", kind: "call" }],
      session: { id: sessionId, cwd: "/tmp/project", day: "2026-11-23" } });
    const plainFolder = await buildPiecesMap(plainRoot, { nodes: [piece("a", "Main"), piece("b", "Main")], edges: [{ from: "a", to: "b", label: "x", kind: "call" }] });
    const dataDir = join(root, "data");
    // the real live files that /__flowmap-app/live reads: nothing about the state is stubbed
    const setLive = async (control: object, spentUsd: number) => {
      await mkdir(join(dataDir, "live"), { recursive: true });
      await writeFile(join(dataDir, "live", "index.json"), JSON.stringify({ [sessionId]: { folder: await realpath(folder), title: "Session", created: 1, last_seen: Date.now() / 1000 } }));
      await writeFile(join(dataDir, "live", "control.json"), JSON.stringify(control));
      await writeFile(join(dataDir, "live", "spend.json"), JSON.stringify({ day: new Date().toLocaleDateString("sv"), usd: spentUsd }));
    };
    await setLive({}, 0);
    const server = await createServer({ port: 0, dataDir });
    const base = `http://127.0.0.1:${server.port}`;
    const openMap = (path: string) => fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
    await fetch(base + "/");
    await openMap(folder);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
      const posts: unknown[] = [];
      await page.route("**/__flowmap-app/live/update", async (route: Route) => {  // the real handler would start a drainer that spends money
        posts.push(JSON.parse(route.request().postData() ?? "null"));
        await route.fulfill({ contentType: "application/json", body: await (await fetch(base + "/__flowmap-app/live")).text() });
      });
      const load = async () => { await page.goto(base + "/"); await until("pieces drawn", async () => page.evaluate(() => typeof screens !== "undefined" && screens.length >= 2)); };
      type Header = { ask: boolean; update: { disabled: boolean; title: string } | null; text: string };
      const header = () => page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll("#reader header button")) as HTMLButtonElement[];
        const update = buttons.find((b) => b.textContent === "Update summary");
        return { ask: buttons.some((b) => (b.textContent ?? "").startsWith("+ Ask")), update: update ? { disabled: update.disabled, title: update.title } : null, text: document.querySelector("#reader header")!.textContent ?? "" };
      });
      // the live state arrives after the panel opens: wait for what is expected, and report what is there when it does not come
      const reading = async (id: string, expected: (h: Header) => boolean): Promise<Header> => {
        await page.evaluate((x: string) => openNav(x), id);
        await until("reader of " + id, async () => page.evaluate((x: string) => document.getElementById("reader")!.dataset.piece === x, id));
        await until("header as expected", async () => expected(await header()), 2500).catch(() => undefined);
        return header();
      };
      const problems: string[] = [];

      await load();
      const other = await reading("other", (h) => !h.ask);
      if (other.ask) problems.push("C1: the reader of a piece of a session map offers \"+ Ask for a capture or a diagram\"");
      const root0 = await reading("session", (h) => !h.ask && h.update !== null);
      if (root0.ask) problems.push("C1: the reader of the node `session` offers \"+ Ask for a capture or a diagram\"");
      if (other.update) problems.push("C2: \"Update summary\" is shown for a piece that is not the node `session`");
      if (!root0.update) problems.push(`C2: no "Update summary" button in the reader of the node \`session\` (header: ${JSON.stringify(root0.text)})`);
      else if (root0.update.disabled) problems.push(`C2: "Update summary" is disabled for a followed, running session: ${JSON.stringify(root0.update.title)}`);
      else {
        await page.evaluate(() => (Array.from(document.querySelectorAll("#reader header button")).find((b) => b.textContent === "Update summary") as HTMLElement).click());
        await until("the update was requested", async () => posts.length > 0, 3000).catch(() => undefined);
        if (JSON.stringify(posts) !== JSON.stringify([{ id: sessionId }])) problems.push(`C2: clicking "Update summary" sent ${JSON.stringify(posts)}, expected one request with {"id":"${sessionId}"}`);
      }

      // each reason that stops an update shows next to the disabled button and in its title
      const causes: [string, object, number, string][] = [["not followed", { follow: { [sessionId]: false } }, 0, "not followed"], ["paused", { paused: true }, 0, "paused"], ["budget", { budget_usd: 1 }, 1, "budget"]];
      for (const [name, control, spentUsd, keyword] of causes) {
        await setLive(control, spentUsd);
        await load();
        const h = await reading("session", (x) => x.update !== null);
        if (!h.update) problems.push(`C2 (${name}): no "Update summary" button in the reader of the node \`session\``);
        else if (!h.update.disabled) problems.push(`C2 (${name}): "Update summary" is enabled`);
        else if (!h.update.title.toLowerCase().includes(keyword) || !h.text.toLowerCase().includes(keyword)) problems.push(`C2 (${name}): the reason is not shown as "${keyword}" in the title (${JSON.stringify(h.update.title)}) and next to the button (${JSON.stringify(h.text)})`);
      }

      // a map that is not a session map keeps the entry, and has no summary to update
      await openMap(plainFolder);
      await load();
      const plain = await reading("a", () => true);
      if (!plain.ask) problems.push("C1: the reader of a piece of a map that is not a session map has no \"+ Ask for a capture or a diagram\"");
      if (plain.update) problems.push("C2: \"Update summary\" is shown on a map that is not a session map");

      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // A piece that lists real captures shows the first one above its card, with "+N" for the rest; the thumbnail opens that capture, and the cards
  // (with or without one) neither overlap nor lose their arrows: an arrow starts and ends on the card, not on the thumbnail
  async piecesShowTheirFirstCaptureAboveTheCard() {
    const root = await mkdtemp(join(tmpdir(), "fe-thumb-"));
    const shot = (ref: string) => ({ kind: "screen", ref });
    const folder = await buildGalleryMap(root, {
      galleries: { Gallery: ["g1", "g2", "g3"] },
      nodes: [piece("p1", "Main", { media: [shot("g1"), shot("g2")] }), piece("p2", "Main", { media: [shot("g3")] }), piece("p3", "Main"), piece("p4", "Main")],
      edges: [{ from: "p1", to: "p3", label: "x", kind: "call" }] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => !!document.getElementById("node-p4")));
      const problems: string[] = [];
      const seen = await page.evaluate(() => Object.fromEntries(["p1", "p2", "p3", "p4"].map((id) => {
        const img = document.querySelector<HTMLImageElement>(`#node-${id} .piece > img`);
        return [id, { src: img?.getAttribute("src") ?? null, more: /\+\d+/.exec(document.querySelector(`#node-${id} .piece`)?.textContent ?? "")?.[0] ?? null }];
      })));
      if (!/\bg1\./.test(seen.p1.src ?? "")) problems.push(`G1 thumbnail: p1 shows ${JSON.stringify(seen.p1.src)} above its card, expected the capture g1 (the first it lists)`);
      if (seen.p1.more !== "+1") problems.push(`G1 count: p1 lists 2 screens and shows ${JSON.stringify(seen.p1.more)}, expected "+1"`);
      if (!/\bg3\./.test(seen.p2.src ?? "") || seen.p2.more) problems.push(`G1 count: p2 lists 1 screen and shows ${JSON.stringify(seen.p2)}, expected g3 with no count`);
      for (const id of ["p3", "p4"] as const) if (seen[id].src) problems.push(`G1 none: ${id} lists no screens and shows a thumbnail ${JSON.stringify(seen[id].src)}`);

      const overlaps = await page.evaluate(() => {
        const boxes = Array.from(document.querySelectorAll(".node")).map((n) => ({ id: n.id, r: n.getBoundingClientRect() }));
        return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1).map((b) => `${a.id} / ${b.id}`));
      });
      if (overlaps.length) problems.push(`G1 overlap: cards overlap in the board: ${overlaps.join(", ")}`);

      // the arrow p1 -> p3 leaves the right edge of the card of p1 and reaches the left edge of the card of p3, at a height inside each card
      const arrow = await page.evaluate(() => {
        const line = document.querySelector<SVGPathElement>("#svg > path:not(.hit)");
        if (!line) return null;
        const canvas = document.getElementById("canvas")!.getBoundingClientRect();
        const at = (length: number) => { const p = line.getPointAtLength(length); return { x: canvas.left + p.x * zoom, y: canvas.top + p.y * zoom }; };
        // the card is the box of the piece below its thumbnail, when it has one
        const card = (id: string) => {
          const box = document.querySelector(`#node-${id} .piece`)!.getBoundingClientRect(), img = document.querySelector(`#node-${id} .piece > img`);
          return { top: Math.max(box.top, img?.getBoundingClientRect().bottom ?? box.top), bottom: box.bottom };
        };
        const inside = (p: { y: number }, c: { top: number; bottom: number }) => p.y >= c.top - 4 && p.y <= c.bottom + 4;
        const start = at(0), end = at(line.getTotalLength());
        return { start: inside(start, card("p1")), end: inside(end, card("p3")), startY: Math.round(start.y), card1: [Math.round(card("p1").top), Math.round(card("p1").bottom)] };
      });
      if (!arrow) problems.push("G1 arrow: the arrow p1 -> p3 is not drawn");
      else if (!arrow.start || !arrow.end) problems.push(`G1 arrow: the arrow p1 -> p3 ${arrow.start ? "ends" : "starts"} outside the card (the box below the thumbnail) (starts at y=${arrow.startY}, the card of p1 spans y=${arrow.card1.join("..")})`);

      if (!seen.p1.src) problems.push("G1 click: p1 has no thumbnail to click");
      else {
        await page.click("#node-p1 .piece > img");
        await until("the detail of the capture is open", async () => page.evaluate(() => document.getElementById("stitle")?.textContent === "Capture g1"), 3000)
          .catch(async () => problems.push(`G1 click: the thumbnail of p1 opened ${JSON.stringify(await page.textContent("#stitle"))}, expected the detail "Capture g1"`));
      }
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The control "All | Screens | Map" next to the flow selector: All draws the pieces with their thumbnails, Map the pieces alone, Screens only the
  // real-screen flows (hidden ones too). Each switch refits the view, and the choice survives a reload.
  async captureModeSwitchesBetweenAllScreensAndMap() {
    const root = await mkdtemp(join(tmpdir(), "fe-mode-"));
    const shot = (ref: string) => ({ kind: "screen", ref });
    const folder = await buildGalleryMap(root, {
      galleries: { "Gallery A": ["g1", "g2", "g3"], "Gallery B": ["g4"] }, hide: ["Gallery B"],
      nodes: [piece("p1", "Main", { media: [shot("g1"), shot("g2")] }), piece("p2", "Main", { media: [shot("g3")] }), piece("p3", "Main", { media: [shot("g4")] }), piece("p4", "Main")],
      edges: [] });
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => !!document.getElementById("node-p4")));
      const drawn = () => page.evaluate(() => ({
        ids: Array.from(document.querySelectorAll(".node")).map((n) => n.id.replace("node-", "")).sort(),
        thumbs: Array.from(document.querySelectorAll(".node .piece > img")).length,
      }));
      const PIECES = ["p1", "p2", "p3", "p4"], CAPTURES = ["g1", "g2", "g3", "g4"];
      const problems: string[] = [];
      const check = (when: string, got: { ids: string[]; thumbs: number }, ids: string[], thumbs: boolean) => {
        if (JSON.stringify(got.ids) !== JSON.stringify(ids)) problems.push(`${when}: draws ${JSON.stringify(got.ids)}, expected ${JSON.stringify(ids)}`);
        if (thumbs ? got.thumbs !== 3 : got.thumbs !== 0) problems.push(`${when}: ${got.thumbs} thumbnails on the pieces, expected ${thumbs ? "3 (p1, p2, p3)" : "none"}`);
      };
      check("All by default", await drawn(), PIECES, true);

      const control = (name: string) => page.evaluate((label: string) => {
        const bar = document.getElementById("flowSel")!.parentElement!;
        const b = Array.from(bar.querySelectorAll("button, label, [role=radio], [role=tab]")).find((x) => x.textContent?.trim() === label);
        return !!b && b.checkVisibility();
      }, name);
      const missing = [];
      for (const name of ["All", "Screens", "Map"]) if (!(await control(name))) missing.push(name);
      if (missing.length) { problems.push(`G2 control: no visible ${missing.join(", ")} next to #flowSel in the top bar`); throw new Error(problems.join(" | ")); }
      const choose = async (name: string) => {
        await page.evaluate(() => { tx = -5000; ty = -5000; applyView(); });  // far from the board: only a refit brings it back
        await page.evaluate((label: string) => (Array.from(document.getElementById("flowSel")!.parentElement!.querySelectorAll("button, label, [role=radio], [role=tab]")).find((x) => x.textContent?.trim() === label) as HTMLElement).click(), name);
        await new Promise((r) => setTimeout(r, 900));  // the camera animates
      };
      const inView = () => page.evaluate(() => {
        const v = document.getElementById("view")!.getBoundingClientRect();
        return Array.from(document.querySelectorAll(".node")).every((n) => { const r = n.getBoundingClientRect(); return r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom; });
      });
      await choose("Map");
      check("Map", await drawn(), PIECES, false);
      if (!(await inView())) problems.push("Map: the view was not refitted, some pieces are outside the window");
      await choose("Screens");
      check("Screens", await drawn(), CAPTURES, false);
      if (!(await inView())) problems.push("Screens: the view was not refitted, some captures are outside the window");
      await page.reload();
      await until("the board is drawn again", async () => page.evaluate(() => document.querySelectorAll(".node").length > 0));
      check("Screens after a reload", await drawn(), CAPTURES, false);
      await choose("All");
      check("All again", await drawn(), PIECES, true);
      if (!(await inView())) problems.push("All again: the view was not refitted, some pieces are outside the window");
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // A piece, a risk or a decision that is done is struck through and says "done"; an outdated one is dimmed and says "outdated"; a date it was confirmed
  // is shown as "confirmed <date>"; one with no status looks as before. A risk that is done or outdated does not count in the risk badge of its piece.
  async doneAndOutdatedItemsAreMarkedOnTheBoardAndInTheCriticalSheet() {
    const root = await mkdtemp(join(tmpdir(), "fe-life-"));
    const folder = await buildPiecesMap(root, lifePieces);
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setViewportSize({ width: 1400, height: 1000 });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => !!document.getElementById("node-e")));
      const problems: string[] = [];
      // how a title looks: struck if it or an element around it up to `stop` is, dimmed if the opacities from it up to `stop` multiply to less than 1
      const board = await page.evaluate(() => Object.fromEntries(["a", "b", "c", "d", "e"].map((id) => {
        const node = document.getElementById("node-" + id)!;
        let el: Element = node.querySelector(".name")!, struck = false, opacity = 1;
        for (;;) {
          const style = getComputedStyle(el);
          if (style.textDecorationLine.includes("line-through")) struck = true;
          opacity *= Number(style.opacity);
          if (el === node) break;
          el = el.parentElement!;
        }
        const riskBadges = Array.from(node.querySelectorAll(".badge")).map((b) => b.textContent ?? "").filter((t) => /critical/.test(t));
        return [id, { struck, dim: opacity < 1, text: node.textContent ?? "", riskBadges }];
      })));
      if (!board.a.struck || !board.a.text.includes("done")) problems.push(`L1 board: the done piece a is struck=${board.a.struck} and ${board.a.text.includes("done") ? "says" : "does not say"} "done", expected struck through with "done"`);
      if (!board.b.dim || !board.b.text.includes("outdated")) problems.push(`L1 board: the outdated piece b is dimmed=${board.b.dim} and ${board.b.text.includes("outdated") ? "says" : "does not say"} "outdated", expected dimmed with "outdated"`);
      for (const id of ["c", "d", "e"] as const) {
        const p = board[id];
        if (p.struck || p.dim || /\b(done|outdated)\b/.test(p.text)) problems.push(`L1 board: the piece ${id} has no done or outdated status and is struck=${p.struck} dim=${p.dim} text=${JSON.stringify(p.text)}, expected it as before`);
      }
      const badges = Object.fromEntries(Object.entries(board).map(([id, p]) => [id, p.riskBadges.join("+")]));
      if (badges.c !== "critical point · medium") problems.push(`L4 badge: c has a medium risk and a high one that is done, its risk badge is ${JSON.stringify(badges.c)}, expected "critical point · medium"`);
      for (const id of ["d", "e"]) if (badges[id]) problems.push(`L4 badge: ${id} has only a done or outdated risk and shows ${JSON.stringify(badges[id])}, expected none`);

      await page.evaluate(() => (Array.from(document.querySelectorAll<HTMLElement>("#viewSel button")).find((b) => b.textContent === "Critical"))!.click());
      await until("the Critical sheet is open", async () => page.evaluate(() => document.querySelectorAll("#sheet .it").length === 6));
      const sheet = await page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll("#sheet .it")).map((row) => {
        let el: Element = row.querySelector("b")!, struck = false, opacity = 1;
        for (;;) {
          const style = getComputedStyle(el);
          if (style.textDecorationLine.includes("line-through")) struck = true;
          opacity *= Number(style.opacity);
          if (el === row) break;
          el = el.parentElement!;
        }
        return [row.querySelector("b")!.textContent!, { struck, dim: opacity < 1, text: row.textContent ?? "" }];
      })));
      const rows: [string, "done" | "outdated" | "plain", string | null][] = [
        ["Done risk", "done", "2000-01-01"], ["Outdated risk", "outdated", null], ["Plain risk", "plain", null],
        ["Done decision", "done", "2000-02-02"], ["Outdated decision", "outdated", "2000-03-03"], ["Plain decision", "plain", null]];
      for (const [title, life, date] of rows) {
        const r = sheet[title];
        if (!r) { problems.push(`L2 sheet: no row "${title}"`); continue; }
        const word = life === "done" ? "done" : life === "outdated" ? "outdated" : null;
        if (life === "done" && !r.struck) problems.push(`L2 sheet: "${title}" is not struck through`);
        if (life === "outdated" && !r.dim) problems.push(`L2 sheet: "${title}" is not dimmed`);
        if (life === "plain" && (r.struck || r.dim)) problems.push(`L2 sheet: "${title}" has no status and is struck=${r.struck} dim=${r.dim}`);
        for (const w of ["done", "outdated"]) if (r.text.includes(w) !== (w === word)) problems.push(`L2 sheet: "${title}" ${r.text.includes(w) ? "says" : "does not say"} "${w}"`);
        if (date ? !r.text.includes(`confirmed ${date}`) : r.text.includes("confirmed")) problems.push(`L2 sheet: "${title}" ${date ? `does not say "confirmed ${date}"` : "says it was confirmed and has no date"}`);
      }
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // "Hide finished" in the top bar: off at the start; on, it takes the done and outdated pieces off the board and their rows off the Critical sheet; the choice
  // is kept for this map across a reload; the data of the map is not touched
  async hideFinishedTakesDoneAndOutdatedItemsOffTheBoardAndTheSheet() {
    const root = await mkdtemp(join(tmpdir(), "fe-hide-"));
    const folder = await buildPiecesMap(root, lifePieces);
    const source = await readFile(join(folder, "pieces.json"), "utf8");
    const server = await createServer({ port: 0, dataDir: join(root, "data") });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/");
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setViewportSize({ width: 1400, height: 1000 });
      await page.goto(base + "/");
      await until("pieces drawn", async () => page.evaluate(() => !!document.getElementById("node-e")));
      const problems: string[] = [];
      const control = () => page.evaluate(() => {
        const b = Array.from(document.querySelectorAll<HTMLElement>("header .tools button")).find((x) => x.textContent?.trim() === "Hide finished");
        return b ? { visible: b.checkVisibility(), pressed: b.getAttribute("aria-pressed"), title: b.title } : null;
      });
      const click = () => page.evaluate(() => (Array.from(document.querySelectorAll<HTMLElement>("header .tools button")).find((x) => x.textContent?.trim() === "Hide finished"))!.click());
      const drawn = () => page.evaluate(() => Array.from(document.querySelectorAll(".node")).map((n) => n.id.replace("node-", "")).sort().join(""));
      const sheet = () => page.evaluate(() => ({ rows: Array.from(document.querySelectorAll("#sheet .it b")).map((b) => b.textContent!).sort(), headings: Array.from(document.querySelectorAll("#sheet h3")).map((h) => h.textContent!) }));
      const openSheet = async () => { await page.evaluate(() => (Array.from(document.querySelectorAll<HTMLElement>("#viewSel button")).find((b) => b.textContent === "Critical"))!.click()); await until("the sheet is open", async () => page.evaluate(() => document.querySelectorAll("#sheet .it").length > 0)); };
      const ALL = { pieces: "abcde", rows: ["Done decision", "Done risk", "Outdated decision", "Outdated risk", "Plain decision", "Plain risk"], headings: ["Critical points · 3", "Decisions · 3"] };
      const PLAIN = { pieces: "cde", rows: ["Plain decision", "Plain risk"], headings: ["Critical points · 1", "Decisions · 1"] };

      const at = await control();
      if (!at?.visible) throw new Error("H1 control: no visible \"Hide finished\" button in the top bar");
      if (at.pressed !== "false" || !/done/.test(at.title) || !/outdated/.test(at.title)) problems.push(`H1 control: aria-pressed is ${JSON.stringify(at.pressed)} and its title is ${JSON.stringify(at.title)}, expected "false" at the start and a title that says it hides done and outdated items`);
      if ((await drawn()) !== ALL.pieces) problems.push(`H1 default: the board draws ${await drawn()}, expected ${ALL.pieces}`);
      await openSheet();
      const first = await sheet();
      if (JSON.stringify(first) !== JSON.stringify({ rows: ALL.rows, headings: ALL.headings })) problems.push(`H1 default: the sheet shows ${JSON.stringify(first)}, expected every row`);

      await click();  // with the sheet open: it is drawn again
      await until("finished items hidden", async () => (await drawn()) === PLAIN.pieces);
      if ((await control())?.pressed !== "true") problems.push("H1 control: aria-pressed is not \"true\" after the click");
      const hiddenSheet = await sheet();
      if (JSON.stringify(hiddenSheet) !== JSON.stringify({ rows: PLAIN.rows, headings: PLAIN.headings })) problems.push(`H1 hidden: the open sheet shows ${JSON.stringify(hiddenSheet)}, expected only ${JSON.stringify(PLAIN.rows)}`);
      const legend = await page.evaluate(() => document.getElementById("legend")!.textContent ?? "");
      if (!/2 hidden/.test(legend)) problems.push(`H1 legend: the counts say ${JSON.stringify(legend)}, expected "2 hidden"`);
      if (await readFile(join(folder, "pieces.json"), "utf8") !== source) problems.push("H1 data: pieces.json changed when the items were hidden");

      await page.reload();
      await until("the board is drawn again", async () => page.evaluate(() => document.querySelectorAll(".node").length > 0));
      if ((await drawn()) !== PLAIN.pieces) problems.push(`H1 reload: after a reload the board draws ${await drawn()}, expected ${PLAIN.pieces} (the choice is kept for this map)`);
      await openSheet();
      const kept = await sheet();
      if (JSON.stringify(kept) !== JSON.stringify({ rows: PLAIN.rows, headings: PLAIN.headings })) problems.push(`H1 reload: the sheet shows ${JSON.stringify(kept)}, expected only ${JSON.stringify(PLAIN.rows)}`);

      await click();
      await until("finished items shown again", async () => (await drawn()) === ALL.pieces);
      const back = await sheet();
      if (JSON.stringify(back) !== JSON.stringify({ rows: ALL.rows, headings: ALL.headings })) problems.push(`H1 shown again: the sheet shows ${JSON.stringify(back)}, expected every row`);
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
  },
  // The detail has a "Full screen" button: the capture goes up in a layer over the whole window, as large as fits; Esc and Close bring back the detail with the focus on the button
  async fullScreenCapture() {
    const w = await world([{ before: [init] }]);
    try {
      const map = JSON.parse(await readFile(join(w.folder, "map.json"), "utf8"));
      await writeFile(join(w.folder, "screens", "tall.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="3000" viewBox="0 0 1600 3000"><rect width="1600" height="3000" fill="#345"/></svg>');
      map.screens[0] = { ...map.screens[0], image: "screens/tall.svg", width: 1600, height: 3000, html: "screens-src/home.html" };
      map.screens.push({ ...map.screens[0], id: "a2-next", title: "Next" });
      map.edges = [{ from: "a1-home", to: "a2-next", action: "tap", at: { x: 0, y: 0, w: 1, h: 0.3 } }];
      await mkdir(join(w.folder, "screens-src"), { recursive: true });
      await writeFile(join(w.folder, "screens-src", "home.html"), "<body>Home</body>");
      await writeFile(join(w.folder, "map.json"), JSON.stringify(map));
      await new Promise((r) => setTimeout(r, 500));
      await w.page.setViewportSize({ width: 1000, height: 700 });
      await w.page.goto(w.base + "/#/s/a1-home");
      await until("detail open", () => w.page.locator("#nav").isVisible());
      const problems: string[] = [];
      const layerOpen = () => w.page.locator("#fullLayer").isVisible();
      const onFullButton = () => w.page.evaluate(() => document.activeElement === document.getElementById("fullBtn"));
      const detailStays = async (title: string) => (await w.page.locator("#nav").isVisible()) && (await w.page.textContent("#stitle")) === title;

      if (!(await w.page.locator("#fullBtn").isVisible())) throw new Error("the detail has no visible Full screen button (#fullBtn)");
      if (await layerOpen()) problems.push("1: the layer is open before any click");
      const title = (await w.page.textContent("#stitle")) ?? "";
      const nav = await w.page.evaluate(() => { const r = document.getElementById("nav")!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });

      await w.page.click("#fullBtn");
      if (!(await layerOpen())) throw new Error("1: Full screen did not open the layer (#fullLayer)");
      const seen = await w.page.evaluate((point: { x: number; y: number }) => {
        const layer = document.getElementById("fullLayer")!, img = layer.querySelector("img")!, box = layer.getBoundingClientRect(), r = img.getBoundingClientRect();
        const topmost = (x: number, y: number) => layer.contains(document.elementFromPoint(x, y));
        return {
          role: layer.getAttribute("role"), modal: layer.getAttribute("aria-modal"), label: layer.getAttribute("aria-label"), focusInside: layer.contains(document.activeElement),
          box: [box.left, box.top, box.width, box.height], covers: [topmost(5, 5), topmost(500, 10), topmost(point.x, point.y)],
          sameFile: img.src === (document.getElementById("shot") as HTMLImageElement).src, w: r.width, h: r.height, winW: innerWidth, winH: innerHeight,
        };
      }, nav);
      if (seen.role !== "dialog" || seen.modal !== "true" || !seen.label) problems.push(`1: the layer is not a labelled modal dialog: ${JSON.stringify({ role: seen.role, modal: seen.modal, label: seen.label })}`);
      if (!seen.focusInside) problems.push("1: the focus did not move into the layer");
      if (seen.box.join() !== "0,0,1000,700") problems.push(`1: the layer is ${seen.box.join(",")} (left, top, width, height), expected the whole window 0,0,1000,700`);
      if (seen.covers.some((c) => !c)) problems.push(`1: something is above the layer at the corner, the header or the detail: ${JSON.stringify(seen.covers)}`);
      if (!seen.sameFile) problems.push("1: the layer does not show the same image as the detail");
      if (seen.w > seen.winW + 1 || seen.h > seen.winH + 1) problems.push(`1: the capture is ${Math.round(seen.w)}x${Math.round(seen.h)} in a window of ${seen.winW}x${seen.winH}, expected it not cropped`);
      if (seen.h < seen.winH * 0.95) problems.push(`1: the capture is ${Math.round(seen.h)}px high in a window of ${seen.winH}px, expected the largest size that fits`);
      if (Math.abs(seen.w / seen.h - 1600 / 3000) > 0.01) problems.push(`1: the capture is stretched: ${Math.round(seen.w)}x${Math.round(seen.h)}, expected the ratio 1600:3000`);

      await w.page.keyboard.press("Escape");
      if (await layerOpen()) problems.push("2: Esc did not close the layer");
      if (!(await detailStays(title))) problems.push("2: Esc closed the detail too");
      if (!(await onFullButton())) problems.push("2: after Esc the focus is not on the Full screen button");

      await w.page.click("#fullBtn");
      if (!(await layerOpen())) throw new Error("2: Full screen did not open the layer a second time");
      await w.page.click("#fullClose");
      if (await layerOpen()) problems.push("2: Close did not close the layer");
      if (!(await detailStays(title))) problems.push("2: Close closed the detail too");
      if (!(await onFullButton())) problems.push("2: after Close the focus is not on the Full screen button");

      // coordinate clicks: a click on the capture is covered by the marking overlay or a clickable area in some cases, and page.click waits for the target to be free
      const pointIn = (selector: string, fx: number, fy: number) => w.page.evaluate((a: { selector: string; fx: number; fy: number }) => {
        const r = document.querySelector(a.selector)!.getBoundingClientRect();
        return { x: r.left + r.width * a.fx, y: r.top + r.height * a.fy };
      }, { selector, fx, fy });
      const clickIn = async (selector: string, fx: number, fy: number) => { const p = await pointIn(selector, fx, fy); await w.page.mouse.click(p.x, p.y); };

      // 4: a click on the capture, away from the clickable area (top 30%), opens the layer; the capture shows a zoom-in cursor
      const cursor = await w.page.evaluate(() => getComputedStyle(document.getElementById("shot")!).cursor);
      if (cursor !== "zoom-in") problems.push(`4: the capture shows the cursor "${cursor}", expected "zoom-in"`);
      await clickIn("#shot", 0.5, 0.9);
      if (!(await layerOpen())) problems.push("4: a click on the capture did not open the layer");
      else await w.page.keyboard.press("Escape");

      // 4: not while marking an area
      await w.page.click("#annBtn");
      if (!(await w.page.evaluate(() => document.getElementById("ann")!.classList.contains("on")))) problems.push("4: Mark area did not turn the marking overlay on");
      await clickIn("#shot", 0.5, 0.9);
      if (await layerOpen()) { problems.push("4: a click on the capture opened the layer while marking an area"); await w.page.keyboard.press("Escape"); }
      await w.page.click("#annBtn");

      // 5: a click on the dark area outside the image closes the layer; a click on the image does not
      await w.page.click("#fullBtn");
      if (!(await layerOpen())) throw new Error("5: Full screen did not open the layer for the outside click");
      await clickIn("#fullImg", 0.5, 0.5);
      if (!(await layerOpen())) problems.push("5: a click on the enlarged image closed the layer");
      else {
        await w.page.mouse.click(20, 350);
        if (await layerOpen()) { problems.push("5: a click outside the image did not close the layer"); await w.page.keyboard.press("Escape"); }
        else {
          if (!(await detailStays(title))) problems.push("5: the outside click closed the detail too");
          if (!(await onFullButton())) problems.push("5: after the outside click the focus is not on the Full screen button");
        }
      }

      // 4: a click on a clickable area still goes to the other screen and does not open the layer
      await w.page.evaluate(() => document.querySelector("#ann .hot")!.scrollIntoView({ block: "center" }));  // marking an area scrolled the stage down
      await clickIn("#ann .hot", 0.5, 0.5);
      if ((await w.page.textContent("#stitle")) !== "Next") problems.push("4: a click on the clickable area did not go to the screen Next");
      if (await layerOpen()) { problems.push("4: a click on the clickable area opened the layer"); await w.page.keyboard.press("Escape"); }

      // the HTML view has no capture to enlarge
      await w.page.click("#viewHtml");
      const usable = await w.page.evaluate(() => { const b = document.getElementById("fullBtn") as HTMLButtonElement; return !b.hidden && !b.disabled && b.getClientRects().length > 0; });
      if (usable) problems.push("3: the Full screen button works while the detail shows the HTML view");
      if (problems.length) throw new Error(problems.join(" | "));
      return "ok";
    } finally { await w.close(); }
  },
  // A map whose source names a story opens on it: the claim and the steps listed in the panel, each with its text, what travels and where it comes from; a failing step says what shows
  // the failure and how sure that is. What the story draws is on the canvas (see storyIsDrawnAloneOnTheCanvas)
  async storyOpensFirst() {
    const problems: string[] = [];
    for (const story of EXAMPLE_STORIES) {
      const root = await storyRoot();
      const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
      try {
        await until(`${story.name} opens on its story`, () => storyIsShown(w.page));
        const seen = await w.page.evaluate(() => {
          const text = (e: Element | null | undefined) => (e?.textContent ?? "").trim();
          const all = (selector: string) => Array.from(document.querySelectorAll("#story " + selector));
          return { title: text(all("h1")[0]), list: all("ol[data-steps] > li").map((e) => text(e)) };
        });
        const say = (problem: string) => problems.push(`${story.name}: ${problem}`);
        if (seen.title !== story.claim) say(`the title is ${JSON.stringify(seen.title)}, not the claim`);
        story.steps.forEach((s, i) => {
          const n = String(i + 1);
          if (!seen.list[i]?.includes(s.text)) say(`item ${n} of the list is ${JSON.stringify(seen.list[i])}, expected ${JSON.stringify(s.text)}`);
          // under a failing step, what shows the failure and how sure that is; under the others, no note of that kind
          if (s.fails) {
            for (const want of [s.fails.note, s.fails.words]) if (!seen.list[i]?.includes(want)) say(`item ${n} of the list does not say ${JSON.stringify(want)}: ${JSON.stringify(seen.list[i])}`);
          } else for (const words of SURENESS_WORDS) if (seen.list[i]?.includes(words)) say(`item ${n} of the list, a step that does not fail, says ${JSON.stringify(words)}`);
        });
        if (seen.list.length !== story.steps.length) say(`the list has ${seen.list.length} items, expected ${story.steps.length}`);
        // what travels and where it comes from
        const carried = await w.page.evaluate((places: ({ path: string; pattern: string } | null)[]) => {
          const text = (e: Element) => (e.textContent ?? "").trim();
          // amber is a hue (green well above blue, red above green); the red of a failing step (255,156,156) and the blues and greys of the story are not
          const hueIsAmber = (c: string) => { const n = c.match(/[\d.]+/g)?.map(Number) ?? []; return n.length >= 3 && (n[3] ?? 1) > 0 && n[0]! >= 180 && n[1]! - n[2]! >= 60 && n[0]! - n[1]! >= 20; };
          const isAmber = (e: Element) => { const c = getComputedStyle(e); return [c.color, c.borderTopColor, c.backgroundColor, c.stroke, c.fill].some(hueIsAmber); };
          const lines = Array.from(document.querySelectorAll("#story ol[data-steps] > li"));
          return {
            lines: lines.map((li, i) => {
              const place = places[i], holders = place ? Array.from(li.querySelectorAll("*")).filter((e) => text(e).includes(place.path) && !Array.from(e.children).some((c) => text(c).includes(place.path))) : [];
              return { travels: Array.from(li.querySelectorAll("[data-travels]")).map(text), noSource: text(li).includes("no source"),
                code: holders.map((e) => ({ text: text(e), monospace: getComputedStyle(e).fontFamily.includes("monospace") })) };
            }),
            amber: Array.from(document.querySelectorAll("#story *")).filter(isAmber).map((e) => ({ line: lines.findIndex((li) => li.contains(e)), text: text(e) })),
          };
        }, story.steps.map((s) => s.code ?? null));
        story.steps.forEach((s, i) => {
          const n = String(i + 1), line = carried.lines[i];
          if (JSON.stringify(line?.travels) !== JSON.stringify(s.travels ? [s.travels] : [])) say(`item ${n} of the list shows ${JSON.stringify(line?.travels)} as what travels, expected ${JSON.stringify(s.travels ? [s.travels] : [])}`);
          if (s.code) {
            if (line?.noSource) say(`item ${n} of the list says "no source", the step has one`);
            if (!line?.code.some((c) => c.text.includes(s.code!.pattern) && c.monospace)) say(`item ${n} of the list does not show ${JSON.stringify(s.code.path)} and ${JSON.stringify(s.code.pattern)} written as code: ${JSON.stringify(line?.code)}`);
          } else if (!line?.noSource) say(`item ${n} of the list does not say "no source", the step has none`);
          const amber = carried.amber.filter((a) => a.line === i);
          if (s.code ? amber.length : !amber.some((a) => a.text === "no source")) say(`item ${n} of the list ${s.code ? "has amber, the step has a source" : 'does not say "no source" in amber'}`);
        });
        carried.amber.filter((a) => a.line === -1 || (a.text !== "no source")).forEach((a) => say(`amber is used on ${JSON.stringify(a.text)}${a.line === -1 ? " outside the list" : ""}, only "no source" is amber`));
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The story is drawn alone on the canvas of the atlas: a compact box for each piece a step names, a curved arrow for each step that has an origin, and on it a tag with the number of the step,
  // its title and what travels (red when the step fails); a step with no origin has its number on its piece. Nothing of the atlas is seen (hidden, not faded), and the pan, the zoom, Fit and
  // the header with its tools work on the drawing. The two cases are the evals story, in three parts, with a ninth step that repeats the arrow of step 2, and the session story, whose first
  // step has no origin.
  async storyIsDrawnAloneOnTheCanvas() {
    const problems: string[] = [];
    const [evals, session] = EXAMPLE_STORIES as [(typeof EXAMPLE_STORIES)[number], (typeof EXAMPLE_STORIES)[number]];
    const evalsSource = await readExample(evals.name), sessionSource = await readExample(session.name);
    evalsSource.walkthroughs[0].steps.push({ piece: "catalog", from: "gateway", title: "9 · The dataset is looked up again", note: "Once more, by name.", no_code: "A step of the test: it has no code." });
    const partOf = (id: string) => ["console", "gateway", "catalog"].includes(id) ? "Intake" : ["worker", "runner", "replay"].includes(id) ? "Runner" : "Scoring";
    const extras = (piece: string) => ({ cards: [{ id: "q1", q: "What is looked up?", a: "A dataset.", piece }], glossary: [{ id: "g", term: "term", def: "A word." }],
      risks: [{ id: "r", title: "Risk title", severity: "high", why: "It breaks.", evidence: "verified", nodes: [piece] }] });  // the header shows Cards, Critical and Glossary only when the map has them
    const threeParts = { ...evalsSource, ...extras("scorers"), nodes: evalsSource.nodes.map((node: any) => ({ ...node, view: partOf(node.id) })) };
    const cases = [
      { what: "the evals story with a ninth step that repeats the arrow of step 2, in three parts", source: threeParts,
        story: { ...evals, steps: [...evals.steps, { piece: "catalog", from: "gateway", text: "The dataset is looked up again" }] } },
      { what: "the session story", source: { ...sessionSource, ...extras("claude") }, story: session },
    ];
    for (const c of cases) {
      const root = await storyRoot();
      const w = await openedMap(root, await buildPiecesMap(root, c.source));
      const say = (problem: string) => problems.push(`${c.what}: ${problem}`);
      try {
        await until("it opens on its story", () => storyIsShown(w.page));
        await canvasAtRest(w.page);
        const seen = await w.page.evaluate(() => {
          const shown = (e: Element | null) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible";  // the eye: not faded, not hidden
          const text = (e: Element | null | undefined) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
          const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
          const atlas = Array.from(document.querySelectorAll("#canvas .node, #svg, #svg path, #canvas .lab, #canvas .part, #canvas .zone"));
          return {
            search: shown(document.getElementById("q")), zoom: shown(document.getElementById("zlabel")), zoomIn: shown(document.getElementById("zin")),
            views: Array.from(document.querySelectorAll("#viewSel button")).filter(shown).map((b) => b.textContent!.trim()),
            atlasCount: atlas.length, atlasNodes: document.querySelectorAll("#canvas .node").length, atlasSquares: document.querySelectorAll("#canvas .part").length,
            atlasSeen: atlas.filter(shown).map((e) => e.id || e.getAttribute("class") || e.tagName),
            inCanvas: !!document.querySelector("#canvas #storyDrawing"),
            boxes: Array.from(document.querySelectorAll("#storyDrawing .sbox[data-piece]")).map((e) => ({ id: e.getAttribute("data-piece")!, text: text(e), seen: shown(e), box: rect(e) })),
            arrows: Array.from(document.querySelectorAll("#storyDrawing path[data-arrow]")).map((e) => ({ n: Number(e.getAttribute("data-arrow")), seen: shown(e), curved: /C/.test(e.getAttribute("d") ?? "") })),
            tags: Array.from(document.querySelectorAll("#storyDrawing .stag[data-step]")).map((e) => ({ n: Number(e.getAttribute("data-step")), text: text(e), number: text(e.querySelector(".num")), travels: Array.from(e.querySelectorAll("[data-travels]")).map(text), seen: shown(e), box: rect(e) })),
          };
        });
        if (!seen.search || !seen.zoom || !seen.zoomIn) say(`the header does not show the search (${seen.search}) and the zoom (${seen.zoom}, ${seen.zoomIn})`);
        for (const view of ["Explain", "Tour", "Cards", "Critical", "Glossary"]) if (!seen.views.includes(view)) say(`the header does not show ${view}: ${JSON.stringify(seen.views)}`);

        // the atlas is hidden, not faded
        if (!seen.atlasNodes || (c.what.includes("three parts") && !seen.atlasSquares)) say(`the atlas under the story has ${seen.atlasNodes} pieces and ${seen.atlasSquares} squares: the test does not look at what it should`);
        if (seen.atlasSeen.length) say(`${seen.atlasSeen.length} of ${seen.atlasCount} elements of the atlas are seen while the story is open: ${JSON.stringify(seen.atlasSeen.slice(0, 5))}`);

        // the drawing: a box for each piece a step names, an arrow for each step with an origin, a tag with the number, the title and what travels for each step
        if (!seen.inCanvas) say("the drawing is not inside #canvas, so the pan and zoom of the canvas do not move it");
        const ids = Object.keys(c.story.pieces).sort();
        if (JSON.stringify(seen.boxes.map((b) => b.id).sort()) !== JSON.stringify(ids)) say(`the drawing has the boxes ${JSON.stringify(seen.boxes.map((b) => b.id).sort())}, expected ${JSON.stringify(ids)}`);
        seen.boxes.filter((b) => !b.seen || !b.text.includes(c.story.pieces[b.id]!)).forEach((b) => say(`the box of ${b.id} is not seen or does not carry the title ${JSON.stringify(c.story.pieces[b.id])}: ${JSON.stringify(b.text)}`));
        const withOrigin = c.story.steps.flatMap((s, i) => (s.from ? [i + 1] : []));
        if (JSON.stringify(seen.arrows.map((a) => a.n).sort((x, y) => x - y)) !== JSON.stringify(withOrigin)) say(`the drawing has arrows for the steps ${JSON.stringify(seen.arrows.map((a) => a.n))}, expected ${JSON.stringify(withOrigin)}`);
        seen.arrows.filter((a) => !a.seen || !a.curved).forEach((a) => say(`the arrow of step ${a.n} is not seen or is not a curve`));
        c.story.steps.forEach((s, i) => {
          const n = i + 1, tag = seen.tags.find((t) => t.n === n);
          if (!tag) return say(`step ${n} has no tag in the drawing`);
          if (!tag.seen || tag.number !== String(n)) say(`the tag of step ${n} is not seen or its number reads ${JSON.stringify(tag.number)}`);
          if (s.from && !tag.text.includes(s.text)) say(`the tag of step ${n} does not carry its title ${JSON.stringify(s.text)}: ${JSON.stringify(tag.text)}`);
          if (JSON.stringify(tag.travels) !== JSON.stringify(s.from && s.travels ? [s.travels] : [])) say(`the tag of step ${n} shows ${JSON.stringify(tag.travels)} as what travels, expected ${JSON.stringify(s.from && s.travels ? [s.travels] : [])}`);
          if (!s.from) {  // no origin: its number sits on its piece
            const box = seen.boxes.find((b) => b.id === s.piece)?.box;
            if (!box || !(tag.box.x < box.x + box.w && tag.box.x + tag.box.w > box.x && tag.box.y < box.y + box.h && tag.box.y + tag.box.h > box.y)) say(`the number of step ${n}, which has no origin, is not on its piece ${s.piece}`);
          }
        });
        replayProblems(c.story, await replayLook(w.page), null).forEach(say);  // every step shown: the red of the failing steps is on the tag and the arrow

        // pan, zoom and Fit are the canvas's own and move the drawing
        const view = () => w.page.evaluate(() => { const r = document.querySelector("#storyDrawing .sbox")?.getBoundingClientRect(); return { x: r?.left ?? 0, y: r?.top ?? 0, w: r?.width ?? 0, zoom: document.getElementById("zlabel")!.textContent }; });
        const wheel = (options: object) => w.page.evaluate((o: object) => { document.getElementById("view")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 400, clientY: 400, ...o })); }, options);
        const first = await view();
        await wheel({ deltaY: 120 });
        const panned = await view();
        if (panned.y === first.y) say("the wheel does not pan the drawing");
        await wheel({ deltaY: -60, ctrlKey: true });
        const zoomed = await view();
        if (zoomed.zoom === panned.zoom || zoomed.w === panned.w) say("Ctrl + wheel does not zoom the drawing");
        await w.page.click("#zfit");
        await canvasAtRest(w.page);
        const lost = await w.page.evaluate(() => {
          const view = document.getElementById("view")!.getBoundingClientRect(), panel = document.getElementById("story")!.getBoundingClientRect();
          const outside = (e: Element) => { const r = e.getBoundingClientRect(); return !(r.left >= view.left - 0.5 && r.right <= panel.left + 0.5 && r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5); };
          return Array.from(document.querySelectorAll("#storyDrawing .sbox, #storyDrawing .stag, #storyDrawing .lane")).filter(outside).map((e) => e.getAttribute("data-piece") ?? (e.getAttribute("data-step") ? "tag " + e.getAttribute("data-step") : "lane " + e.getAttribute("data-part")));
        });
        if (lost.length) say(`after Fit ${JSON.stringify(lost)} of the drawing are not in view`);
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Atlas brings the atlas back exactly as it was: the same elements in the same places, nothing drawn again, nothing of the story left on them, and in view; Story brings the drawing back, at the
  // step the replay was on
  async leavingTheStoryBringsTheAtlasBackAsItWas() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, AT = 2, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    // what of the atlas is on the canvas, how much of it is the same elements that were marked before, and whether it is in view
    const atlasLook = async () => {
      await canvasAtRest(w.page);
      await settled(w.page);
      return w.page.evaluate(() => {
        const canvas = document.getElementById("canvas")!, view = document.getElementById("view")!.getBoundingClientRect();
        const strength = (e: Element) => { let o = 1; for (let n: Element | null = e; n && n !== canvas; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
        const drawn = Array.from(canvas.querySelectorAll<Element & { kept?: boolean }>(".node, #svg path[data-from][data-to]"));
        const outside = Array.from(canvas.querySelectorAll(".node")).filter((n) => { const r = n.getBoundingClientRect(); return !(r.left >= view.left - 0.5 && r.right <= view.right + 0.5 && r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5); });
        const drawing = Array.from(canvas.querySelectorAll("#storyDrawing .sbox, #storyDrawing .stag, #storyDrawing path, #storyDrawing .lane")).filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible");
        const nodes = drawn.filter((e) => e.classList.contains("node"));
        return { current: canvas.querySelectorAll(".node[aria-current], #svg [aria-current]").length, faded: drawn.filter((e) => strength(e) < 1).length, drawn: drawn.length, kept: drawn.filter((e) => e.kept).length, nodes: nodes.length, keptNodes: nodes.filter((e) => e.kept).length,
          far: (0, eval)("edgesFar") as boolean,
          outside: outside.map((n) => n.id), drawingSeen: drawing.length };
      });
    };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      for (let k = 1; k <= AT; k++) await replayPress(w.page, "buttons", "Next");
      replayProblems(story, await replayLook(w.page), AT).forEach((p) => say(`in the story, at step ${AT}: ${p}`));
      const geometry = await drawingGeometry(w.page), atlasBefore = await atlasGeometry(w.page), inStory = await atlasLook();
      if (!inStory.drawn) say("the canvas has no pieces of the atlas under the story: the test does not look at what it should");
      await w.page.evaluate(() => document.querySelectorAll<Element & { kept?: boolean }>("#canvas .node, #svg path[data-from][data-to]").forEach((e) => { e.kept = true; }));

      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      const atlas = await atlasLook();
      if (atlas.drawingSeen) say(`in the atlas ${atlas.drawingSeen} elements of the drawing of the story are still seen`);
      if (atlas.current || atlas.faded) say(`in the atlas ${atlas.current} elements are marked as current and ${atlas.faded} are faded, expected none`);
      // the arrows of a map of pieces end on what is seen of a piece far away and on the edge of its card close up: when the atlas comes back at the other size they are drawn again, and only they
      const sameArrows = atlas.far === inStory.far, arrowsOnly = (g: string) => JSON.stringify({ ...JSON.parse(g), arrows: 0, labels: 0 });
      if (atlas.keptNodes !== atlas.nodes || atlas.drawn !== inStory.drawn || (sameArrows && atlas.kept !== atlas.drawn)) say(`in the atlas ${atlas.kept} of ${atlas.drawn} pieces and arrows are the ones it had before (${inStory.drawn}): the atlas was drawn again`);
      const atlasNow = await atlasGeometry(w.page);
      if ((sameArrows ? atlasNow !== atlasBefore : arrowsOnly(atlasNow) !== arrowsOnly(atlasBefore))) say("in the atlas something is in another place than it was");
      if (atlas.outside.length) say(`the atlas is not in view: ${JSON.stringify(atlas.outside)} are outside the canvas`);

      await w.page.evaluate(() => document.querySelectorAll<Element & { kept?: boolean }>("#canvas .node, #svg path[data-from][data-to]").forEach((e) => { e.kept = true; }));  // the arrows may have been drawn again at the size of the atlas: these are the ones to keep
      await pressButton(w.page, "Story");
      await until("the story is back", () => storyIsShown(w.page));
      replayProblems(story, await replayLook(w.page), AT).forEach((p) => say(`back in the story: ${p}`));
      if ((await drawingGeometry(w.page)) !== geometry) say("back in the story something of the drawing is in another place");
      const back = await atlasLook();
      if (back.kept !== back.drawn) say(`back in the story ${back.kept} of ${back.drawn} pieces and arrows of the atlas are the ones it had: the atlas was drawn again`);
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The tour shows one dot for each step (the ones told filled, the one shown larger) and a click on a dot goes to that step; the pieces and the arrows of the steps already told stay lit as a trail
  // (`.tdone`) and the piece of the step is the only one at full strength.
  async theTourShowsItsStepsAsDotsAndKeepsTheTrailOfTheTold() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!;
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const look = () => w.page.evaluate(() => ({
      count: document.getElementById("tour")!.querySelector("h2")?.textContent ?? "", where: document.querySelector("#tour .tcount span")?.textContent ?? "",
      dots: document.querySelectorAll("#tour .tdots button").length, done: document.querySelectorAll("#tour .tdots button.done").length, now: document.querySelectorAll("#tour .tdots button.now").length,
      trail: document.querySelectorAll("#canvas .node.tdone").length, lit: document.querySelectorAll("#canvas .node.ton").length,
    }));
    try {
      await until("the page is ready", async () => (await w.page.locator("#canvas .node").count()) > 0);
      await w.page.evaluate(() => (0, eval)("tourStart(TOURS.find(t => !t.real) || TOURS[0])"));
      await until("the tour is open", async () => !(await w.page.evaluate(() => document.getElementById("tour")!.hidden)));
      const first = await look();
      // the note of a step is cut to two lines, the answer of a study card (same panel) is not
      const clamp = await w.page.evaluate(() => {
        const clampOf = (element: Element) => getComputedStyle(element).getPropertyValue("-webkit-line-clamp");
        const paragraphOfStudy = document.createElement("p");  // the study panel may have no paragraph yet: a new one shows what its rule gives
        document.getElementById("study")!.appendChild(paragraphOfStudy);
        const clamps = { tour: clampOf(document.querySelector("#tour p")!), study: clampOf(paragraphOfStudy) };
        paragraphOfStudy.remove();
        return clamps;
      });
      if (clamp.tour !== "2" || clamp.study !== "none") problems.push(`the note of the tour should be cut to 2 lines and the answer of a study card not (tour ${clamp.tour}, study ${clamp.study})`);
      if (first.dots !== story.steps.length || first.now !== 1 || first.done !== 0 || first.trail !== 0) problems.push(`step 1: ${JSON.stringify(first)}, expected ${story.steps.length} dots, one shown, none told and no trail`);
      await w.page.keyboard.press("ArrowRight"); await w.page.keyboard.press("ArrowRight");
      await until("step 3", async () => (await look()).where.startsWith("Step 3"));
      const third = await look();
      if (third.done !== 2 || third.now !== 1 || third.trail < 2 || third.lit !== 1) problems.push(`step 3: ${JSON.stringify(third)}, expected two told, one shown, a trail of at least two pieces and one piece at full strength`);
      await w.page.evaluate(() => document.querySelectorAll<HTMLElement>("#tour .tdots button")[0]!.click());
      await until("back at step 1", async () => (await look()).where.startsWith("Step 1 "));
      if ((await look()).trail !== 0) problems.push("going back to step 1 by its dot left a trail");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A piece may name its own icon (`icon` in pieces.json, from the list of the skill): the atlas and the story draw it instead of the icon of the type; a piece that names none keeps the one of its
  // type, and a name the app does not know is left out.
  async aPieceMayChooseItsOwnIcon() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!;
    const evals = await readExample(story.name);
    const chosen: Record<string, string> = { gateway: "shield", worker: "schedule", judge: "smart_toy" };
    const nodes = (evals.nodes as { id: string }[]).map((n) => (chosen[n.id] ? { ...n, icon: chosen[n.id] } : n));
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, { ...evals, nodes }));
    try {
      await until("it opens on its story", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const inStory = await w.page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .sbox[data-piece]")).map((e) => [e.dataset.piece!, [e.querySelector("svg")?.getAttribute("data-icon"), e.querySelector("svg")?.innerHTML.length]])));
      for (const [id, icon] of Object.entries(chosen)) if (inStory[id]?.[0] !== icon) problems.push(`${id}: the story draws "${inStory[id]?.[0]}", expected "${icon}"`);
      if (inStory.console?.[0] !== "actor") problems.push(`console names no icon: the story draws "${inStory.console?.[0]}", expected the one of its type (actor)`);
      if (new Set(["gateway", "worker", "judge"].map((id) => inStory[id]?.[1])).size !== 3) problems.push("the three chosen icons are not three different drawings");
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      const inAtlas = await w.page.evaluate(() => document.querySelector("#node-gateway .tag.kind svg")?.getAttribute("data-icon"));
      if (inAtlas !== "shield") problems.push(`in the atlas the card of gateway draws "${inAtlas}", expected "shield"`);
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Far away a piece is a small box with its icon and its name (like a Domain Storytelling picture); its line and badges wait until the map is brought close or the piece is pointed at. In the tour the piece of the
  // step keeps its detail and the others are an icon and a name.
  async farAwayAPieceIsAnIconAndAName() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const look = () => w.page.evaluate(() => {
      const shown = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(`#canvas .node ${selector}`)).filter((e) => getComputedStyle(e).display !== "none").length;
      return { far: document.getElementById("canvas")!.classList.contains("far"), lines: shown(".piece .line"), kinds: shown(".tag.kind span"), icons: shown(".tag.kind .type-icon") };
    });
    const zoomTo = (z: number) => w.page.evaluate((value: number) => { (0, eval)(`zoom = ${value}; applyView()`); }, z);
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      await canvasAtRest(w.page);  // the move to the atlas is an animation: it would overwrite the zoom set below
      await zoomTo(1);
      const near = await look();
      if (near.far || !near.lines || !near.kinds) say(`close up the pieces should keep their line and their tag (far ${near.far}, lines ${near.lines}, tags ${near.kinds})`);
      await zoomTo(0.3);
      const far = await look();
      if (!far.far || far.lines || far.kinds || !far.icons) say(`far away a piece should show an icon and a name only (far ${far.far}, lines ${far.lines}, tags ${far.kinds}, icons ${far.icons})`);
      await w.page.hover("#canvas .node >> nth=0");
      const pointed = await w.page.evaluate(() => { const n = document.querySelector<HTMLElement>("#canvas .node:hover .piece .line"); return !!n && getComputedStyle(n).display !== "none"; });
      if (!pointed) say("far away, pointing at a piece should bring its line back");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The look of the pieces is one choice for both views (Auto, Icons, Boxes, kept in the browser): the story draws icons or boxes of the size of each look, and the atlas shows icons at every zoom or boxes at every zoom.
  async thePiecesAreSeenAsIconsOrBoxesInBothViews() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const zoomTo = (z: number) => w.page.evaluate((value: number) => { (0, eval)(`zoom = ${value}; applyView()`); }, z);
    const inStory = () => w.page.evaluate(() => {
      const box = document.querySelector<HTMLElement>("#storyDrawing .sbox")!, r = box.getBoundingClientRect(), z = (0, eval)("zoom") as number;
      return { boxes: document.getElementById("storyDrawing")!.classList.contains("boxes"), w: Math.round(r.width / z), h: Math.round(r.height / z), lines: document.querySelectorAll("#storyDrawing .sbox small").length, count: document.querySelectorAll("#storyDrawing .sbox").length };
    });
    const far = () => w.page.evaluate(() => document.getElementById("canvas")!.classList.contains("far"));
    const choose = async (name: string) => { await pressButton(w.page, name); await canvasAtRest(w.page); };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      const icons = await inStory();
      if (icons.boxes || icons.w !== 150 || icons.h !== 100 || icons.lines) say(`left to decide, the story should draw icons of 150 x 100 and no line (${JSON.stringify(icons)})`);
      await choose("Boxes");
      const boxes = await inStory();
      if (!boxes.boxes || boxes.w !== 230 || boxes.h !== 80 || !boxes.lines) say(`as boxes, the story should draw boxes of 230 x 80 with a line (${JSON.stringify(boxes)})`);
      await w.page.reload();
      await until("the story is drawn again", () => storyIsShown(w.page));
      if (!(await inStory()).boxes) say("the choice of boxes was not kept after reloading the page");
      await choose("Icons");
      if ((await inStory()).boxes) say("choosing Icons should bring the icons back in the story");
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      await zoomTo(1);
      if (!(await far())) say("Icons: the atlas should show icons even at 100%");
      await choose("Boxes");
      await zoomTo(0.3);
      if (await far()) say("Boxes: the atlas should show boxes even at 30%");
      await choose("Auto");
      await zoomTo(0.3);
      if (!(await far())) say("Auto: the atlas should be seen far (small boxes) at 30%");
      await zoomTo(1);
      if (await far()) say("Auto: the atlas should show full cards at 100%");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The card of a step of the tour tells the route (the piece it comes from and the piece it reaches), what travels, where it fails and where it comes from in the code.
  async theTourCardTellsTheRouteWhatTravelsAndWhereItFails() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!;
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const card = () => w.page.evaluate(() => ({
      route: Array.from(document.querySelectorAll("#tour .troute .tp")).map((e) => e.textContent), icons: document.querySelectorAll("#tour .troute .type-icon").length,
      travel: document.querySelector("#tour .travel")?.textContent ?? null, fail: document.querySelector("#tour .tfail")?.textContent ?? null, source: document.querySelector("#tour .tsrc")?.textContent ?? null,
      dot: document.querySelectorAll("#svg circle.tdot").length,
    }));
    try {
      await until("the page is ready", async () => (await w.page.locator("#canvas .node").count()) > 0);
      await w.page.evaluate(() => (0, eval)("tourStart(TOURS.find(t => !t.real) || TOURS[0])"));
      await until("the tour is open", async () => !(await w.page.evaluate(() => document.getElementById("tour")!.hidden)));
      for (let k = 0; k < story.steps.length; k++) {
        await w.page.evaluate((i: number) => (0, eval)(`tourShow(${i})`), k);
        const step = story.steps[k]!, got = await card(), seen: string[] = [];
        const names = [step.from && story.pieces[step.from], story.pieces[step.piece]].filter(Boolean);
        if (JSON.stringify(got.route) !== JSON.stringify(names)) seen.push(`route ${JSON.stringify(got.route)}, expected ${JSON.stringify(names)}`);
        if (got.icons !== names.length) seen.push(`${got.icons} icons for ${names.length} pieces`);
        if ((got.travel ?? null) !== (step.travels ? `⇢ ${step.travels}` : null)) seen.push(`what travels is ${JSON.stringify(got.travel)}, expected ${JSON.stringify(step.travels ?? null)}`);
        if (!!got.fail !== !!step.fails || (step.fails && !got.fail?.includes(step.fails.note))) seen.push(`the failure is ${JSON.stringify(got.fail)}`);
        if (step.fails && !got.fail?.includes(step.fails.words)) seen.push("the failure does not say how sure it is");
        if (!!got.source !== !!step.code || (step.code && !got.source?.includes(step.code.pattern))) seen.push(`the source is ${JSON.stringify(got.source)}`);
        if (step.from && got.dot !== 1) seen.push(`${got.dot} dots go along the arrow, expected 1`);
        if (seen.length) problems.push(`step ${k + 1}: ${seen.join("; ")}`);
      }
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The generated page of a piece plays its own sequence and states with its own scripts: this opens the files the skill wrote, with no server, as the page is opened from the folder.
  async aPiecePageCanPlayItsSequenceAndItsStates() {
    const problems: string[] = [], root = await storyRoot(), source = await readExample("evals-story");
    const life = { states: ["queued", "running", "done"], transitions: [{ from: "queued", to: "running", on: "picked" }, { from: "running", to: "done", on: "finished" }] };
    const folder = await buildPiecesMap(root, { ...source, nodes: source.nodes.map((n: { id: string }) => (n.id === "scorers" ? { ...n, ...life } : n)) });
    const browser = await chromium.launch(), page = await browser.newPage(), errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const text = (selector: string) => page.locator(selector).first().innerText();
    const strokes = () => page.evaluate(() => Array.from(document.querySelectorAll("svg[data-states] g[data-state]")).map((g) => ({ state: (g as SVGElement).dataset.state, stroke: getComputedStyle(g.querySelector("rect")!).stroke })));
    try {
      await page.goto(`file://${join(folder, "screens-src", "runner.html")}`);
      const arrows = await page.locator("svg[data-sequence] g[data-arrow]").count();
      if (arrows < 2) problems.push(`the sequence has ${arrows} arrows`);
      const bar = () => page.locator(".replay:not(.states) button").allInnerTexts();
      if (JSON.stringify(await bar()) !== JSON.stringify(["Back", "Next", "Play"])) problems.push(`the sequence offers ${JSON.stringify(await bar())}`);
      await page.getByRole("button", { name: "Next", exact: true }).click();
      const first = await page.evaluate(() => { const g = document.querySelector("svg[data-sequence] g[data-arrow]")!; return { travels: (g as SVGElement).dataset.travels ?? "", lit: getComputedStyle(g.querySelector("path")!).stroke, dots: document.querySelectorAll("svg[data-sequence] circle animateMotion").length }; });
      if (!(await text(".uml .now")).startsWith("Step")) problems.push(`the line under the sequence says ${JSON.stringify(await text(".uml .now"))}`);
      if (first.lit !== "rgb(124, 196, 255)") problems.push(`the arrow of the step is ${first.lit}, not lit`);
      if (first.travels && !(await text(".uml .now")).includes(first.travels)) problems.push("what travels is not written under the sequence");
      if (first.dots !== 1) problems.push(`${first.dots} dots go along the arrow`);
      await page.getByRole("button", { name: "Play", exact: true }).click();
      if ((await bar())[2] !== "Pause") problems.push("Play does not turn into Pause");
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      for (let k = 0; k < arrows && !(await text(".uml .now")).includes("All steps"); k++) await page.getByRole("button", { name: /^(Next|Restart)$/ }).click();
      if (!(await text(".uml .now")).includes("All steps")) problems.push(`after the last step the line says ${JSON.stringify(await text(".uml .now"))}`);

      await page.goto(`file://${join(folder, "screens-src", "scorers.html")}`);
      const before = await strokes();
      if (before.length !== 3 || before.some((s) => s.stroke === "none")) problems.push(`the states start with the borders ${JSON.stringify(before)}`);
      if (before[0]!.stroke !== "rgb(124, 196, 255)") problems.push("the first state is not the one lit");
      const offered = () => page.locator(".replay.states button").allInnerTexts();
      if (!(await offered()).some((t) => t.endsWith("running")) || (await offered()).some((t) => t.endsWith("done"))) problems.push(`from the first state the buttons are ${JSON.stringify(await offered())}`);
      await page.locator(".replay.states button", { hasText: "running" }).click();
      const after = await strokes();
      if (after.some((s) => s.stroke === "none")) problems.push(`a state lost its border: ${JSON.stringify(after)}`);
      if (after[1]!.stroke !== "rgb(124, 196, 255)" || after[0]!.stroke === "rgb(124, 196, 255)") problems.push(`the run did not move to the second state: ${JSON.stringify(after)}`);
      if (!(await offered()).some((t) => t.endsWith("done"))) problems.push(`from the second state the buttons are ${JSON.stringify(await offered())}`);
      await page.getByRole("button", { name: "Restart", exact: true }).click();
      if ((await strokes())[0]!.stroke !== "rgb(124, 196, 255)") problems.push("Restart does not go back to the first state");
      if (errors.length) problems.push(`page errors: ${errors.join("; ")}`);
    } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Far away an arrow ends on what is seen of its piece: the small box when the look is left to decide (Auto), only the icon with Icons; close up it ends at the edge of the card, which is not the icon.
  async farAwayAnArrowEndsOnWhatIsSeenOfItsPiece() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const zoomTo = (z: number) => w.page.evaluate((value: number) => { (0, eval)(`zoom = ${value}; applyView()`); }, z);
    // how many arrows end within a few pixels of `what` of their piece (its node, or its icon), and how many there are
    const ends = (what: "node" | "icon", slack = 8) => w.page.evaluate(([target, slack]: [string, number]) => {
      const arrows = Array.from(document.querySelectorAll<SVGPathElement>("#svg path[data-from][data-to]"));
      const near = arrows.filter((a) => {
        const m = a.getScreenCTM()!, p = a.getPointAtLength(a.getTotalLength()), x = m.a * p.x + m.c * p.y + m.e, y = m.b * p.x + m.d * p.y + m.f;
        const node = document.querySelector(`#canvas .node[id$="${a.dataset.to}"]`)!, r = (target === "icon" ? node.querySelector(".type-icon")! : node).getBoundingClientRect();
        return x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack;
      });
      return { arrows: arrows.length, near: near.length };
    }, [what, slack] as [string, number]);
    const choose = async (name: string) => { await pressButton(w.page, name); await canvasAtRest(w.page); };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      await canvasAtRest(w.page);
      await zoomTo(0.3);
      const auto = await ends("node");
      if (!auto.arrows || auto.near !== auto.arrows) say(`far away, in Auto, ${auto.near} of ${auto.arrows} arrows end on the box of their piece`);
      await w.page.waitForTimeout(400);  // the zoom has been at rest: the arrows are not waiting to be drawn again for its sake, so only the look can move them
      await choose("Icons");  // the zoom is left where it was: the look alone drops the boxes, and the arrows have to follow
      const icons = await ends("icon", 2);  // the end of an arrow is 2 pixels of the canvas from the icon: a few of the screen, less than the margin of the box that is gone
      if (icons.near !== icons.arrows) say(`far away, with Icons, ${icons.near} of ${icons.arrows} arrows end on the icon of their piece`);
      await choose("Auto");
      await zoomTo(1);
      const close = await ends("icon");
      if (close.arrows !== auto.arrows) say(`close up there are ${close.arrows} arrows, far away ${auto.arrows}`);
      if (close.near === close.arrows) say("close up the arrows should end at the edge of the card, not at the icon");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A map of pieces in three parts or more is not stacked into a tower when the canvas is wide: the parts go side by side in the number of lanes that lets Fit show the map largest.
  async partsOfAWideMapGoSideBySide() {
    const root = await storyRoot();
    const views = ["Intake", "Runner", "Scoring"], nodes = views.flatMap((view) => Array.from({ length: 7 }, (_, k) => ({ id: `${view.toLowerCase()}-${k}`, view, type: "service", title: `${view} ${k}`, lines: ["a line"], summary: "A piece." })));
    const edges = views.flatMap((view) => Array.from({ length: 6 }, (_, k) => ({ from: `${view.toLowerCase()}-0`, to: `${view.toLowerCase()}-${k + 1}`, label: "calls", kind: "call" })));
    const w = await openedMap(root, await buildPiecesMap(root, { nodes, edges }));
    try {
      await until("the atlas is drawn", async () => (await w.page.locator("#canvas .node").count()) > 0);
      const lefts = await w.page.evaluate(() => {
        return Array.from(new Set(Array.from(document.querySelectorAll<HTMLElement>("#canvas .zone")).map((z) => z.offsetLeft)));
      });
      if (lefts.length < 2) throw new Error(`the parts of the map are stacked in one column (lefts ${JSON.stringify(lefts)}): a wide canvas should place them side by side`);
    } finally { await w.close(); }
    return "ok";
  },
  // The story is laid out in lanes: a lane for each part its pieces are in (in the order the parts first appear in the steps) when they are in two or more parts, none when they are in one;
  // the rows are the layers of the flow, a piece one row below the piece that first calls it; no two boxes overlap and no tag covers a box or another tag. The cases are the evals story in
  // three parts, the session story (one part, where `tests` is called again from `viewer` and stays in its first row) and the session story on a map that has a second part no step uses.
  async storyIsLaidOutInLanesByPart() {
    const problems: string[] = [];
    const evals = await readExample("evals-story"), session = await readExample("session-story");
    const partOf = (id: string) => ["console", "gateway", "catalog"].includes(id) ? "Intake" : ["worker", "runner", "replay"].includes(id) ? "Runner" : "Scoring";
    type Lanes = Record<string, { title: string; pieces: string[] }>;
    const sessionRows = { claude: 0, tests: 1, viewer: 1, repo: 1 };
    const cases = [
      { what: "the evals story in three parts", story: EXAMPLE_STORIES[0]!, source: { ...evals, nodes: evals.nodes.map((n: any) => ({ ...n, view: partOf(n.id) })) },
        lanes: { intake: { title: "Intake", pieces: ["console", "gateway", "catalog"] }, runner: { title: "Runner", pieces: ["worker", "runner", "replay"] }, scoring: { title: "Scoring", pieces: ["scorers", "judge", "store"] } } as Lanes,
        rows: { console: 0, gateway: 1, catalog: 2, worker: 2, runner: 3, replay: 4, scorers: 4, store: 4, judge: 5 } as Record<string, number> },
      { what: "the session story, one part", story: EXAMPLE_STORIES[1]!, source: session, lanes: {} as Lanes, rows: sessionRows as Record<string, number> },
      { what: "the session story on a map with a second part that no step uses", story: EXAMPLE_STORIES[1]!, source: { ...session, nodes: [...session.nodes, piece("elsewhere", "Elsewhere", { no_diagram: "No step of the story names it." })] }, lanes: {} as Lanes, rows: sessionRows as Record<string, number> },
    ];
    for (const c of cases) {
      const root = await storyRoot();
      const w = await openedMap(root, await buildPiecesMap(root, c.source));
      const say = (problem: string) => problems.push(`${c.what}: ${problem}`);
      try {
        await until("it opens on its story", () => storyIsShown(w.page));
        await canvasAtRest(w.page);
        // the rectangles on the screen (all under the same zoom, so they can be compared whatever the canvas is made of)
        const look = await w.page.evaluate(() => {
          const box = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
          const text = (e: Element | null) => (e?.textContent ?? "").trim();
          return {
            boxes: Object.fromEntries(Array.from(document.querySelectorAll("#storyDrawing .sbox[data-piece]")).map((e) => [e.getAttribute("data-piece")!, box(e)])),
            tags: Array.from(document.querySelectorAll("#storyDrawing .stag[data-step]")).map((e) => ({ n: Number(e.getAttribute("data-step")), box: box(e) })),
            lanes: Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .lane[data-part]")).map((e) => [e.dataset.part!, { ...box(e), border: getComputedStyle(e).borderTopStyle, name: text(e.querySelector(".lane-name")), nameBox: e.querySelector(".lane-name") ? box(e.querySelector(".lane-name")!) : { x: 0, y: 0, w: 0, h: 0 } }])),
          };
        });
        // the rows: a row is a set of boxes on one line, and each row is below the one before
        const ids = Object.keys(c.rows), tops = (row: number) => ids.filter((id) => c.rows[id] === row).map((id) => look.boxes[id]?.y ?? NaN);
        if (JSON.stringify(Object.keys(look.boxes).sort()) !== JSON.stringify([...ids].sort())) say(`the drawing has the boxes ${JSON.stringify(Object.keys(look.boxes).sort())}, expected ${JSON.stringify([...ids].sort())}`);
        const last = Math.max(...Object.values(c.rows));
        for (let row = 0; row <= last; row++) {
          const here = tops(row);
          if (Math.max(...here) - Math.min(...here) > 1.5) say(`the pieces of row ${row} are not on one line: ${JSON.stringify(ids.filter((id) => c.rows[id] === row).map((id) => [id, Math.round(look.boxes[id]?.y ?? NaN)]))}`);
          if (row > 0 && !(Math.min(...here) > Math.max(...tops(row - 1)))) say(`row ${row} is not below row ${row - 1}`);
        }
        // no two boxes overlap; no tag covers a box or another tag (the number of a step with no origin sits on its own piece, as it should)
        const things = [...Object.entries(look.boxes).map(([id, b]) => ({ what: `the piece ${id}`, box: b, piece: id, ownedBy: null as string | null })),
          ...look.tags.map((t) => ({ what: `the tag of step ${t.n}`, box: t.box, piece: null as string | null, ownedBy: c.story.steps[t.n - 1]!.from ? null : c.story.steps[t.n - 1]!.piece }))];
        things.forEach((a, i) => things.slice(i + 1).forEach((b) => {
          const intended = (a.ownedBy !== null && a.ownedBy === b.piece) || (b.ownedBy !== null && b.ownedBy === a.piece);
          if (overlaps(a.box, b.box) && !intended) say(`${a.what} is drawn over ${b.what}`);
        }));
        (await tagsAwayFromTheirArrows(w.page, 4)).forEach(say);

        // the lanes: one for each part, in the order of first appearance, left to right
        const wanted = Object.keys(c.lanes), got = Object.keys(look.lanes).sort((x, y) => look.lanes[x]!.x - look.lanes[y]!.x);
        if (JSON.stringify(got) !== JSON.stringify(wanted)) say(`the lanes are ${JSON.stringify(got)} from left to right, expected ${JSON.stringify(wanted)}`);
        for (const id of wanted) {
          const lane = look.lanes[id], own = new Set(c.lanes[id]!.pieces);
          if (!lane) continue;
          if (lane.name !== c.lanes[id]!.title) say(`the heading of the lane ${id} is ${JSON.stringify(lane.name)}, expected ${JSON.stringify(c.lanes[id]!.title)}`);
          if (!holds(lane, lane.nameBox)) say(`the heading of the lane ${id} is outside its lane`);
          if (lane.border !== "dashed") say(`the border of the lane ${id} is ${lane.border}, expected dashed`);
          for (const [piece, at] of Object.entries(look.boxes)) {
            if (own.has(piece) && !holds(lane, at)) say(`${piece} is not inside the lane of ${id}`);
            if (!own.has(piece) && overlaps(lane, at)) say(`${piece}, of another part, touches the lane of ${id}`);
          }
          for (const other of wanted) if (other > id && look.lanes[other] && overlaps(lane, look.lanes[other]!)) say(`the lanes of ${id} and ${other} overlap`);
        }
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A map with no story opens as it does today; from a story, one control goes to the atlas (the same map of all the pieces) and one comes back
  async storyAtlasToggle() {
    const problems: string[] = [];
    const source = await readExample("evals-story"), withoutStory = { ...source };
    delete withoutStory.story;
    const pieceIds = Object.keys(EXAMPLE_STORIES[0]!.pieces).concat("sampler").sort();
    const atlasShown = (page: Page) => page.evaluate(() => { const s = document.getElementById("story"); return (!s || s.getClientRects().length === 0) && Array.from(document.querySelectorAll("#canvas .node")).some((n) => n.getClientRects().length > 0); });
    const idsOf = (shown: Record<string, number[]>) => Object.keys(shown).map((id) => id.replace(/^node-/, "")).sort();  // the id of a node element is the piece id with a prefix
    const cases: { what: string; folder: (root: string) => Promise<string>; story: boolean; expectCount: number }[] = [
      { what: "a map with a story", folder: (root) => buildPiecesMap(root, source), story: true, expectCount: pieceIds.length },
      { what: "a map of pieces built before the story existed", expectCount: pieceIds.length, story: false, folder: async (root) => {
        const folder = await buildPiecesMap(root, withoutStory), path = join(folder, "map.json"), map = JSON.parse(await readFile(path, "utf8"));
        delete map.kind; delete map.story;
        await writeFile(path, JSON.stringify(map));
        return folder;
      } },
      { what: "a map of screens", expectCount: 2, story: false, folder: async (root) => {
        const folder = join(root, "map"), image = join(root, "capture.png");
        await writeFile(image, PNG);
        await skillCli(["init", folder, "--title", "Shop", "--platform", "web"]);
        await skillCli(["add", folder, "--id", "a1-home", "--title", "Home", "--flow", "main", "--image", image]);
        await skillCli(["add", folder, "--id", "a2-cart", "--title", "Cart", "--flow", "main", "--image", image, "--from", "a1-home", "--action", "tap «Cart»"]);
        return folder;
      } }];
    // the atlas of the same pieces with no story is the picture the atlas of the story must give
    const baselineRoot = await storyRoot();
    const baselineFolder = await buildPiecesMap(baselineRoot, source), baselineMap = JSON.parse(await readFile(join(baselineFolder, "map.json"), "utf8"));
    delete baselineMap.kind; delete baselineMap.story;  // built with the story, so its pieces record the same depth as the ones of the map with a story
    await writeFile(join(baselineFolder, "map.json"), JSON.stringify(baselineMap));
    const baseline = await openedMap(baselineRoot, baselineFolder);
    let expected: Record<string, number[]>;
    try { await until("the baseline atlas is drawn", () => atlasShown(baseline.page)); expected = await atlasPieces(baseline.page); } finally { await baseline.close(); }
    for (const c of cases) {
      const root = await storyRoot();
      const folder = await c.folder(root);
      const w: OpenedMap = await openedMap(root, folder);
      const say = (problem: string) => problems.push(`${c.what}: ${problem}`);
      try {
        if (c.story) {
          await until("it opens on its story", () => storyIsShown(w.page));
          if ((await buttonsNamed(w.page, "Atlas")) !== 1 || (await buttonsNamed(w.page, "Story")) !== 0) say("the story does not offer one control named Atlas and no other");
          await pressButton(w.page, "Atlas");
          await until("the atlas is drawn", () => atlasShown(w.page));
          if ((await buttonsNamed(w.page, "Story")) !== 1 || (await buttonsNamed(w.page, "Atlas")) !== 0) say("the atlas does not offer one control named Story and no other");
          if (JSON.stringify(await atlasPieces(w.page)) !== JSON.stringify(expected)) say("the atlas is not the map of all the pieces as it is drawn with no story");
          await pressButton(w.page, "Story");
          await until("the story is back", () => storyIsShown(w.page));
          await pressButton(w.page, "Atlas");
          await until("the atlas is back", () => atlasShown(w.page));
          if (JSON.stringify(await atlasPieces(w.page)) !== JSON.stringify(expected)) say("after going back and forth the atlas is not as it was");
          if (await readFile(join(folder, "layout.json"), "utf8").catch(() => null)) say("looking at the story saved positions in layout.json");
        } else {
          await until("the map is drawn", () => atlasShown(w.page));
          const shown = await atlasPieces(w.page);
          if (Object.keys(shown).length !== c.expectCount) say(`${Object.keys(shown).length} nodes are drawn, expected ${c.expectCount}`);
          if (c.expectCount === pieceIds.length && JSON.stringify(idsOf(shown)) !== JSON.stringify(pieceIds)) say(`the pieces drawn are ${JSON.stringify(idsOf(shown))}`);
          if ((await buttonsNamed(w.page, "Atlas")) + (await buttonsNamed(w.page, "Story")) !== 0) say("it offers a control to the story or to the atlas, and it has no story");
        }
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Next and Back (the buttons on one story, the arrow keys on the other) go from every step shown to step 1, on to the last step and back: the current step is marked, the later ones
  // are dimmed, the earlier ones stay at full strength, and nothing in the drawing moves
  async storyReplaySteps() {
    const problems: string[] = [];
    for (const { story, how } of [{ story: EXAMPLE_STORIES[0]!, how: "buttons" as const }, { story: EXAMPLE_STORIES[1]!, how: "keys" as const }]) {
      const root = await storyRoot();
      const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
      try {
        await until(`${story.name} opens on its story`, () => storyIsShown(w.page));
        const still = await drawingGeometry(w.page), total = story.steps.length;
        const path = [null, ...story.steps.map((_, i) => i + 1), ...story.steps.map((_, i) => total - 1 - i).filter((k) => k >= 1)];
        for (const [i, at] of path.entries()) {
          if (i > 0) await replayPress(w.page, how, i <= total ? "Next" : "Back");
          const wrong = replayProblems(story, await replayLook(w.page), at);
          if (await drawingGeometry(w.page) !== still) wrong.push("something in the drawing is in another place");
          if (wrong.length) { problems.push(`${story.name} (${how}), ${at === null ? "all steps" : `step ${at}`} reached by ${i === 0 ? "opening" : i <= total ? "Next" : "Back"}: ${wrong.join("; ")}`); break; }
        }
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Show all, or Escape, leaves the replay with the story as it opened; Back stops at step 1 and Next at the last step (the arrow keys too); in the atlas the keys do not touch the story
  async storyReplayLeavesAndStopsAtTheEnds() {
    const problems: string[] = [], story = EXAMPLE_STORIES[1]!, total = story.steps.length;
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const say = (problem: string) => problems.push(problem);
    const check = async (what: string, at: number | null) => replayProblems(story, await replayLook(w.page), at).forEach((p) => say(`${what}: ${p}`));
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      const opening = JSON.stringify(await replayLook(w.page)), still = await drawingGeometry(w.page);
      const first = await replayLook(w.page);
      if (first.back?.disabled !== true || first.next?.disabled !== false) say(`with every step shown, Back should be disabled and Next enabled: ${JSON.stringify({ back: first.back, next: first.next })}`);
      await replayPress(w.page, "buttons", "Next");
      await check("after Next", 1);
      if ((await replayLook(w.page)).back?.disabled !== true) say("Back can be pressed at step 1");
      await replayPress(w.page, "keys", "Back");
      await check("the left key at step 1", 1);
      for (let k = 2; k <= total; k++) await replayPress(w.page, "buttons", "Next");
      await check("at the last step", total);
      if ((await replayLook(w.page)).next?.disabled !== true) say("Next can be pressed at the last step");
      await replayPress(w.page, "keys", "Next");
      await check("the right key at the last step", total);
      for (const leave of ["Show all", "Escape"] as const) {
        for (let k = total; k > 3; k--) await replayPress(w.page, "buttons", "Back");
        await check(`before leaving with ${leave}`, 3);
        if (leave === "Show all") await replayPress(w.page, "buttons", "Show all"); else await w.page.keyboard.press("Escape");
        await check(`after ${leave}`, null);
        if (JSON.stringify(await replayLook(w.page)) !== opening) say(`after ${leave} the story does not look as it did when it opened`);
        if (await drawingGeometry(w.page) !== still) say(`after ${leave} something in the drawing is in another place`);
        await replayPress(w.page, "buttons", "Next");  // the next round starts again from the last step
        for (let k = 2; k <= total; k++) await replayPress(w.page, "buttons", "Next");
      }
      await replayPress(w.page, "buttons", "Show all");
      await pressButton(w.page, "Atlas");
      await until("the atlas is drawn", () => w.page.evaluate(() => Array.from(document.querySelectorAll("#canvas .node")).some((n) => n.getClientRects().length > 0)));
      await w.page.keyboard.press("ArrowRight");
      await w.page.keyboard.press("Escape");
      await pressButton(w.page, "Story");
      await until("the story is back", () => storyIsShown(w.page));
      await check("back from the atlas after ArrowRight and Escape there", null);
      if (JSON.stringify(await replayLook(w.page)) !== opening) say("back from the atlas the story does not look as it did when it opened");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A step of the list, clicked, takes the replay to that step: from every step shown, from another step, forwards and backwards
  async storyReplayJumpsToClickedStep() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!;
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      const still = await drawingGeometry(w.page);
      for (const { at, on } of [{ at: 5, on: "b" }, { at: 2, on: "span.num" }, { at: 8, on: "" }, { at: 1, on: "b" }]) {
        await w.page.locator(`#story ol[data-steps] > li:nth-child(${at}) ${on}`.trim()).first().click();
        const wrong = replayProblems(story, await replayLook(w.page), at);
        if (await drawingGeometry(w.page) !== still) wrong.push("something in the drawing is in another place");
        if (wrong.length) problems.push(`clicking ${on ? `the ${on} of ` : ""}line ${at}: ${wrong.join("; ")}`);
      }
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The steps of a story grouped by phase. A story whose steps have no `phase` shows no heading in the list and no strip above it. One whose steps have them shows, in the list, a heading
  // `li[data-phase]` with the name of the phase right before its first step, and above the list a strip `[data-phases]` with one chip (button) for each phase; a chip shows the replay
  // up to the first step of its phase, and a line of the list still shows its own step (the headings are not steps). A step with no phase continues the phase before it.
  async storyGroupsItsStepsByPhase() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, total = story.steps.length;
    const PHASES = [{ name: "Setup", first: 1 }, { name: "Run", first: 3 }, { name: "Scoring", first: 6 }];  // the steps between two of these continue the phase before
    const say = (problem: string) => problems.push(problem);
    const phaseLook = (page: Page) => page.evaluate(() => {
      const story = document.getElementById("story")!, list = story.querySelector("ol[data-steps]")!, strip = story.querySelector("[data-phases]");
      return {
        headings: Array.from(list.querySelectorAll(":scope > li[data-phase]")).map((h) => ({ text: h.textContent!.trim(), before: h.nextElementSibling?.querySelector(".num")?.textContent ?? null })),
        chips: strip ? Array.from(strip.querySelectorAll("button")).map((b) => b.textContent!.trim()) : null,
        stripIsAboveTheList: !!strip && strip.closest("aside") === list.closest("aside") && strip.getBoundingClientRect().bottom <= list.getBoundingClientRect().top,
        lines: Array.from(list.querySelectorAll(":scope > li:not([data-phase])")).map((l) => l.querySelector(".num")?.textContent ?? null),
      };
    });
    // where the line of step n is among the children of the list, headings included
    const lineSelector = async (page: Page, n: number) => `#story ol[data-steps] > li:nth-child(${await page.evaluate((k: number) => {
      const lines = Array.from(document.querySelectorAll("#story ol[data-steps] > li:not([data-phase])"));
      return Array.from(lines[k - 1]!.parentElement!.children).indexOf(lines[k - 1]!) + 1;
    }, n)}) b`;
    const root = await storyRoot(), withPhases = await storyRoot();
    const source = await readExample(story.name);
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("the story with no phases is drawn", () => storyIsShown(w.page));
      const plain = await phaseLook(w.page);
      if (plain.headings.length) say(`a story with no phases shows ${plain.headings.length} headings in its list`);
      if (plain.chips !== null) say(`a story with no phases shows a strip of phases: ${JSON.stringify(plain.chips)}`);
      if (plain.lines.length !== total) say(`a story with no phases lists ${plain.lines.length} steps, expected ${total}`);

      const phased = structuredClone(source);
      PHASES.forEach((phase) => { phased.walkthroughs[0].steps[phase.first - 1].phase = phase.name; });
      await w.open(await buildPiecesMap(withPhases, phased));
      await w.page.goto(w.base + "/");
      await until("the story with phases is drawn", () => storyIsShown(w.page));
      const look = await phaseLook(w.page);
      const names = PHASES.map((p) => p.name);
      if (JSON.stringify(look.headings.map((h) => h.text)) !== JSON.stringify(names)) say(`the list shows the headings ${JSON.stringify(look.headings.map((h) => h.text))}, expected ${JSON.stringify(names)}`);
      if (JSON.stringify(look.headings.map((h) => h.before)) !== JSON.stringify(PHASES.map((p) => String(p.first)))) say(`the headings come before the steps ${JSON.stringify(look.headings.map((h) => h.before))}, expected ${JSON.stringify(PHASES.map((p) => String(p.first)))}`);
      if (JSON.stringify(look.lines) !== JSON.stringify(story.steps.map((_, i) => String(i + 1)))) say(`the steps of the list are numbered ${JSON.stringify(look.lines)}, expected 1 to ${total}`);
      if (JSON.stringify(look.chips) !== JSON.stringify(names)) say(`the strip has the chips ${JSON.stringify(look.chips)}, expected ${JSON.stringify(names)}`);
      else if (!look.stripIsAboveTheList) say("the strip is not above the list of steps, in the same column");

      const still = await drawingGeometry(w.page);
      if (look.chips?.length === PHASES.length) {
        await w.page.click("#story [data-phases] button:nth-child(2)");
        const wrong = replayProblems(story, await replayLook(w.page), PHASES[1]!.first);
        if (await drawingGeometry(w.page) !== still) wrong.push("something in the drawing is in another place");
        if (wrong.length) say(`a click on the chip Run, expected the replay at step ${PHASES[1]!.first}: ${wrong.join("; ")}`);
      }
      await w.page.locator(await lineSelector(w.page, 5)).first().click();  // a line that comes after two headings
      const wrong = replayProblems(story, await replayLook(w.page), 5);
      if (await drawingGeometry(w.page) !== still) wrong.push("something in the drawing is in another place");
      if (wrong.length) say(`a click on line 5 of the list: ${wrong.join("; ")}`);
    } finally { await w.close(); await rm(withPhases, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // While the story is shown the tools of the canvas keep their keys (/ search, 0 fit, + and - zoom, e connections) and do not touch the replay; starting the tour or the cards, with the key
  // (t, s) or the header button, leaves the story and starts that mode: one mode at a time
  async storyKeepsTheAtlasKeysOut() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, total = story.steps.length;
    const source = { ...(await readExample(story.name)), cards: [{ id: "q1", q: "What happens to a metric that is not declared?", a: "It disappears without an error.", piece: "scorers" }] };
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    const say = (problem: string) => problems.push(problem);
    const quiet = () => new Promise((r) => setTimeout(r, 700));  // the zoom keys animate for about a third of a second
    const zoom = () => w.page.evaluate(() => document.getElementById("zlabel")!.textContent);
    const connections = () => w.page.evaluate(() => document.getElementById("edgesBtn")!.getAttribute("aria-checked"));
    const bodyClasses = (page: Page) => page.evaluate(() => Array.from(document.body.classList).filter((c) => c === "touring" || c === "studying" || c === "story-open"));
    const shown = (id: string) => w.page.evaluate((i: string) => document.getElementById(i)!.getClientRects().length > 0, id);
    // a button of the header is pressed the way a person does: if it cannot be reached, that is the finding
    const pressHeader = (view: string) => w.page.locator(`#viewSel [data-view="${view}"]`).click({ timeout: 3000 }).catch(() => say(`the header has no button ${view} that can be pressed with the story shown`));
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      const start = await zoom();  // the canvas fitted beside the panel, before a step moves it
      await replayPress(w.page, "buttons", "Next");
      await w.page.keyboard.press("+"); await quiet();
      if ((await zoom()) === start) say(`with the story shown, + leaves the zoom at ${start}`);
      await w.page.keyboard.press("0"); await quiet();
      if ((await zoom()) !== start) say(`with the story shown, 0 does not fit the canvas again: the zoom is ${await zoom()}, it was ${start} when the story opened`);
      await w.page.keyboard.press("-"); await quiet();
      if ((await zoom()) === start) say(`with the story shown, - leaves the zoom at ${start}`);
      const connected = await connections();
      await w.page.keyboard.press("e");
      if ((await connections()) === connected) say(`with the story shown, e leaves the connections ${connected === "true" ? "shown" : "hidden"}`);
      await w.page.keyboard.press("e");
      await w.page.keyboard.press("/");
      if (!(await w.page.evaluate(() => document.activeElement?.id === "q"))) say("with the story shown, / does not put the focus on the search");
      await w.page.evaluate(() => (document.activeElement as HTMLElement).blur());
      const look = await replayLook(w.page);
      if (!(await storyIsShown(w.page)) || JSON.stringify(look.counters) !== JSON.stringify([`Step 1 of ${total}`])) say(`those keys left the story or moved the replay: the counter reads ${JSON.stringify(look.counters)}, expected Step 1 of ${total}`);

      const modes = [
        { how: "the key t", start: () => w.page.keyboard.press("t"), class: "touring", panel: "tour" },
        { how: "the key s", start: () => w.page.keyboard.press("s"), class: "studying", panel: "study" },
        { how: "the Tour button of the header", start: () => pressHeader("tour"), class: "touring", panel: "tour" },
        { how: "the Cards button of the header", start: () => pressHeader("cards"), class: null, panel: null },
      ];
      for (const mode of modes) {
        await w.page.reload();
        await until("the story is drawn again", () => storyIsShown(w.page));
        await mode.start();
        await until("the story is left", async () => !(await storyIsShown(w.page)), 3000).catch(() => say(`starting with ${mode.how}, the story is still shown`));
        const classes: string[] = await bodyClasses(w.page);
        if (classes.includes("story-open")) say(`starting with ${mode.how}, body keeps the class story-open`);
        if (mode.class && !classes.includes(mode.class)) say(`${mode.how} does not start its mode: body has the classes ${JSON.stringify(classes)}, expected ${mode.class}`);
        if (mode.panel && !(await shown(mode.panel))) say(`${mode.how} does not show the panel #${mode.panel}`);
        if ((await buttonsNamed(w.page, "Story")) !== 1) say(`after ${mode.how} the header does not offer one control named Story`);
      }
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A click on a piece on the canvas, with the story shown, opens the page of that piece over the story. While it is open the keys of the replay do nothing, and closing it (the Close button or Escape)
  // leaves the story at the step it was on, looking the same. The page is opened by the click; if the click does nothing it is opened with the viewer's own openNav, so the keys are still judged.
  async storyPieceOpensItsPage() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, AT = 3;
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const say = (problem: string) => problems.push(problem);
    const reader = () => w.page.evaluate(() => { const r = document.getElementById("reader")!; return { open: !r.hidden && r.getClientRects().length > 0, piece: r.dataset.piece ?? null }; });
    const replayIsAtStep = async (what: string) => { const wrong = replayProblems(story, await replayLook(w.page), AT); if (wrong.length) say(`${what}: ${wrong.join("; ")}`); };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      for (const how of ["the Close button", "Escape"]) {
        await w.page.locator(`#story ol[data-steps] > li:nth-child(${AT}) b`).first().click();
        const still = await drawingGeometry(w.page);
        await w.page.locator('#storyDrawing .sbox[data-piece="worker"]').click({ timeout: 3000 }).catch(() => null);  // a box that cannot be clicked is reported below as a page that did not open
        const opened = await until("the page of the piece opens", async () => (await reader()).open, 2000).then(() => true, () => false);
        if (!opened) {
          say(`${how}: a click on the piece worker on the canvas, with the story shown, did not open its page`);
          await w.page.evaluate(() => (globalThis as unknown as { openNav(id: string, fresh: boolean): void }).openNav("worker", true));
        }
        const now = await reader();
        if (!now.open || now.piece !== "worker") say(`${how}: the reader shows ${JSON.stringify(now)}, expected the page of worker`);
        await until("the page of worker is loaded", async () => (await w.page.frames().find((f) => f.url().endsWith("worker.html"))?.evaluate(() => document.querySelector("h1")?.textContent)) === "Durable worker", 5000)
          .catch(() => say(`${how}: the page opened is not the one of the piece worker (its h1 is not "Durable worker")`));
        if (!(await storyIsShown(w.page))) say(`${how}: the story is not under the page of the piece`);

        for (const key of ["ArrowRight", "ArrowLeft"]) {
          await w.page.keyboard.press(key);
          await replayIsAtStep(`with the page of a piece open, ${key} moved the replay`);
        }
        if (how === "Escape") await w.page.keyboard.press("Escape"); else await pressButton(w.page, "Close");
        if ((await reader()).open) say(`${how} did not close the page of the piece`);
        await replayIsAtStep(`after ${how} closed the page`);
        if (await drawingGeometry(w.page) !== still) say(`after ${how} closed the page, something in the drawing of the story is in another place`);
      }
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // With the story open, Tab reaches a step of the list from the controls above it and Enter takes the replay to that step
  async storyPiecesAndStepsWorkFromTheKeyboard() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, STEP = 3, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    // Tab from the Next button until the focus is on (or inside) what `where` finds, at most `limit` times; returns whether it got there
    const tabTo = async (where: () => Promise<boolean>, limit = 20) => {
      await w.page.locator("#story .replay button:not([disabled])").first().focus();
      for (let n = 0; n < limit; n++) { await w.page.keyboard.press("Tab"); if (await where()) return true; }
      return false;
    };
    const onStep = (n: number) => () => w.page.evaluate((k: number) => {
      const lines = Array.from(document.querySelectorAll("#story ol[data-steps] > li:not([data-phase])"));
      return document.activeElement?.closest("#story ol[data-steps] > li") === lines[k - 1];
    }, n);
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      if (!(await tabTo(onStep(STEP)))) say(`Tab did not reach step ${STEP} of the list`);
      else {
        await w.page.keyboard.press("Enter");
        const wrong = replayProblems(story, await replayLook(w.page), STEP);
        if (wrong.length) say(`Enter on step ${STEP} of the list: ${wrong.join("; ")}`);
      }
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The map of a Claude session (its source has `session`) that names a story opens on it like a system map: the replay, the failing steps and a click on a piece work; the same
  // session map with no story opens on the atlas, with no control to the story
  async sessionMapOpensOnItsStory() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const session = { id: SESSION_ID, cwd: "/tmp/project", day: "2026-12-03" };
    const withStory = { ...(await readExample(story.name)), session }, withoutStory = { ...withStory };
    delete withoutStory.story;
    const root = await storyRoot(), plainRoot = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, withStory));
    try {
      await until("the session map opens on its story", () => storyIsShown(w.page));
      const claim = await w.page.evaluate(() => (document.querySelector("#story h1")?.textContent ?? "").trim());
      if (claim !== story.claim) say(`the title is ${JSON.stringify(claim)}, not the claim`);
      replayProblems(story, await replayLook(w.page), null).forEach((p) => say(`opened: ${p}`));
      for (let n = 1; n <= 6; n++) {  // step 6 is the first that fails
        await replayPress(w.page, "buttons", "Next");
        if (n === 1 || n === 6) replayProblems(story, await replayLook(w.page), n).forEach((p) => say(`at step ${n}: ${p}`));
      }
      await w.page.locator('#storyDrawing .sbox[data-piece="runner"]').click({ timeout: 3000 }).catch(() => null);  // a box that cannot be clicked is reported below as a page that did not open
      const opened = await until("the page of the piece opens", () => w.page.evaluate(() => { const r = document.getElementById("reader")!; return !r.hidden && r.getClientRects().length > 0 && r.dataset.piece === "runner"; }), 3000)
        .then(() => true, () => false);
      if (!opened) say("a click on the piece runner on the canvas, with the story of a session map shown, did not open its page");

      await w.open(await buildPiecesMap(plainRoot, withoutStory));
      await w.page.goto(w.base + "/");
      await until("the session map with no story is drawn", () => w.page.evaluate(() => Array.from(document.querySelectorAll("#canvas .node")).some((n) => n.getClientRects().length > 0)));
      if (await storyIsShown(w.page)) say("a session map with no story opens on a story");
      if ((await buttonsNamed(w.page, "Atlas")) + (await buttonsNamed(w.page, "Story")) !== 0) say("a session map with no story offers a control to the story or to the atlas");
    } finally { await w.close(); await rm(plainRoot, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The atlas of a system map says in the top bar, with no menu to open, how many of the pieces that record their depth have a diagram, and a piece that records none carries an
  // amber "no diagram". A note records nothing unless its page draws a diagram, so it counts for neither. The same map with `meta.depth` taken out of map.json shows neither.
  async atlasCountsThePiecesThatHaveADiagram() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const source = {
      nodes: [piece("a", "Main", { states: ["queued", "running"] }), piece("b", "Main", { type: "database", entities: [{ name: "orders", fields: ["id · uuid"] }] }), piece("c", "Main"), piece("d", "Main", { type: "note" })],
      edges: [{ from: "a", to: "b", label: "x", kind: "write" }],
    };
    const AMBER = { background: "rgb(74, 52, 16)", color: "rgb(240, 192, 96)" };
    // the count as the reader sees it: a leaf of the top bar that says it, shown (a closed menu has no boxes)
    const countsShown = (page: Page) => page.evaluate(() => {
      const says = (e: Element) => /have a diagram/.test(e.textContent ?? "");
      return Array.from(document.querySelectorAll("header *")).filter((e) => says(e) && !Array.from(e.children).some(says) && e.getClientRects().length > 0 && !e.closest("details:not([open])")).map((e) => (e.textContent ?? "").trim());
    });
    const badges = (page: Page) => page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll("#canvas .node")).map((n) => {
      const b = Array.from(n.querySelectorAll(".badge")).find((x) => x.textContent?.trim() === "no diagram");
      return [n.id.replace(/^node-/, ""), b ? { background: getComputedStyle(b).backgroundColor, color: getComputedStyle(b).color } : null];
    })));
    const root = await storyRoot(), withoutDepth = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("the atlas is drawn", async () => (await w.page.locator(".node").count()) === 4);
      const shown = await countsShown(w.page);
      if (shown.length !== 1 || !shown[0]!.includes("2 of 3 pieces have a diagram")) say(`with depth recorded, the top bar shows ${JSON.stringify(shown)}, expected one text with "2 of 3 pieces have a diagram" that is visible with no menu opened`);
      const marked = await badges(w.page);
      if (JSON.stringify(marked) !== JSON.stringify({ a: null, b: null, c: AMBER, d: null })) say(`with depth recorded, the "no diagram" badges are ${JSON.stringify(marked)}, expected only c, in amber ${JSON.stringify(AMBER)}`);

      const folder = await buildPiecesMap(withoutDepth, source), path = join(folder, "map.json"), map = JSON.parse(await readFile(path, "utf8"));
      for (const s of map.screens) delete s.meta.depth;  // a map written before depth existed
      await writeFile(path, JSON.stringify(map));
      await w.open(folder);
      await w.page.goto(w.base + "/");
      await until("the older map is drawn", async () => (await w.page.locator(".node").count()) === 4);
      if ((await countsShown(w.page)).length) say("a map whose pieces record no depth still says how many pieces have a diagram");
      const none = await badges(w.page);
      if (Object.values(none).some(Boolean)) say(`a map whose pieces record no depth still shows "no diagram" badges: ${JSON.stringify(none)}`);
    } finally { await w.close(); await rm(withoutDepth, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A piece of type rule is tagged "Rule" in the atlas and has a card of its own: a double border in a colour that no other type uses, neither the amber of "missing" nor the red of "fails".
  // A service and a data store keep their tag and their look.
  async atlasGivesARuleItsOwnCard() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const source = {
      nodes: [
        piece("s", "Main"),
        piece("r", "Main", { type: "rule", table: { question: "Is it free?", cases: [{ when: "the order has no items", result: "free" }] } }),
        piece("d", "Main", { type: "database", entities: [{ name: "orders", fields: ["id · uuid"] }] }),
      ],
      edges: [{ from: "s", to: "d", label: "x", kind: "write" }],
    };
    const AMBER = "rgb(232, 176, 74)", RED = "rgb(239, 122, 112)";
    const cards = (page: Page) => page.evaluate(() => Object.fromEntries(["s", "r", "d"].map((id) => {
      const card = document.querySelector(`#node-${id} .piece`)!, tag = document.querySelector(`#node-${id} .tag.kind`)!, css = getComputedStyle(card);
      return [id, { tag: (tag.textContent ?? "").trim(), style: css.borderTopStyle, color: css.borderTopColor, bottom: css.borderBottomWidth, radius: css.borderTopLeftRadius }];
    })));
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("the atlas is drawn", async () => (await w.page.locator(".node").count()) === 3);
      const { s, r, d } = await cards(w.page) as Record<string, { tag: string; style: string; color: string; bottom: string; radius: string }>;
      if (r!.tag !== "Rule") say(`the rule is tagged "${r!.tag}", expected "Rule"`);
      if (s!.tag !== "Service") say(`the service is tagged "${s!.tag}", expected "Service"`);
      if (d!.tag !== "Data store") say(`the data store is tagged "${d!.tag}", expected "Data store"`);
      if (r!.style !== "double") say(`the rule card has a ${r!.style} border, expected a double one`);
      if ([s!.color, d!.color, AMBER, RED].includes(r!.color)) say(`the rule card border colour ${r!.color} is the one of a service ${s!.color}, a data store ${d!.color}, amber or red`);
      if (s!.style !== "solid" || s!.color !== "rgb(51, 61, 73)" || s!.radius !== "12px") say(`the service card changed: ${JSON.stringify(s)}`);
      if (d!.style !== "solid" || d!.bottom !== "4px" || d!.color !== "rgb(63, 143, 134)") say(`the data store card changed: ${JSON.stringify(d)}`);
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Pointing at a piece of the atlas, or moving the keyboard focus to it, fades the arrows that do not touch it and the pieces that are not at the end of one of them; leaving puts
  // everything back. The fade is an opacity (its own times that of its ancestors); nothing moves and nothing is removed. A click still opens the page of the piece.
  async atlasFadesWhatIsNotAroundThePieceYouPointAt() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const ids = ["a", "b", "c", "d", "e"], chain = ids.slice(1).map((to, i) => ({ from: ids[i]!, to, label: "x", kind: "call" }));
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, { nodes: ids.map((id) => piece(id, "Main")), edges: chain }));
    // what is faded now: the pieces by id and the arrows as "from>to" (an arrow is its line and its label: faded when either is)
    const faded = (page: Page) => page.evaluate(() => {
      const seen = (e: Element) => { let o = 1; for (let x: Element | null = e; x && x.id !== "canvas"; x = x.parentElement) o *= Number(getComputedStyle(x).opacity); return o; };
      const nodes = Array.from(document.querySelectorAll("#canvas .node")).filter((n) => Math.min(seen(n), ...Array.from(n.querySelectorAll(".piece")).map(seen)) < 1).map((n) => n.id.replace(/^node-/, ""));
      const arrows = new Map<string, number>();
      for (const e of Array.from(document.querySelectorAll("#canvas [data-from][data-to]")).filter((x) => !x.classList.contains("hit"))) {
        const key = `${e.getAttribute("data-from")}>${e.getAttribute("data-to")}`;
        arrows.set(key, Math.min(arrows.get(key) ?? 1, seen(e)));
      }
      return { nodes: nodes.sort(), drawn: Array.from(arrows.keys()).sort(), arrows: Array.from(arrows).filter(([, o]) => o < 1).map(([k]) => k).sort() };
    });
    const parts = (page: Page) => page.evaluate(() => ({ lines: document.querySelectorAll("#svg path").length, labels: document.querySelectorAll("#canvas .lab").length }));
    const reaches = async (what: string, nodes: string[], arrows: string[]) => {
      const want = JSON.stringify({ nodes, arrows });
      let now = await faded(w.page);
      for (let i = 0; i < 20 && JSON.stringify({ nodes: now.nodes, arrows: now.arrows }) !== want; i++) { await new Promise((r) => setTimeout(r, 150)); now = await faded(w.page); }
      if (JSON.stringify({ nodes: now.nodes, arrows: now.arrows }) !== want) say(`${what}: faded ${JSON.stringify({ nodes: now.nodes, arrows: now.arrows })}, expected ${want}`);
    };
    try {
      await until("the atlas is drawn", async () => (await w.page.locator(".node").count()) === 5);
      const still = JSON.stringify(await atlasPieces(w.page)), built = await parts(w.page), start = await faded(w.page);
      if (JSON.stringify(start.drawn) !== JSON.stringify(chain.map((e) => `${e.from}>${e.to}`))) say(`the arrows drawn carry data-from and data-to ${JSON.stringify(start.drawn)}, expected ${JSON.stringify(chain.map((e) => `${e.from}>${e.to}`))}`);
      await reaches("before pointing at anything", [], []);

      await w.page.hover("#node-b");
      await reaches("pointing at b", ["d", "e"], ["c>d", "d>e"]);
      if (JSON.stringify(await atlasPieces(w.page)) !== still) say("pointing at b moved a piece");
      if (JSON.stringify(await parts(w.page)) !== JSON.stringify(built)) say("pointing at b removed or added arrows");
      await w.page.hover("#q");
      await reaches("after the pointer left b", [], []);

      await w.page.locator("#node-c").focus();
      await reaches("with the focus on c", ["a", "e"], ["a>b", "d>e"]);
      await w.page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await reaches("after the focus left c", [], []);

      await w.page.hover("#node-b");
      await w.page.click("#node-b");
      await until("the page of b opens", () => w.page.evaluate(() => { const r = document.getElementById("reader")!; return !r.hidden && r.getClientRects().length > 0 && r.dataset.piece === "b"; }), 3000)
        .catch(() => say("a click on b, which is being pointed at, did not open its page"));
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The fade is a feature of the atlas of pieces: pointing at a screen of a map of screens, or moving the keyboard focus to it, leaves every screen and arrow as it is
  async mapOfScreensDoesNotFadeWhatYouPointAt() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const root = await mkdtemp(join(tmpdir(), "fe-screens-fade-"));
    const w = await openedMap(root, await buildScreensMap(root, false));
    const fade = (page: Page) => page.evaluate(() => ({ focus: document.getElementById("canvas")!.dataset.focus ?? null, faded: document.querySelectorAll("#canvas .faded").length }));
    try {
      await until("the four screens are drawn", async () => (await w.page.locator(".node").count()) === 4);
      await w.page.hover("#node-a2");
      await new Promise((r) => setTimeout(r, 300));
      const pointed = await fade(w.page);
      if (pointed.focus !== null || pointed.faded) say(`pointing at a2 leaves data-focus ${JSON.stringify(pointed.focus)} and ${pointed.faded} faded elements, expected none`);
      await w.page.hover("#q");
      await w.page.locator("#node-a2").focus();
      await new Promise((r) => setTimeout(r, 300));
      const focused = await fade(w.page);
      if (focused.focus !== null || focused.faded) say(`the focus on a2 leaves data-focus ${JSON.stringify(focused.focus)} and ${focused.faded} faded elements, expected none`);
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The tour of a map of screens that has a journey numbers each screen of it (a screen seen twice keeps its first number), lights the one of the step, and the numbers go with the tour
  async journeyNumbersTheScreensOfTheTour() {
    const root = await mkdtemp(join(tmpdir(), "fe-journey-"));
    const w = await openedMap(root, await buildScreensMap(root, true));
    const problems: string[] = [];
    const say = (m: string) => problems.push(m);
    try {
      await until("the four screens are drawn", async () => (await w.page.locator(".node").count()) === 4);
      if (!(await w.page.locator("#tourBtn").isVisible())) say("a map of screens with a journey has no tour button");
      else await w.page.click("#tourBtn");
      await until("the tour runs", () => w.page.evaluate(() => document.body.classList.contains("touring"))).catch(() => say("the tour did not start"));
      const first = await journeyLook(w.page);
      const steps = JSON.stringify(Object.fromEntries(Object.entries(first).map(([id, l]) => [id, l.step])));
      if (steps !== JSON.stringify({ a1: "1", a2: "2", a3: "3", side: null })) say(`the numbers on the screens at step 1: ${steps}, expected a1 1 (not 4), a2 2, a3 3 and none on side`);
      if (!first.a1!.lit || first.a2!.lit || first.a3!.lit) say(`at step 1 only a1 is lit: ${JSON.stringify(Object.entries(first).map(([id, l]) => [id, l.lit]))}`);
      if (first.a2!.opacity <= 0.5 || first.a3!.opacity <= 0.5) say(`a screen of the journey that is not the current one fades out: a2 ${first.a2!.opacity}, a3 ${first.a3!.opacity}`);
      if (first.side!.opacity > 0.5) say(`a screen outside the journey is not dimmed: side ${first.side!.opacity}`);
      await w.page.keyboard.press("ArrowRight");
      await until("step 2 lights a2", () => w.page.evaluate(() => document.getElementById("node-a2")!.classList.contains("ton"))).catch(() => say("the next step did not light a2"));
      const second = await journeyLook(w.page);
      if (second.a1!.step !== "1" || second.a2!.step !== "2" || !second.a2!.lit || second.a1!.lit) say(`at step 2: ${JSON.stringify(second)}`);
      await w.page.keyboard.press("Escape");
      await until("the tour ends", () => w.page.evaluate(() => !document.body.classList.contains("touring"))).catch(() => say("Escape did not end the tour"));
      const left = await badgesInPage(w.page);
      if (left) say(`${left} numbers stay on the board after the tour ends`);
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Nothing new shows on a map of screens with no journey (no tour button, no number) nor on a map of pieces whose tour runs (no number)
  async journeyShowsNothingWithoutAJourney() {
    const root = await mkdtemp(join(tmpdir(), "fe-nojourney-")), piecesRoot = await mkdtemp(join(tmpdir(), "fe-nojourney-pieces-"));
    const w = await openedMap(root, await buildScreensMap(root, false));
    const problems: string[] = [];
    const say = (m: string) => problems.push(m);
    try {
      await until("the four screens are drawn", async () => (await w.page.locator(".node").count()) === 4);
      if (await w.page.locator("#tourBtn").isVisible()) say("a map of screens with no journey shows the tour button");
      await w.page.keyboard.press("t");
      await new Promise((r) => setTimeout(r, 300));
      if (await w.page.evaluate(() => document.body.classList.contains("touring"))) say("the key t starts a tour on a map of screens with no journey");
      if (await badgesInPage(w.page)) say("a map of screens with no journey shows numbers");

      await w.open(await buildPiecesMap(piecesRoot, {
        nodes: [piece("api", "Core"), piece("db", "Core")], edges: [{ from: "api", to: "db", label: "writes", kind: "write" }],
        walkthroughs: [{ id: "t", title: "T", steps: [{ piece: "api", title: "api", note: "n" }, { piece: "db", from: "api", title: "db", note: "n" }] }] }));
      await w.page.goto(w.base + "/");
      await until("the pieces are drawn", () => w.page.evaluate(() => !!document.getElementById("node-api") && !!document.getElementById("node-db")));
      await w.page.evaluate(() => (document.querySelector('#viewSel [data-view="tour"]') as HTMLElement).click());
      await until("the tour of the pieces runs", () => w.page.evaluate(() => document.body.classList.contains("touring") && !!document.querySelector(".node.ton"))).catch(() => say("the tour of the map of pieces did not start"));
      if (await badgesInPage(w.page)) say("the tour of a map of pieces shows numbers");
    } finally { await w.close(); await rm(piecesRoot, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Each part of a map of pieces is a framed square around its pieces: a dashed border, a light fill, its name as the heading, no piece of another part inside, and no two squares over each other
  async eachPartIsASquareAroundItsPieces() {
    const problems: string[] = [];
    const root = await storyRoot(), bigRoot = await storyRoot();
    const source = await readExample("evals-story");
    delete source.story;
    const viewOf = (id: string) => ["console", "gateway", "catalog"].includes(id) ? "Intake" : ["worker", "runner", "replay"].includes(id) ? "Runner" : "Scoring";
    source.nodes = source.nodes.map((node: any) => ({ ...node, view: viewOf(node.id) }));
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("the ten pieces are drawn", async () => (await w.page.locator(".node").count()) === 10);
      problems.push(...partProblems(await partsLook(w.page), {
        intake: { title: "Intake", pieces: ["console", "gateway", "catalog"] },
        runner: { title: "Runner", pieces: ["worker", "runner", "replay"] },
        scoring: { title: "Scoring", pieces: ["scorers", "judge", "store", "sampler"] },
      }, "stacked layout"));
      // 31 pieces in 3 views spread into three lanes; one piece with ten tags is taller than a row and opens every row up
      const inView = (view: string, count: number) => Array.from({ length: count }, (_, i) => piece(`${view.toLowerCase()}-${i}`, view, i === 0 && view === "Wide" ? { tags: ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"] } : {}));
      await w.open(await buildPiecesMap(bigRoot, { nodes: [...inView("Wide", 24), ...inView("Narrow", 2), ...inView("Third", 5)], edges: [] }));
      await w.page.goto(w.base + "/");
      await until("the 31 pieces are drawn", async () => (await w.page.locator(".node").count()) === 31);
      const ids = (view: string, count: number) => Array.from({ length: count }, (_, i) => `${view.toLowerCase()}-${i}`);
      problems.push(...partProblems(await partsLook(w.page), {
        wide: { title: "Wide", pieces: ids("Wide", 24) }, narrow: { title: "Narrow", pieces: ids("Narrow", 2) }, third: { title: "Third", pieces: ids("Third", 5) },
      }, "lane layout"));
    } finally { await w.close(); await rm(bigRoot, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A map with one part, a map of screens: no square. A piece the reader drops makes the square of its part grow, and drops back makes it shrink again
  async noSquareForOnePartAndTheSquareFollowsADroppedPiece() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const root = await storyRoot(), screensRoot = await storyRoot(), partsRoot = await storyRoot();
    const source = await readExample("evals-story");
    delete source.story;
    const w = await openedMap(root, await buildPiecesMap(root, source));
    const squares = (page: Page) => page.locator("#canvas .part").count();
    try {
      await until("the ten pieces are drawn", async () => (await w.page.locator(".node").count()) === 10);
      if (await squares(w.page)) say("a map with one part draws a square");
      await w.open(await buildScreensMap(screensRoot, false));
      await w.page.goto(w.base + "/");
      await until("the four screens are drawn", async () => (await w.page.locator(".node").count()) === 4);
      if (await squares(w.page)) say("a map of screens draws a square");

      const scoring = ["scorers", "judge", "store", "sampler"];
      source.nodes = source.nodes.map((node: any) => ({ ...node, view: scoring.includes(node.id) ? "Scoring" : "Core" }));
      await w.open(await buildPiecesMap(partsRoot, source));
      await w.page.goto(w.base + "/");
      await until("the ten pieces are drawn again", async () => (await w.page.locator(".node").count()) === 10);
      await w.page.keyboard.press("0");  // fit: every piece is in the window, so the mouse can reach it
      await new Promise((r) => setTimeout(r, 900));
      const before = (await partsLook(w.page)).squares.scoring;
      if (!before) throw new Error("the part Scoring has no square to follow its pieces");
      const judge = (await partsLook(w.page)).cards.judge!;
      const from = { x: judge.x + judge.w / 2, y: judge.y + 10 }, to = { x: before.x + before.w + 120, y: from.y };
      const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
        await w.page.mouse.move(a.x, a.y); await w.page.mouse.down(); await w.page.mouse.move(b.x, b.y, { steps: 12 }); await w.page.mouse.up();
        await new Promise((r) => setTimeout(r, 300));
      };
      await drag(from, to);
      const moved = await partsLook(w.page), grown = moved.squares.scoring!;
      if (!holds(grown, moved.cards.judge!)) say("after the drop, judge is not inside the square of Scoring");
      if (grown.w <= before.w + 20) say(`the square of Scoring is ${grown.w}px wide after judge was dropped ${Math.round(to.x - from.x)}px to the right, it was ${before.w}px`);
      await drag(to, from);
      const back = (await partsLook(w.page)).squares.scoring!;
      if (Math.abs(back.w - before.w) > 2 || Math.abs(back.h - before.h) > 2) say(`the square is ${back.w} x ${back.h} after judge came back, it was ${before.w} x ${before.h}`);
    } finally { await w.close(); await rm(screensRoot, { recursive: true, force: true }); await rm(partsRoot, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The panel of the story folds away: a button of the header (outside the panel, so it can bring it back) and the key P hide it and show it again; the canvas under it is free and still
  // carries the story (the numbers stay); the choice stays while the map is open, also across the Atlas and Story buttons
  async storyPanelFolds() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await readExample(story.name)));
    const look = () => w.page.evaluate(() => ({
      panel: document.getElementById("story")!.getClientRects().length > 0,
      coversTheCanvas: !!document.elementFromPoint(1400, 450)?.closest("#story"),
      numbers: document.querySelectorAll("#storyDrawing .stag[data-step]").length,
      storyMode: document.body.classList.contains("story-open"),
    }));
    const expectFolded = async (what: string) => {
      const now = await look();
      if (now.panel || now.coversTheCanvas) say(`${what}: the panel is still over the canvas (${JSON.stringify(now)})`);
      if (now.numbers !== story.steps.length || !now.storyMode) say(`${what}: the story left the canvas (${JSON.stringify(now)})`);
      if ((await buttonsNamed(w.page, "Show panel")) !== 1 || (await buttonsNamed(w.page, "Hide panel")) !== 0) say(`${what}: the header does not offer one control named Show panel and no Hide panel`);
    };
    const expectShown = async (what: string) => {
      const now = await look();
      if (!now.panel || !now.coversTheCanvas) say(`${what}: the panel is not over the canvas (${JSON.stringify(now)})`);
      if ((await buttonsNamed(w.page, "Hide panel")) !== 1 || (await buttonsNamed(w.page, "Show panel")) !== 0) say(`${what}: the header does not offer one control named Hide panel and no Show panel`);
    };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      if ((await buttonsNamed(w.page, "Hide panel")) !== 1) throw new Error("the story does not offer one control named Hide panel");
      await expectShown("when the story opens");
      await pressButton(w.page, "Hide panel");
      await expectFolded("after the button");
      await pressButton(w.page, "Show panel");
      await expectShown("after the button again");
      await w.page.keyboard.press("p");
      await expectFolded("after the key P");
      await w.page.keyboard.press("p");
      await expectShown("after the key P again");
      await w.page.keyboard.press("p");
      await pressButton(w.page, "Atlas");
      await until("the atlas is drawn", () => w.page.evaluate(() => !document.body.classList.contains("story-open")));
      await pressButton(w.page, "Story");
      await until("the story is back on the canvas", () => w.page.evaluate(() => document.body.classList.contains("story-open")));
      await expectFolded("back from the atlas");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Going to a step moves the canvas: the arrow of the step, its two pieces and its number are in view (the panel excluded, or the whole window when it is folded), the number is at least
  // 16 px wide and the zoom never passes 100%, whatever zoom the reader had. Next, Back, a chip, a line of the list and the key all do it; Show all puts the whole story in view. A step with
  // no `from` has no arrow: its number is on its piece.
  async canvasFollowsTheStep() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, session = EXAMPLE_STORIES[1]!;
    const source = await readExample(story.name);
    [{ name: "Setup", first: 1 }, { name: "Run", first: 3 }, { name: "Scoring", first: 6 }].forEach((phase) => { source.walkthroughs[0].steps[phase.first - 1].phase = phase.name; });
    const root = await storyRoot(), sessionRoot = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    const check = async (story: (typeof EXAMPLE_STORIES)[number], n: number, where: string) => {
      const s = story.steps[n - 1]!;
      problems.push(...(await stepInViewProblems(w.page, { n, piece: s.piece, from: s.from }, where)));
    };
    const clickLine = (n: number) => w.page.evaluate((k: number) => (document.querySelectorAll("#story ol[data-steps] > li:not([data-phase])")[k - 1] as HTMLElement).click(), n);
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      await zoomInByHand(w.page);
      for (let n = 1; n <= story.steps.length; n++) { await replayPress(w.page, "buttons", "Next"); await check(story, n, `Next, step ${n}`); }
      for (const n of [7, 6]) { await replayPress(w.page, "buttons", "Back"); await check(story, n, `Back, step ${n}`); }
      await w.page.click("#story [data-phases] button:nth-child(2)");
      await check(story, 3, "the chip Run");
      await clickLine(5);
      await check(story, 5, "a click on line 5");
      if ((await buttonsNamed(w.page, "Hide panel")) !== 1) {
        problems.push("the story does not offer one control named Hide panel");
        await clickLine(6);
      } else {
        await pressButton(w.page, "Hide panel");
        await check(story, 5, "folding the panel on step 5");
        await replayPress(w.page, "keys", "Next");
        await check(story, 6, "Next with the panel folded, step 6");
        await pressButton(w.page, "Show panel");
        await check(story, 6, "showing the panel on step 6");
      }
      await replayPress(w.page, "buttons", "Show all");
      await canvasAtRest(w.page);
      const lost = await w.page.evaluate((ids: string[]) => {
        const view = document.getElementById("view")!.getBoundingClientRect(), panel = document.getElementById("story")!.getBoundingClientRect();
        const outside = (e: Element) => { const r = e.getBoundingClientRect(); return !(r.left >= view.left - 0.5 && r.right <= panel.left + 0.5 && r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5); };
        const boxes = ids.map((id) => ({ id, e: document.querySelector(`#storyDrawing .sbox[data-piece="${id}"]`) }));
        return [...boxes.filter((b) => !b.e).map((b) => "missing " + b.id), ...[...boxes.flatMap((b) => (b.e ? [b.e] : [])), ...Array.from(document.querySelectorAll("#storyDrawing .stag[data-step] .num"))].filter(outside).map((e) => e.getAttribute("data-piece") || "number " + e.textContent)];
      }, Object.keys(story.pieces));
      if (lost.length) problems.push(`Show all: ${JSON.stringify(lost)} are not in view`);

      await w.open(await buildPiecesMap(sessionRoot, await readExample(session.name)));
      await w.page.goto(w.base + "/");
      await until("the session story is drawn", () => storyIsShown(w.page));
      await zoomInByHand(w.page);
      for (const n of [1, 2]) { await replayPress(w.page, "keys", "Next"); await check(session, n, `the key, step ${n} of the session story`); }
    } finally { await w.close(); await rm(sessionRoot, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // On a map with two or more parts each line of the list names the part of its piece (the title of its flow); a map with one part names none
  async storyLinesNameTheirPart() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const source = await readExample(story.name);
    const parts = ["Intake", "Runner", "Scoring"];
    const viewOf = (id: string) => ["console", "gateway", "catalog"].includes(id) ? "Intake" : ["worker", "runner", "replay"].includes(id) ? "Runner" : "Scoring";
    const twoParts = { ...source, nodes: source.nodes.map((node: any) => ({ ...node, view: viewOf(node.id) })) };
    const expected = ["Intake", "Intake", "Runner", "Runner", "Runner", "Scoring", "Scoring", "Scoring"];  // the parts of gateway, catalog, worker, runner, replay, scorers, judge, store
    const root = await storyRoot(), oneRoot = await storyRoot();
    const lines = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll("#story ol[data-steps] > li:not([data-phase])")).map((l) => l.textContent ?? ""));
    const w = await openedMap(root, await buildPiecesMap(root, twoParts));
    try {
      await until("the story of two parts is drawn", () => storyIsShown(w.page));
      const shown = await lines(w.page);
      if (shown.length !== expected.length) say(`the list has ${shown.length} lines, expected ${expected.length}`);
      expected.forEach((part, i) => {
        const text = shown[i] ?? "";
        if (!text.includes(part)) say(`line ${i + 1} does not name its part ${part}: ${JSON.stringify(text)}`);
        for (const other of parts.filter((p) => p !== part)) if (text.includes(other)) say(`line ${i + 1} names ${other}, its part is ${part}`);
      });
      await w.open(await buildPiecesMap(oneRoot, source));
      await w.page.goto(w.base + "/");
      await until("the story of one part is drawn", () => storyIsShown(w.page));
      const one = await lines(w.page);
      if (one.length !== expected.length) say(`the list of the map with one part has ${one.length} lines, expected ${expected.length}`);
      one.forEach((text, i) => { if (text.includes("System")) say(`line ${i + 1} of the map with one part names its part: ${JSON.stringify(text)}`); });
    } finally { await w.close(); await rm(oneRoot, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // A box of the story is dragged with the mouse (more than DRAG_PX): it follows the pointer by the distance it moved at any zoom, and its arrows, their tags and the lane of its part follow it
  // while it moves. The canvas does not pan, the page of the piece does not open at the end, a click still opens a page (also on a box that was only wiggled by 3 px), the replay keeps working on
  // the moved box, and the place stays after leaving the story and coming back.
  async storyBoxIsDraggedWithItsArrowsTagsAndLane() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!, say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await evalsInThreeParts()));
    const reader = () => w.page.evaluate(() => { const r = document.getElementById("reader")!; return !r.hidden && r.getClientRects().length > 0 ? r.dataset.piece ?? "" : null; });
    const closePage = async () => { await w.page.keyboard.press("Escape"); await until("the page of the piece closes", async () => (await reader()) === null, 3000); await canvasAtRest(w.page); };
    const pieces = async () => (JSON.parse(await drawingGeometry(w.page)) as { pieces: Record<string, [number, number]> }).pieces;
    const lane = () => rectOf(w.page, '#storyDrawing .lane[data-part="intake"]');
    const dragGateway = async (where: string, by: Point) => {
      const before = await storyBox(w.page, "gateway"), still = await transformOf(w.page), anchor = () => storyBox(w.page, "catalog"), was = from(before, await anchor());
      await dragFrom(w.page, middle(before), by, async (half) => {
        const now = await storyBox(w.page, "gateway");
        if (!movedBy(was, from(now, await anchor()), half)) say(`${where}: halfway, gateway is at ${shown(from(now, await anchor()))} from catalog, expected ${shown({ ...was, x: was.x + half.x, y: was.y + half.y })}: the box does not follow the pointer`);
        (await arrowProblems(w.page, story, false)).forEach((p) => say(`${where}, while it moves: ${p}`));
        (await tagsAwayFromTheirArrows(w.page, 4)).forEach((p) => say(`${where}, while it moves: ${p}`));
        if (!holds(await lane(), now)) say(`${where}, while it moves: gateway is outside the lane of its part`);
      });
      const after = await storyBox(w.page, "gateway");
      if (!movedBy(was, from(after, await anchor()), by)) say(`${where}: after the drop gateway is at ${shown(from(after, await anchor()))} from catalog, expected ${shown({ ...was, x: was.x + by.x, y: was.y + by.y })}`);
      if ((await transformOf(w.page)) !== still) say(`${where}: the canvas moved (it panned) while a box was dragged`);
      (await arrowProblems(w.page, story, false)).forEach((p) => say(`${where}, after the drop: ${p}`));
      const opened = await reader();
      if (opened !== null) { say(`${where}: the page of ${opened} opened at the end of the drag`); await closePage(); }
    };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const original = (await pieces()).gateway!;
      await dragGateway("at the zoom the story opens with", { x: -70, y: 40 });

      // a plain click still opens a page, after a drag too
      const catalog = middle(await storyBox(w.page, "catalog"));
      await w.page.mouse.click(catalog.x, catalog.y);
      await until("the page of catalog opens", async () => (await reader()) === "catalog", 3000).catch(() => say("after a drag, a click on catalog did not open its page"));
      if ((await reader()) !== null) await closePage();
      // a press that moves 3 px is a click: the page opens and the box stays
      const still = await storyBox(w.page, "gateway");
      await dragFrom(w.page, middle(still), { x: 3, y: 0 });
      await until("the page of gateway opens", async () => (await reader()) === "gateway", 3000).catch(() => say("a press on gateway that moved 3 px did not open its page"));
      if (!movedBy(still, await storyBox(w.page, "gateway"), { x: 0, y: 0 })) say("a press on gateway that moved 3 px moved the box");
      if ((await reader()) !== null) await closePage();

      await zoomInByHand(w.page);
      await panTo(w.page, "gateway");
      await dragGateway("at 200%", { x: -70, y: 40 });

      // the replay keeps working on the moved box: the current arrow of a step that touches it and its mark are on it
      await w.page.locator("#story ol[data-steps] > li:nth-child(2) b").first().click();
      await canvasAtRest(w.page);
      await settled(w.page);
      const gateway = await storyBox(w.page, "gateway"), arrow = (await arrowEnds(w.page)).find((e) => e.n === 2);
      if (!arrow?.current) say("at step 2 the arrow of the step is not marked as current");
      else if (!faceAt(arrow.start, gateway)) say("at step 2 the current arrow does not start on an edge of gateway, which was moved");
      const marks = await w.page.evaluate(() => ({
        box: document.querySelector('#storyDrawing .sbox[data-piece="gateway"]')?.getAttribute("aria-current") ?? null,
        halos: Array.from(document.querySelectorAll("#storyDrawing .halo")).map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }),
      }));
      if (marks.box !== "step") say("at step 2 the box of gateway is not marked as current");
      if (!marks.halos.some((h) => movedBy(gateway, h, { x: 0, y: 0 }))) say(`at step 2 no halo is on the moved gateway (halos at ${JSON.stringify(marks.halos.map(shown))}, gateway at ${shown(gateway)})`);

      // the place stays while the map is open
      const dragged = await pieces();
      if (!(dragged.gateway![0] < original[0] && dragged.gateway![1] > original[1])) say(`gateway is at ${JSON.stringify(dragged.gateway)} in the drawing, it started at ${JSON.stringify(original)} and was dragged left and down`);
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      await pressButton(w.page, "Story");
      await until("the story is back", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      if (JSON.stringify(await pieces()) !== JSON.stringify(dragged)) say("back in the story, the boxes are not where they were left");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The top strip of the square of a part (`.lane .lane-grip`, where its name is) is the handle of the whole part: dragging it moves every piece of the part together and the square follows;
  // the rest of the square still pans the canvas.
  async storyLaneIsDraggedByItsTopStrip() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await evalsInThreeParts()));
    const everyBox = async () => Object.fromEntries(await Promise.all(Object.keys(EXAMPLE_STORIES[0]!.pieces).map(async (id) => [id, await storyBox(w.page, id)] as const)));
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const lanes = await w.page.evaluate(() => {
        const box = (e: Element | null) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
        return Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .lane[data-part]")).map((l) => {
          const grip = l.querySelector(".lane-grip"), c = grip?.getBoundingClientRect(), hit = c ? document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2) : null;
          return [l.dataset.part!, { lane: box(l)!, grip: box(grip), name: box(l.querySelector(".lane-name")), reached: !!hit?.closest(".lane-grip") }] as const;
        }));
      });
      const before = await everyBox(), runner = lanes.runner;
      if (!runner) throw new Error(`the story has the lanes ${JSON.stringify(Object.keys(lanes))}, expected the lane runner`);
      for (const [part, l] of Object.entries(lanes)) {
        if (!l.grip) { say(`the lane ${part} has no strip to drag it by (.lane-grip)`); continue; }
        if (!holds(l.lane, l.grip)) say(`the strip of the lane ${part} is not inside the lane`);
        if (Math.abs(l.grip.y - l.lane.y) > 1) say(`the strip of the lane ${part} is not at the top of the lane`);
        if (l.name && !(l.grip.y <= l.name.y + 0.5 && l.name.y + l.name.h <= l.grip.y + l.grip.h + 0.5)) say(`the name of the lane ${part} is not inside its strip`);
        if (!l.reached) say(`the pointer does not reach the strip of the lane ${part}: something else is on top of it, or it takes no pointer events`);
        for (const [id, box] of Object.entries(before)) if (overlaps(l.grip, box)) say(`the strip of the lane ${part} is over the piece ${id}`);
      }
      if (!runner.grip) throw new Error(problems.join(" | "));

      // the strip moves the whole part: the pieces of the lane, the lane, nothing else, and the canvas does not pan
      const own = Object.keys(before).filter((id) => PART_OF(id) === "Runner"), by = { x: 30, y: 70 }, still = await transformOf(w.page);
      await dragFrom(w.page, middle(runner.grip), by);
      const after = await everyBox(), lane = await rectOf(w.page, '#storyDrawing .lane[data-part="runner"]'), moved = (id: string) => from(after[id]!, after.console!), was = (id: string) => from(before[id]!, before.console!);
      for (const id of Object.keys(before)) {
        const expected = own.includes(id) ? by : { x: 0, y: 0 };
        if (!movedBy(was(id), moved(id), expected)) say(`after dragging the strip of runner, ${id} is at ${shown(moved(id))} from console, expected ${shown({ ...was(id), x: was(id).x + expected.x, y: was(id).y + expected.y })}`);
      }
      if (!movedBy(from(runner.lane, before.console!), from(lane, after.console!), by)) say(`after dragging the strip the lane is at ${shown(from(lane, after.console!))} from console, expected the pieces of the part and the square to move together by ${shown({ ...by, w: 0, h: 0 })}: the square does not follow its pieces`);
      if ((await transformOf(w.page)) !== still) say("dragging the strip panned the canvas");

      // the rest of the square pans the canvas: an empty spot of the lane, under the pieces, moves everything on the screen and nothing in the drawing
      const drawn = await drawingGeometry(w.page), pan = { x: -40, y: 25 }, spot = { x: lane.x + lane.w / 2, y: lane.y + lane.h - 12 };
      await dragFrom(w.page, spot, pan);
      const panned = await everyBox();
      if (!Object.keys(before).every((id) => movedBy(after[id]!, panned[id]!, pan))) say("dragging an empty spot of the square did not pan the canvas by the distance of the pointer");
      if ((await drawingGeometry(w.page)) !== drawn) say("dragging an empty spot of the square moved something in the drawing");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Whatever side of the box it is linked to a box is dropped on (above, below, left, right, level, overlapping, near or far), every arrow of the story leaves and arrives on the faces that look
  // at the other box: an arrow that goes up arrives at the bottom of its target, never at the top by looping over it. The cases are a table; each one starts from a page where nothing was moved.
  async storyArrowsFaceTheBoxTheyLinkTo() {
    const problems: string[] = [], story = EXAMPLE_STORIES[0]!;
    const cases: { what: string; piece: string; around: string; at: (a: Box, me: Box) => Point; exactly?: { step: number; leaves: Face; arrives: Face } }[] = [
      { what: "catalog straight above gateway", piece: "catalog", around: "gateway", at: (a, me) => ({ x: a.x, y: a.y - 2.2 * me.h }), exactly: { step: 2, leaves: "top", arrives: "bottom" } },
      { what: "catalog left of worker and a little lower", piece: "catalog", around: "worker", at: (a, me) => ({ x: a.x - 1.6 * me.w, y: a.y + 0.4 * me.h }) },
      { what: "catalog level with gateway, on its right", piece: "catalog", around: "gateway", at: (a, me) => ({ x: a.x + 1.6 * me.w, y: a.y }) },
      { what: "catalog slightly above gateway, overlapping it", piece: "catalog", around: "gateway", at: (a, me) => ({ x: a.x + 0.2 * me.w, y: a.y - 0.7 * me.h }) },
      { what: "catalog far up and to the right of gateway", piece: "catalog", around: "gateway", at: (a, me) => ({ x: a.x + 3 * me.w, y: a.y - 2.5 * me.h }) },
      { what: "catalog far below gateway", piece: "catalog", around: "gateway", at: (a, me) => ({ x: a.x + 0.3 * me.w, y: a.y + 5 * me.h }) },
      { what: "runner above worker, the piece it comes from", piece: "runner", around: "worker", at: (a, me) => ({ x: a.x, y: a.y - 2.2 * me.h }), exactly: { step: 4, leaves: "top", arrives: "bottom" } },
    ];
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, await evalsInThreeParts()));
    try {
      for (const [i, c] of cases.entries()) {
        if (i) await w.page.reload();
        await until("the story is drawn", () => storyIsShown(w.page));
        await canvasAtRest(w.page);
        const say = (problem: string) => problems.push(`${c.what}: ${problem}`);
        const me = await storyBox(w.page, c.piece), aroundBefore = await storyBox(w.page, c.around), target = c.at(aroundBefore, me), by = { x: target.x - me.x, y: target.y - me.y };
        if (!holds(await storyRoom(w.page), { ...me, ...target })) throw new Error(`${c.what}: the place to drop it, ${shown({ ...me, ...target })}, is outside the canvas`);
        await dragFrom(w.page, middle(me), by);
        const now = await storyBox(w.page, c.piece), around = await storyBox(w.page, c.around), wasAround = from(me, aroundBefore), nowAround = from(now, around);
        if (!movedBy(wasAround, nowAround, by)) { say(`${c.piece} is at ${shown(nowAround)} from ${c.around} after the drop, expected ${shown({ ...wasAround, x: wasAround.x + by.x, y: wasAround.y + by.y })}`); continue; }
        (await arrowProblems(w.page, story, true)).forEach(say);
        if (c.exactly) {
          const arrow = (await arrowEnds(w.page)).find((e) => e.n === c.exactly!.step), step = story.steps[c.exactly.step - 1]!;
          const leaves = arrow && faceAt(arrow.start, await storyBox(w.page, step.from!)), arrives = arrow && faceAt(arrow.end, await storyBox(w.page, step.piece));
          if (leaves !== c.exactly.leaves || arrives !== c.exactly.arrives) say(`the arrow of step ${c.exactly.step} leaves by the ${leaves} face and arrives at the ${arrives} face, expected ${c.exactly.leaves} and ${c.exactly.arrives}`);
        }
      }
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The button "Reset layout" is on the canvas in the story and in the atlas (`#resetLayout`): dimmed and inert while nothing moved in the view, active once something did; one click puts every piece
  // of that view back in the place of the automatic layout and fits the whole view; the state belongs to the view; and in the atlas the saved layout goes with it.
  async resetLayoutPutsTheViewBack() {
    const problems: string[] = [], say = (problem: string) => problems.push(problem);
    const root = await storyRoot(), source = await evalsInThreeParts(), folder = await buildPiecesMap(root, source);
    const w = await openedMap(root, folder);
    const layoutFile = join(folder, "layout.json"), saved = async () => (await readFile(layoutFile, "utf8").catch(() => "")).includes("judge");
    const look = async (where: string) => { const l = await resetLook(w.page); if (!l) throw new Error(`${where}: there is no button #resetLayout on the canvas`); return l; };
    const expectDimmed = async (where: string) => {
      const l = await look(where);
      if (!l.shown || !l.text.includes("Reset layout")) say(`${where}: the button is ${l.shown ? "" : "not seen, "}and reads ${JSON.stringify(l.text)}, expected the text "Reset layout" on a visible button`);
      if (!l.inert || l.opacity >= 0.9) say(`${where}: nothing moved but the button is ${l.inert ? "inert" : "active"} with opacity ${l.opacity}, expected dimmed and inert`);
      return l;
    };
    const expectActive = async (where: string) => { const l = await look(where); if (l.inert || l.opacity < 0.95) say(`${where}: something moved but the button is ${l.inert ? "inert" : "active"} with opacity ${l.opacity}, expected active at full strength`); return l; };
    try {
      await until("the story is drawn", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const opening = await transformOf(w.page), drawn = await drawingGeometry(w.page);

      // the story: dimmed and inert, then a box is dragged (zoomed in, so the fit has something to undo), then one click puts everything back
      const inert = await expectDimmed("in the story with nothing moved");
      await w.page.mouse.click(inert.at.x, inert.at.y);
      if ((await drawingGeometry(w.page)) !== drawn || (await transformOf(w.page)) !== opening) say("a click on the dimmed button changed the story");
      await zoomInByHand(w.page);
      await panTo(w.page, "gateway");
      await dragFrom(w.page, middle(await storyBox(w.page, "gateway")), { x: -70, y: 40 });
      if ((await drawingGeometry(w.page)) === drawn) say("the drag did not move anything in the story: the test cannot see the reset");
      const active = await expectActive("in the story after a drag");
      await w.page.mouse.click(active.at.x, active.at.y);
      await canvasAtRest(w.page);
      if (!/^\W*Reset layout$/.test((await look("in the story after the click")).text)) say("the button asks something else after the click (it must reset at once)");
      if ((await drawingGeometry(w.page)) !== drawn) say("one click on the button did not put every piece of the story back where the automatic layout has it");
      if ((await transformOf(w.page)) !== opening) say(`after the reset the canvas is at ${await transformOf(w.page)}, expected the fit of the whole story it opened with: ${opening}`);
      await expectDimmed("in the story after the reset");

      // the atlas: its own state; a card is dragged and the layout is saved
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown", async () => !(await storyIsShown(w.page)));
      await canvasAtRest(w.page);
      const atlasOpening = await transformOf(w.page), cards = await atlasPieces(w.page);
      await expectDimmed("in the atlas with nothing moved");
      const judge = await rectOf(w.page, "#node-judge");
      await dragFrom(w.page, { x: judge.x + judge.w / 2, y: judge.y + 10 }, { x: 90, y: 40 });
      if (JSON.stringify(await atlasPieces(w.page)) === JSON.stringify(cards)) say("the drag did not move a card of the atlas: the test cannot see the reset");
      await expectActive("in the atlas after a drag");
      await until("the position of the card is saved with the layout", saved, 5000).catch(() => say("dragging a card of the atlas did not save its position in layout.json"));

      // the state belongs to the view: the story was reset, so its button is dimmed while the atlas has a card moved
      await pressButton(w.page, "Story");
      await until("the story is back", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      await expectDimmed("back in the story, whose pieces are in place and the atlas has a card moved");
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown again", async () => !(await storyIsShown(w.page)));
      await canvasAtRest(w.page);
      const again = await expectActive("back in the atlas");
      await w.page.mouse.click(again.at.x, again.at.y);
      await canvasAtRest(w.page);
      if (!/^\W*Reset layout$/.test((await look("in the atlas after the click")).text)) say("the button of the atlas asks something else after the click (it must reset at once)");
      if (JSON.stringify(await atlasPieces(w.page)) !== JSON.stringify(cards)) say("one click on the button did not put every card of the atlas back where the automatic layout has it");
      if ((await transformOf(w.page)) !== atlasOpening) say(`after the reset the canvas is at ${await transformOf(w.page)}, expected the fit of the whole atlas: ${atlasOpening}`);
      await expectDimmed("in the atlas after the reset");

      // the reset takes the saved layout with it: after a reload the card is still in place
      await pause(800);
      if (await saved()) say("after the reset layout.json still holds the position of the card");
      await w.page.reload();
      await until("the story is drawn after the reload", () => storyIsShown(w.page));
      await pressButton(w.page, "Atlas");
      await until("the atlas is shown after the reload", async () => !(await storyIsShown(w.page)));
      await canvasAtRest(w.page);
      if (JSON.stringify(await atlasPieces(w.page)) !== JSON.stringify(cards)) say("after a reload the atlas has a card in the place it was dragged to, the reset did not clear what was saved");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Each card of the atlas carries, in its tag, a small icon of the type of its piece: a different one for each of the six types, hidden from a screen reader, with the text of the tag as it was
  // and the icon not covering the tag or the name. What the icon looks like is not judged; its type is `data-icon`. (A type the skill does not know cannot be built into a map, so the icon
  // a card falls back to is not tried here.)
  async atlasCardsCarryAnIconOfTheirType() {
    const problems: string[] = [];
    const TYPES = { svc: ["service", "Service"], db: ["database", "Data store"], ext: ["external", "External"], who: ["actor", "Client"], memo: ["note", "Note"], law: ["rule", "Rule"] } as Record<string, [string, string]>;
    const source = {
      nodes: Object.entries(TYPES).map(([id, [type]]) => piece(id, "Main", type === "rule" ? { type, table: { question: "Is it free?", cases: [{ when: "the order has no items", result: "free" }] } }
        : type === "database" ? { type, entities: [{ name: "orders", fields: ["id · uuid"] }] } : { type })),
      edges: [{ from: "who", to: "svc", label: "x", kind: "call" }, { from: "svc", to: "db", label: "x", kind: "write" }, { from: "svc", to: "ext", label: "x", kind: "call" }, { from: "svc", to: "law", label: "x", kind: "call" }],
    };
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("the atlas is drawn", async () => (await w.page.locator(".node").count()) === 6);
      await canvasAtRest(w.page);
      const looks = await iconLooks(w.page, { boxes: "#canvas .node", holder: ".tag.kind", texts: [".tag.kind span", ".name"] });
      for (const look of looks) {
        const [type, label] = TYPES[look.id]!;
        problems.push(...iconProblems(look, type, [0.4, 1.01], false));
        if (look.text !== label) problems.push(`${look.id}: the tag says "${look.text}", expected "${label}"`);
      }
      if (new Set(looks.map((look) => look.markup)).size !== 6 || looks.some((look) => !look.markup)) problems.push("the six icons are not six different drawings");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Each piece of the story is the icon of its type (the same icons as the atlas), hidden from a screen reader, with its name under it and nothing else (its line is the tooltip); the box keeps its
  // 150 x 100 proportion, and the icon does not cover the name or push it out of the box.
  async storyBoxesCarryTheIconOfTheirPiece() {
    const problems: string[] = [];
    const evals = await readExample("evals-story");
    const TYPES: Record<string, string> = { console: "actor", gateway: "service", catalog: "note", worker: "service", runner: "service", replay: "external", scorers: "rule", judge: "external", store: "database" };
    const bare = (n: { id: string; view: string; title: string; lines: string[] }, extra: object) => piece(n.id, n.view, { title: n.title, lines: n.lines, ...extra });  // a note and a rule need only the parts of their own type
    const nodes = (evals.nodes as { id: string; view: string; title: string; lines: string[] }[]).map((n) => n.id === "catalog" ? bare(n, { type: "note" }) : n.id === "scorers"
      ? bare(n, { type: "rule", table: { question: "Is it counted?", cases: [{ when: "the metric is declared", result: "counted" }] } }) : n);
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, { ...evals, nodes }));
    try {
      await until("it opens on its story", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const looks = await iconLooks(w.page, { boxes: "#storyDrawing .sbox[data-piece]", holder: null, texts: ["b"] });
      if (looks.length !== Object.keys(TYPES).length) problems.push(`the story draws ${looks.length} boxes, expected ${Object.keys(TYPES).length}`);
      const shape = await w.page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .sbox[data-piece]")).map((e) => {
        const r = e.getBoundingClientRect(), name = e.querySelector("b")!;
        return [e.dataset.piece!, { ratio: r.width / r.height, button: e.getAttribute("role") === "button" && !e.hasAttribute("aria-label"), clipped: name.scrollHeight > name.clientHeight + 1 }];
      })));
      for (const look of looks) {
        const node = (nodes as { id: string; title: string; lines: string[] }[]).find((n) => n.id === look.id)!;
        problems.push(...iconProblems(look, TYPES[look.id]!, [0.3, 0.6], false));
        if (look.text.replace(/\s+/g, "") !== node.title.replace(/\s+/g, "")) problems.push(`${look.id}: the box says "${look.text}", expected the name only`);
        if (look.icon && look.texts[0] && look.icon.y + look.icon.h > look.texts[0].y + 1) problems.push(`${look.id}: the icon is not above the name`);
        const s = shape[look.id]!;
        if (Math.abs(s.ratio - 150 / 100) > 0.02) problems.push(`${look.id}: the box is ${s.ratio.toFixed(2)} wide for each unit high, expected ${(150 / 100).toFixed(2)}`);
        if (!s.button) problems.push(`${look.id}: the box is not a button with its own text as its name`);
        if (s.clipped) problems.push(`${look.id}: its name is cut off`);
        look.texts.forEach((t, i) => { if (t && (t.x < look.holder.x - 1 || t.x + t.w > look.holder.x + look.holder.w + 1)) problems.push(`${look.id}: text ${i} is out of the box`); });
      }
      if (new Set(looks.map((look) => look.markup)).size !== 6 || looks.some((look) => !look.markup)) problems.push("the six types of the story are not six different drawings");
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Story 30: a story whose pieces are all in one part and that has more layers than fit in the height of the canvas is split into columns that follow one another from left to right, each read top to
  // bottom (the flow goes on at the top of the next column), so that fitted at 1440 x 900 with the panel open it is read at 60% or more (the nine layers in one column came out at 46%).
  async storyOfOnePartWithManyLayersFillsTheCanvasInColumns() {
    const problems: string[] = [], { source } = tallStory();
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("it opens on its story", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const look = await storyRects(w.page), chain = TALL_CHAIN.map((id) => ({ id, box: look.boxes[id]! }));
      if (look.zoom < 60) problems.push(`the story is fitted at ${look.zoom}%, expected 60% or more`);
      if (chain.some((c) => !c.box)) throw new Error(`the drawing has the boxes ${JSON.stringify(Object.keys(look.boxes))}, expected the nine stages`);
      if (new Set(chain.map((c) => Math.round(c.box.x))).size < 2) problems.push("the nine layers are drawn in one column");
      // read in the order of the flow: down a column, then at the top of the next column, to the right of the one before (a column is wider than a box)
      chain.slice(1).forEach((c, i) => {
        const before = chain[i]!.box, dx = c.box.x - before.x, sameColumn = Math.abs(dx) <= 1.5;
        if (sameColumn && !(c.box.y > before.y)) problems.push(`${c.id} is not below ${chain[i]!.id} in its column`);
        if (!sameColumn && !(dx > before.w && c.box.y < before.y)) problems.push(`${c.id} does not go on at the top of the next column to the right of ${chain[i]!.id}: it is ${shown(from(c.box, before))} from it`);
      });
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // In the columns of story 30 no two boxes overlap, no tag covers a box and every arrow still leaves and arrives on the faces that look at the other box; a story that fits in one column (the evals
  // story, six layers, 70% in one column) is drawn as before, in one column. A story with lanes is drawn as before: storyIsLaidOutInLanesByPart.
  async storyInColumnsKeepsBoxesTagsAndArrowsClean() {
    const problems: string[] = [], evals = EXAMPLE_STORIES[0]!, tall = tallStory();
    const evalsRows: Record<string, number> = { console: 0, gateway: 1, catalog: 2, worker: 2, runner: 3, replay: 4, scorers: 4, store: 4, judge: 5 };
    const cases = [
      { what: "the story of nine layers in columns", source: tall.source, story: tall.story, columns: true },
      { what: "the evals story in one part, six layers", source: await readExample("evals-story"), story: evals, columns: false },
    ];
    for (const c of cases) {
      const root = await storyRoot();
      const w = await openedMap(root, await buildPiecesMap(root, c.source));
      const say = (problem: string) => problems.push(`${c.what}: ${problem}`);
      try {
        await until("it opens on its story", () => storyIsShown(w.page));
        await canvasAtRest(w.page);
        const look = await storyRects(w.page);
        // without this the clean look of a column would prove nothing: the chain of stages must be in two columns or more (a side piece sits beside its stage, so the chain is what is counted)
        if (c.columns && new Set(TALL_CHAIN.map((id) => Math.round(look.boxes[id]?.x ?? NaN))).size < 2) say("the nine layers are drawn in one column");
        crowdingProblems(look).forEach(say);
        (await tagsAwayFromTheirArrows(w.page, 4)).forEach(say);
        (await arrowProblems(w.page, c.story, true)).forEach(say);
        if (!c.columns) {  // one column: each row of the layers is on one line and below the one before
          const tops = (row: number) => Object.keys(evalsRows).filter((id) => evalsRows[id] === row).map((id) => look.boxes[id]?.y ?? NaN);
          for (let row = 1; row <= 5; row++) if (!(Math.min(...tops(row)) > Math.max(...tops(row - 1)))) say(`row ${row} is not below row ${row - 1}`);
        }
      } finally { await w.close(); }
    }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // The Sessions menu says why the updates wait (the machine is busy), how many maps wait, and lists the parts of a conversation that were given up, each with a button that puts it back
  // (the skill is asked with --retry-dead). The text of the conversation is not in the page.
  async sessionsMenuShowsABusyMachineAndPutsAGivenUpPartBack() {
    const problems: string[] = [], root = await storyRoot(), dataDir = join(root, "data");
    const folder = await buildPiecesMap(root, { nodes: [piece("a", "Main")], edges: [] });
    await mkdir(join(dataDir, "live", "dead"), { recursive: true });
    await mkdir(join(dataDir, "live", "queue"), { recursive: true });
    await writeFile(join(dataDir, "live", "index.json"), JSON.stringify({ s1: { folder, title: "Cerebro evals", created: 1, last_seen: 5, spent: 1, runs: 2, done_seq: 0 } }));
    await writeFile(join(dataDir, "live", "queue", "s1.json"), JSON.stringify({ seq: 3 }));
    await writeFile(join(dataDir, "live", "status.json"), JSON.stringify({ busy: "load 40 on 10 cores", since: "2026-12-07T10:00:00" }));
    await writeFile(join(dataDir, "live", "dead", "s1aaaaaa-3.json"), JSON.stringify({ session: "s1", folder, seq: 3, at: "2026-12-07T09:30:00", why: "claude was refused: Bash", attempts: 1, delta: "PERSON: top secret words" }));
    const asked = join(root, "asked.txt"), skillScript = join(root, "fake-flowmap.py");
    await writeFile(skillScript, `import sys\nopen(${JSON.stringify(asked)}, "a").write(" ".join(sys.argv[1:]) + "\\n")\n`);
    const server = await createServer({ port: 0, dataDir, skillScript });
    const base = `http://127.0.0.1:${server.port}`;
    await fetch(base + "/__flowmap-app/open", { method: "POST", headers: { "X-Flowmap": "1", "Content-Type": "application/json" }, body: JSON.stringify({ path: folder }) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(base + "/");
      const there = (selector: string) => page.evaluate((x) => !!document.querySelector(x), selector);
      await until("the Sessions button shows", () => there("#live:not([hidden]) summary"));
      await page.click("#live summary");
      await until("the menu lists the given up parts", () => there("#live .menu .heading"));
      const menu = (await page.textContent("#live .menu")) ?? "";
      if (!/waiting for the machine/.test((await page.textContent("#live summary")) ?? "")) problems.push("the Sessions button does not say that the updates wait for the machine");
      if (!/machine is busy \(load 40 on 10 cores\)/.test(menu)) problems.push(`the menu does not say why the updates wait: ${menu.slice(0, 200)}`);
      if (!/1 map is waiting/.test(menu)) problems.push("the menu does not say that one map waits");
      if (!/Parts given up/.test(menu) || !/claude was refused: Bash/.test(menu) || !/Cerebro evals/.test(menu)) problems.push("the given up part is not listed with its title and why");
      if (/top secret/.test(await page.evaluate(() => document.documentElement.outerHTML))) problems.push("the text of the conversation reached the page");
      await page.click("#live .dead button");
      await until("the skill is asked to put the part back", async () => (await readFile(asked, "utf8").catch(() => "")).includes("--retry-dead"), 3000);
      const said = await readFile(asked, "utf8").catch(() => "");
      if (!said.includes("--retry-dead s1aaaaaa-3.json")) problems.push(`the skill was not asked to put the part back: ${JSON.stringify(said)}`);
    } finally { await browser.close(); await server.close(); await rm(root, { recursive: true, force: true }); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
  // Three parts side by side, as the EMR story: an arrow that goes from the first part to the third along a row where the second part has a box, and a wide tag between two boxes that stand
  // next to each other in a row. The arrow goes round the box in the middle, no tag covers a box or the strip of a part (the handle that drags it), the tags are still on their arrows, and Fit keeps
  // the drawing above the button that resets the layout, which sits over the bottom left corner of the canvas.
  async storyAcrossPartsGoesRoundTheBoxesBetweenAndKeepsTagsOffTheStrips() {
    const problems: string[] = [], long = "Hands the finished record over to the other part so that it is kept there", tail = ["deep1", "deep2", "deep3", "deep4"];  // the first part goes on down, so the drawing is taller than the canvas
    const source = {
      nodes: [piece("user", "Left"), piece("left", "Left"), piece("left2", "Left"), piece("mid", "Mid"), piece("right", "Right"), ...tail.map((id) => piece(id, "Left"))],
      edges: [{ from: "user", to: "left", label: "o", kind: "call" }, { from: "left", to: "left2", label: "a", kind: "call" }, { from: "left", to: "mid", label: "b", kind: "call" }, { from: "left", to: "right", label: "c", kind: "call" },
        { from: "left2", to: "right", label: "d", kind: "call" }, { from: "left2", to: "mid", label: "e", kind: "call" }, ...tail.map((id, i) => ({ from: i ? tail[i - 1]! : "left2", to: id, label: "f", kind: "call" }))],
      walkthroughs: [{ id: "flow", title: "Flow", steps: [{ piece: "left", from: "user", title: "The work starts", note: "It begins.", no_code: "A step of the test." }, { piece: "left2", from: "left", title: long, note: "n", no_code: "x" },
        { piece: "mid", from: "left", title: long, note: "n", no_code: "x" }, { piece: "right", from: "left", title: long, note: "n", no_code: "x" }, { piece: "right", from: "left2", title: long, note: "n", no_code: "x" },
        { piece: "mid", from: "left2", title: long, note: "n", no_code: "x" },
        ...tail.map((id, i) => ({ piece: id, from: i ? tail[i - 1]! : "left2", title: "Goes on", note: "n", no_code: "x" }))] }],
      story: { flow: "flow", claim: "The work crosses three parts" },
    };
    const root = await storyRoot();
    const w = await openedMap(root, await buildPiecesMap(root, source));
    try {
      await until("it opens on its story", () => storyIsShown(w.page));
      await canvasAtRest(w.page);
      const look = await storyRects(w.page);
      crowdingProblems(look).forEach((p) => problems.push(p));
      const found = await w.page.evaluate(() => {
        const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
        const boxes = Array.from(document.querySelectorAll("#storyDrawing .sbox")).map((e) => ({ id: e.getAttribute("data-piece")!, r: rect(e) }));
        const grips = Array.from(document.querySelectorAll("#storyDrawing .lane-grip")).map((e) => ({ part: (e.parentNode as HTMLElement).dataset.part!, r: rect(e) }));
        const out: string[] = [], reset = rect(document.getElementById("resetLayout")!);
        boxes.forEach((c) => { if (c.r.y + c.r.h > reset.y) out.push(`the piece ${c.id} reaches the height of the button to reset the layout, which sits over the corner of the canvas`); });
        Array.from(document.querySelectorAll<HTMLElement>("#storyDrawing .stag[data-step]")).forEach((t) => grips.forEach((g) => {
          const a = rect(t);
          if (a.x < g.r.x + g.r.w && g.r.x < a.x + a.w && a.y < g.r.y + g.r.h && g.r.y < a.y + a.h) out.push(`the tag of step ${t.dataset.step} covers the strip of the part ${g.part}`);
        }));
        Array.from(document.querySelectorAll<SVGPathElement>("#storyDrawing path[data-arrow]")).forEach((path) => {
          const m = path.getScreenCTM()!, length = path.getTotalLength();
          for (let k = 6; k <= 94; k += 2) {
            const q = path.getPointAtLength((length * k) / 100), x = q.x * m.a + q.y * m.c + m.e, y = q.x * m.b + q.y * m.d + m.f;
            const hit = boxes.find((c) => x > c.r.x + 3 && x < c.r.x + c.r.w - 3 && y > c.r.y + 3 && y < c.r.y + c.r.h - 3);
            if (hit) { out.push(`the arrow of step ${path.getAttribute("data-arrow")} goes through the piece ${hit.id}`); break; }
          }
        });
        return out;
      });
      found.forEach((p) => problems.push(p));
      (await tagsAwayFromTheirArrows(w.page, 4)).forEach((p) => problems.push(p));
    } finally { await w.close(); }
    if (problems.length) throw new Error(problems.join(" | "));
    return "ok";
  },
};

const wanted = process.argv.slice(2);
let failed = 0;
for (const [name, run] of Object.entries(scenarios)) {
  if (wanted.length && !wanted.includes(name)) continue;
  try { console.log("PASS", name, await run()); } catch (e) { failed++; console.log("FAIL", name, (e as Error).message); }
}
process.exit(failed ? 1 : 0);
