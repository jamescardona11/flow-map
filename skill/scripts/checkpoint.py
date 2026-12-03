"""Checkpoints of a map of pieces: what is weak in `pieces.json`, found by code and not by a model.

Every function is pure: it reads a source (the parsed `pieces.json`), never a file, and takes `today` as an argument. The live updater
tells the headless run which items to look at again; `flowmap.py pieces <folder> --lint` tells a person.
"""
import collections, datetime, re

STALE_DAYS = 30  # an active item confirmed longer ago than this is stale
HUB_MIN_EDGES = 5
ONE_PART_MIN = 8  # a system map of more pieces than this (notes not counted) that has them all in one part of the system is flagged
DEFAULT_PART = "Sistema"  # the part of a piece that names none: the same as DEFAULT_VIEW of pieces.py
HUB_SHARE = 0.8  # one node on this share of the edges (and at least HUB_MIN_EDGES edges) makes the map a hub-and-spoke
NOT_ORPHAN = ("session", "resumen")  # the root of a session map and its summary hold the map together without an edge
REVIEW_MAX = 5
LISTS = ("nodes", "decisions", "risks")
TEXT_MAX = 200  # the limit of live-session.md: "keep each text short (a sentence, at most 200 characters)"
TEXT_FIELDS = ("summary", "why", "rejected", "cost", "mitigation")
MAX_WALKTHROUGHS = 3  # one for each thread of the session
MAX_STEPS_PER_WALKTHROUGH = 6
THREAD_MIN_NODES = 6  # a thread of this many pieces or more is worth a walkthrough
MARK = "cambiado"  # a tag that says the session changed the node: it is not a subject
MISSING_RESUMEN = ('no piece has the id resumen. Add one titled "Resumen" with the sections Qué es, Cómo funciona, '
                   "Qué es delicado and Qué falta, each item one short sentence")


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


def _subject(item):
    """The subject of an item: the first of its tags that is not the mark."""
    return next((tag for tag in item.get("tags") or [] if tag != MARK), None)


def _finding(kind, list_name, item, why):
    return {"id": f"{kind}:{list_name}:{item}", "kind": kind, "list": list_name, "item": item, "why": why}


def findings(source, today):
    """What is weak in the map: stale, undated, duplicate and orphan items, a hub, a system map with every piece in one part of the system, a missing resumen (not in a live session map: its node session is the summary), and in a live session map long and untagged items, decisions and risks that may no longer be true (drift) and a large thread with no walkthrough (unexplained). A healthy map gives []."""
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
    nodes = _items(source, "nodes")
    session_map = any(n["id"] == "session" for n in nodes)
    if nodes and not session_map and not any(n["id"] == "resumen" for n in nodes):  # in a session map the node session is the summary
        found.append(_finding("missing", "nodes", "resumen", MISSING_RESUMEN))
    pieces = [n for n in nodes if n.get("type") != "note"]
    if not session_map and len(pieces) > ONE_PART_MIN and len({n.get("view", DEFAULT_PART) for n in pieces}) == 1:
        found.append(_finding("one-part", "nodes", pieces[0]["id"], f"one part holds all {len(pieces)} pieces: group them by part of the system, naming it in each piece's view"))
    if session_map: found += _session_map_findings(source)  # the limits of live-session.md are those of a live session map
    return found


def _session_map_findings(source):
    """The texts over TEXT_MAX, the items with no subject when the map has two or more, and the drift of decisions and risks."""
    found, active = [], [(kind, item) for kind in LISTS for item in _items(source, kind) if _active(item)]
    for kind, item in active:
        texts = [(field, item[field]) for field in TEXT_FIELDS if field in item]
        for section in item.get("sections") or []: texts += [("a section item", text) for text in section.get("items") or []]
        for field, text in texts:
            if isinstance(text, str) and len(text) > TEXT_MAX:
                found.append(_finding("long", kind, item["id"], f"{field} has {len(text)} characters, the limit is {TEXT_MAX}"))
                break
    loose = [(kind, item) for kind, item in active if item["id"] not in NOT_ORPHAN or kind != "nodes"]
    if len({_subject(item) for _, item in loose} - {None}) >= 2:
        found += [_finding("untagged", kind, item["id"], "it has no subject tag, and the map has more than one subject") for kind, item in loose if _subject(item) is None]
    found += _drift_findings(source)
    found += _unexplained_findings(source)
    return found


def _drift_findings(source):
    """The active decisions and risks that name a node confirmed after their own `confirmed` date: the node changed since they were last confirmed."""
    node_day = {n["id"]: _day(n.get("confirmed")) for n in _items(source, "nodes")}
    found = []
    for kind in ("decisions", "risks"):
        for item in (x for x in _items(source, kind) if _active(x)):
            confirmed = _day(item.get("confirmed"))
            later = next((n for n in item.get("nodes") or [] if confirmed and node_day.get(n) and node_day[n] > confirmed), None)
            if later:
                found.append(_finding("drift", kind, item["id"], f"node {later} changed on {node_day[later].isoformat()} after this was last confirmed on {confirmed.isoformat()}: "
                                      "is it still true? set status outdated or replaced, or confirm it with today's date"))
    return found


def _unexplained_findings(source):
    """At most one finding: the largest thread (the active nodes that share a subject, the untagged ones together; not `session` and `resumen`) of THREAD_MIN_NODES
    nodes or more that no walkthrough step names, on the first node of the thread. None when the map already holds MAX_WALKTHROUGHS walkthroughs."""
    walkthroughs = [w for w in source.get("walkthroughs", []) if isinstance(w, dict)]
    if len(walkthroughs) >= MAX_WALKTHROUGHS: return []
    explained = {s.get("piece") for w in walkthroughs for s in w.get("steps") or [] if isinstance(s, dict)}
    threads = {}
    for n in (n for n in _items(source, "nodes") if _active(n) and n["id"] not in NOT_ORPHAN):
        threads.setdefault(_subject(n), []).append(n["id"])
    open_threads = [(subject, ids) for subject, ids in threads.items() if len(ids) >= THREAD_MIN_NODES and not explained & set(ids)]
    if not open_threads: return []
    subject, ids = max(open_threads, key=lambda thread: len(thread[1]))
    who = f"the thread «{subject}» has {len(ids)} pieces and no walkthrough" if subject else f"the {len(ids)} pieces with no subject tag have no walkthrough"
    return [_finding("unexplained", "nodes", ids[0], f"{who}: add one of at most {MAX_STEPS_PER_WALKTHROUGH} steps, each a `piece` and a `from` "
                     "joined by an existing edge of the map, in this order: baseline, diagnosis, change, measurement, what is open")]


def line(finding):
    """One short line for a finding, the same for a person and for the run."""
    return f"{finding['kind']} {finding['list']}/{finding['item']}: {finding['why']}"


def review_set(source, before, today):
    """Up to REVIEW_MAX items to look at again after an update, as (list, id): the nodes joined by an edge to a node that is new or changed
    compared with `before`, and the decisions and risks that name one. Not the new nodes themselves, and a change of `session` or `resumen` does not count. The oldest `confirmed` first;
    no date counts as the oldest. `today` is part of the signature of every checkpoint function; this one has no use for it yet."""
    content = lambda x: {k: v for k, v in x.items() if k != "confirmed"}
    old = {n["id"]: content(n) for n in _items(before, "nodes")}
    new = {n["id"] for n in _items(source, "nodes") if n["id"] not in old}
    changed = (new | {n["id"] for n in _items(source, "nodes") if n["id"] in old and content(n) != old[n["id"]]}) - set(NOT_ORPHAN)  # `session` changes in every update and is joined to everything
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
