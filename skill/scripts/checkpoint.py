"""Checkpoints of a map of pieces: what is weak in `pieces.json`, found by code and not by a model.

Every function is pure: it reads a source (the parsed `pieces.json`), never a file, and takes `today` as an argument. The live updater
tells the headless run which items to look at again; `flowmap.py pieces <folder> --lint` tells a person.
"""
import collections, datetime, re

STALE_DAYS = 30  # an active item confirmed longer ago than this is stale
HUB_MIN_EDGES = 5
HUB_SHARE = 0.8  # one node on this share of the edges (and at least HUB_MIN_EDGES edges) makes the map a hub-and-spoke
NOT_ORPHAN = ("session", "resumen")  # the root of a session map and its summary hold the map together without an edge
REVIEW_MAX = 5
LISTS = ("nodes", "decisions", "risks")


def _items(source, kind):
    return [x for x in source.get(kind, []) if isinstance(x, dict) and "id" in x]


def _day(value):
    """The date of a `confirmed` value, or None when it is missing or not a YYYY-MM-DD date."""
    if not (isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)): return None
    try: return datetime.date.fromisoformat(value)
    except ValueError: return None


def _active(item): return item.get("status", "active") == "active"


def _title(item):
    """The title without case, punctuation and extra spaces: two items with the same one say the same thing."""
    return " ".join(re.sub(r"[^\w\s]", "", str(item.get("title", "")).lower()).split())


def _finding(kind, list_name, item, why):
    return {"id": f"{kind}:{list_name}:{item}", "kind": kind, "list": list_name, "item": item, "why": why}


def findings(source, today):
    """What is weak in the map: stale, undated, duplicate and orphan items, and a hub. A healthy map gives []."""
    found = []
    for kind in LISTS:
        for item in _items(source, kind):
            day = _day(item.get("confirmed"))
            if day is None: found.append(_finding("undated", kind, item["id"], "it has no valid confirmed date"))
            elif _active(item) and (today - day).days > STALE_DAYS:
                found.append(_finding("stale", kind, item["id"], f"confirmed {day.isoformat()}, {(today - day).days} days ago"))
    for kind in LISTS:
        seen = set()
        for item in (x for x in _items(source, kind) if _active(x)):
            title = _title(item)
            if title in seen: found.append(_finding("duplicate", kind, item["id"], "another item of this list has the same title"))
            seen.add(title)
    edges = [e for e in source.get("edges", []) if isinstance(e, dict)]
    joined = {end for e in edges for end in (e.get("from"), e.get("to"))}
    for node in _items(source, "nodes"):
        if node["id"] not in joined and node["id"] not in NOT_ORPHAN and node.get("type") != "note":
            found.append(_finding("orphan", "nodes", node["id"], "no edge joins it to the map"))
    touching = collections.Counter(end for e in edges for end in {e.get("from"), e.get("to")})
    if len(edges) >= HUB_MIN_EDGES and touching:
        node, count = touching.most_common(1)[0]
        if count >= HUB_SHARE * len(edges): found.append(_finding("hub", "nodes", node, f"it is on {count} of the {len(edges)} edges"))
    return found


def line(finding):
    """One short line for a finding, the same for a person and for the run."""
    return f"{finding['kind']} {finding['list']}/{finding['item']}: {finding['why']}"


def review_set(source, before, today):
    """Up to REVIEW_MAX items to look at again after an update, as (list, id): the nodes joined by an edge to a node that is new or changed
    compared with `before`, and the decisions and risks that name one. Not the new nodes themselves. The oldest `confirmed` first;
    no date counts as the oldest. `today` is part of the signature of every checkpoint function; this one has no use for it yet."""
    content = lambda x: {k: v for k, v in x.items() if k != "confirmed"}
    old = {n["id"]: content(n) for n in _items(before, "nodes")}
    new = {n["id"] for n in _items(source, "nodes") if n["id"] not in old}
    changed = new | {n["id"] for n in _items(source, "nodes") if n["id"] in old and content(n) != old[n["id"]]}
    near = {end for e in source.get("edges", []) if isinstance(e, dict) for a, end in ((e.get("from"), e.get("to")), (e.get("to"), e.get("from"))) if a in changed}
    known = {n["id"]: n for n in _items(source, "nodes")}
    candidates = [("nodes", known[i]) for i in known if i in near and i not in new]
    for kind in ("decisions", "risks"):
        candidates += [(kind, x) for x in _items(source, kind) if changed & set(x.get("nodes") or [])]
    candidates.sort(key=lambda c: str(c[1].get("confirmed") or ""))  # stable: equal dates keep their order in the map
    ordered = []
    for kind, item in candidates:
        if (kind, item["id"]) not in ordered: ordered.append((kind, item["id"]))
    return ordered[:REVIEW_MAX]
