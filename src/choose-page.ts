import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SearchHit } from "./catalog.ts";
import type { Recent } from "./recents.ts";

const PLACEHOLDER = "<!--__FLOWMAP_MAPS__-->";
const NOTICE_PLACEHOLDER = "<!--__FLOWMAP_NOTICE__-->";
const CHOOSER_PATH = join(import.meta.dirname, "choose-folder.html");

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const KIND_LABELS: Record<SearchHit["kind"], string> = { session: "Session", pieces: "Pieces", screens: "Screens" };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character]!);
}

function renderCard({ path, title }: Recent, label: string, extra = ""): string {
  return (
    `<button type="button" class="recent" data-path="${escapeHtml(path)}">` +
    `<em>${escapeHtml(label)}</em><strong>${escapeHtml(title)}</strong><span>${escapeHtml(path)}</span>${extra}</button>`
  );
}

function renderRow(hit: SearchHit): string {
  const match = hit.snippet ? `<small class="match"><b>${escapeHtml(hit.field ?? "")}</b> ${escapeHtml(hit.snippet)}</small>` : "";
  const remove = `<button type="button" class="delete" data-delete="${escapeHtml(hit.path)}" data-kind="${hit.kind}" aria-label="Delete the map ${escapeHtml(hit.title)}" title="Move this map to the trash">Delete</button>`;
  return `<li>${renderCard(hit, KIND_LABELS[hit.kind], match)}${remove}</li>`;
}

/** The working map card, when there is one, and the list of every map. The page script redraws the list as the person types. */
function renderMaps(maps: SearchHit[], workingMap: Recent | null): string {
  const working = workingMap ? `<ul id="working"><li>${renderCard(workingMap, "Working map")}</li></ul>` : "";
  const rows = maps.length ? maps.map(renderRow).join("") : '<li class="empty">No maps yet.</li>';
  return `${working}<ul id="maps">${rows}</ul>`;
}

/**
 * The start page: a search box, the working map (the scratch map, when it exists) and the list of every map, newest first,
 * and, when given, a one-line notice above them.
 */
export async function buildChoosePage(maps: SearchHit[], notice = "", workingMap: Recent | null = null): Promise<string> {
  const page = await readFile(CHOOSER_PATH, "utf8");
  return page.replace(PLACEHOLDER, () => renderMaps(maps, workingMap)).replace(NOTICE_PLACEHOLDER, () => escapeHtml(notice));
}
