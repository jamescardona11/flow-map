"""Live maps of Claude Code sessions: each session has one map of pieces, found again when the session is resumed.

A hook of Claude Code runs `flowmap.py live <folder> --start` at the start of every session. The hook gets the session as JSON on
its standard input. If the registry (`live/index.json` in the Flow Map data folder) already knows the session id, nothing is made;
if not, a map of pieces is started in `<folder>`. The hooks never print, never fail and never wait for a model: Claude Code
adds what a SessionStart hook prints to the context of the session, and a failing hook must not disturb the work.

The map is filled by another Claude run, never by the session it follows. The `Stop`, `SessionEnd` and `PreCompact` hooks only leave a
notice for the session (`live/queue/<session id>.json`) and start the drainer if none is running. The drainer is one detached process,
`flowmap.py live <folder> --drain`: when a session has been quiet for a while, has had several turns, or is ending, it condenses what is
new in the transcript, asks a headless `claude -p` to edit `pieces.json`, restores the items the person pinned, checks the result and
builds the map. One run at a time, for every session.
"""
import contextlib, datetime, fcntl, glob, itertools, json, os, re, shutil, subprocess, sys, time
from collections import Counter

import checkpoint
import flowmap
import pieces
import tasks

# The headless Claude run that a later step starts to fill the map sets this, so that its own hooks do nothing.
GUARD = "FLOW_MAP_LIVE"


def data_dir():
    return os.environ.get("FLOW_MAP_HOME") or os.path.expanduser("~/.flow-map")


def registry_path():
    return os.path.join(data_dir(), "live", "index.json")


def _slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "session"


def _read(path, default):
    try:
        with open(path, encoding="utf-8") as f: return json.load(f)
    except (OSError, ValueError): return default


@contextlib.contextmanager
def _silent():
    """What the builder prints is not for a hook: it would enter the context of the session."""
    with open(os.devnull, "w") as null, contextlib.redirect_stdout(null): yield


@contextlib.contextmanager
def _locked():
    """Two sessions that start together change the registry one after the other."""
    os.makedirs(os.path.dirname(registry_path()), exist_ok=True)
    with open(registry_path() + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def _start_map(folder, title, session):
    flowmap.init(folder, title, "web")
    source = {"title": title, "repo": session["cwd"], "session": session, "nodes": [{
        "id": "session", "view": "Sesión", "type": "actor", "title": "Esta sesión", "lines": [os.path.basename(session["cwd"]) or "/", session["day"]],
        "summary": "Mapa vivo de la sesión: se completa con las decisiones y los cambios a medida que avanza.", "highlight": True}],
        "edges": [], "walkthroughs": [], "cards": [], "risks": [], "decisions": [], "glossary": []}
    with open(os.path.join(folder, "pieces.json"), "w", encoding="utf-8") as f: json.dump(source, f, ensure_ascii=False, indent=1)
    with _silent(): pieces.build(folder, accept=False)


def ensure(base, payload):
    """The map of the session in `payload`: the one the registry knows, one found in `base` by the session id, or a new one."""
    sid = payload["session_id"]
    with _locked():
        registry = _read(registry_path(), {})
        entry = registry.get(sid)
        if entry and not os.path.exists(os.path.join(entry["folder"], "map.json")): entry = None  # the folder was deleted: start again
        if not entry:
            found = glob.glob(os.path.join(base, f"*-{sid[:8]}", "map.json"))  # the registry was lost, the map was not
            day = datetime.date.today().isoformat()
            cwd = payload.get("cwd") or os.getcwd()
            if found:
                folder = os.path.dirname(found[0])
                title = _read(os.path.join(folder, "pieces.json"), {}).get("title", os.path.basename(folder))
            else:
                folder = os.path.join(base, f"{day}-{_slug(os.path.basename(cwd))}-{sid[:8]}")
                title = f"{os.path.basename(cwd) or 'Sesión'} · {day}"
                _start_map(folder, title, {"id": sid, "cwd": cwd, "day": day})
            entry = {"folder": folder, "title": title, "cwd": cwd, "created": time.time()}
        entry.update(transcript=payload.get("transcript_path", ""), last_seen=time.time())
        registry[sid] = entry
        tmp = registry_path() + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f: json.dump(registry, f, ensure_ascii=False, indent=1)
        os.replace(tmp, registry_path())
    return entry["folder"]


IDLE_SECONDS = float(os.environ.get("FLOW_MAP_LIVE_IDLE", 90))  # quiet for this long: the session is paused, update its map
TURNS_BEFORE_RUN = 8  # or this many turns without an update, however busy
POLL_SECONDS = 10
MAX_FAILURES = 3  # after this many failed updates of the same part of the transcript, that part is skipped
MAX_DELTA_CHARS = 40000
MIN_DELTA_CHARS = 1000  # a notice that is not final, with less new conversation than this, waits: the text is kept for the next update
MAX_RUNS_PER_DAY = 60  # per session; after this many calls of the runner in a day, only a final notice runs
CHUNK_BYTES = 4_000_000  # a transcript is read in pieces: one of them can weigh hundreds of megabytes
TAIL_BYTES = 150_000  # a session that was running before its map existed starts from this much of the end of its transcript
RUN_TIMEOUT = 600
SLEEP_SECONDS = 60  # a run whose clock went on this much more than its monotonic time was interrupted by a sleep of the machine
MAX_LOAD_PER_CORE = float(os.environ.get("FLOW_MAP_LIVE_MAX_LOAD", 2))  # a run is a whole Claude: above this load for each core (5-minute average) the updates wait, so they do not slow the person's own work
BUSY_POLL_SECONDS = 60  # how often a drainer that holds its updates looks at the machine again
RUN_BUDGET_USD = 1.0  # one headless run stops at this cost
DEFAULT_BUDGET_USD = 0  # per day, all sessions together; 0 is no limit: a subscription has no dollar limit, but the person may set one in the app
CLAUDE_CREDENTIALS = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN")  # they win over the login of the person, and bill their own account
EXTERNAL_ROUTES = ("ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_MANTLE", "CLAUDE_CODE_USE_ANTHROPIC_AWS")
# What a map keeps. The overflow is moved to pieces.archive.json, oldest first, so that the file the model reads (and is paid for) stays small.
LIMITS = {"decisions": 15, "risks": 12, "glossary": 10, "cards": 10}
DONE_KEEP_DAYS = 14  # a `done` or `outdated` decision or risk stays this many days after its `confirmed` date, then it goes to the archive
SESSION_WALKTHROUGH = "sesion"  # the history of a session lives in the Changes view of the app: this walkthrough is not kept
REMOVABLE = ("decisions", "risks", "glossary")  # what the model may remove to keep the map a state; nothing it removes is lost
MAX_WALKTHROUGHS = checkpoint.MAX_WALKTHROUGHS  # the oldest ones go to the archive whole
MAX_STEPS_PER_WALKTHROUGH = checkpoint.MAX_STEPS_PER_WALKTHROUGH  # the oldest steps of a walkthrough go to the archive
MAX_NODES = 40
REFERENCES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "references")
UNSAFE_FOR_RULES = set("*?[]()\\")  # a folder with these would need escaping in a permission rule: the run is not made


def machine_pressure():
    """Why the machine is too busy for a run of Claude, or None. Only the load: macOS keeps swap used long after the pressure is gone, so it would hold the updates for ever."""
    try: load = os.getloadavg()[1]
    except OSError: return None
    cores = os.cpu_count() or 1
    return f"load {load:.0f} on {cores} cores" if load / cores > MAX_LOAD_PER_CORE else None


def status_path(): return os.path.join(data_dir(), "live", "status.json")


def _busy_now(): return _read(status_path(), {}).get("busy")


def _set_busy(reason):
    """`status.json` is the state the Sessions menu of the app reads (it only reads): why the updates wait, or None."""
    _write_json_atomic(status_path(), {"busy": reason, "since": datetime.datetime.now().isoformat(timespec="seconds")})


def _note_pressure(reason):
    """Writes the state, and says it in drain.log, only when it changes: a busy machine is said once and not at every look."""
    if reason == _busy_now(): return
    _log("drain.log", f"the machine is busy ({reason}): the updates wait, nothing is lost" if reason else "the machine is calm again: the updates go on")
    _set_busy(reason)


def control_path(): return os.path.join(data_dir(), "live", "control.json")
def spend_path(): return os.path.join(data_dir(), "live", "spend.json")


def budget_spent(control):
    return control["budget_usd"] > 0 and spend_today()["usd"] >= control["budget_usd"]


def read_control():
    """What the person chose in the app: everything paused, the daily budget, and the sessions that are not followed."""
    c = _read(control_path(), {})
    try: budget = float(c.get("budget_usd", DEFAULT_BUDGET_USD))
    except (TypeError, ValueError): budget = DEFAULT_BUDGET_USD
    follow = c.get("follow") if isinstance(c.get("follow"), dict) else {}
    return {"paused": bool(c.get("paused")), "budget_usd": budget, "follow": follow}


def spend_today():
    s, today = _read(spend_path(), {}), datetime.date.today().isoformat()
    return s if s.get("day") == today else {"day": today, "usd": 0.0}


def _bump(sid, cost):
    """What a run cost, for the day and for its session. One lock, because the lock of the registry is not re-entrant."""
    if not cost: return
    with _locked():
        s = spend_today()
        s["usd"] = round(s["usd"] + cost, 4)
        _write_json_atomic(spend_path(), s)
        registry = _read(registry_path(), {})
        if sid in registry:
            registry[sid]["spent"] = round(registry[sid].get("spent", 0) + cost, 4)
            registry[sid]["runs"] = registry[sid].get("runs", 0) + 1
            _write_json_atomic(registry_path(), registry)


def _runs_today(entry):
    counter = entry.get("runs_today") or {}
    return counter.get("n", 0) if counter.get("day") == datetime.date.today().isoformat() else 0


def _count_run(sid):
    """One more call of the runner for the session today. Not `runs`: that one counts only the runs that reported a cost."""
    with _locked():
        registry = _read(registry_path(), {})
        if sid in registry:
            registry[sid]["runs_today"] = {"day": datetime.date.today().isoformat(), "n": _runs_today(registry[sid]) + 1}
            _write_json_atomic(registry_path(), registry)


def _record_run(sid, **fields):
    """One line of `live/runs.jsonl` for each call of the runner and for each notice that was not run, so that the next decisions use data."""
    record = {"at": datetime.datetime.now().isoformat(timespec="seconds"), "session": sid[:8], **fields}
    try:
        with open(os.path.join(data_dir(), "live", "runs.jsonl"), "a", encoding="utf-8") as log:
            log.write(json.dumps(record, ensure_ascii=False) + "\n")
    except OSError: pass


def _size(path):
    try: return os.path.getsize(path)
    except OSError: return 0


def _recover(folder):
    """A `pieces.json` that is not valid JSON is put back from the last build, which `pieces.lock.json` keeps."""
    path = os.path.join(folder, "pieces.json")
    try:
        json.loads(_text(path))
        return
    except ValueError: pass
    arch = _read(os.path.join(folder, "pieces.lock.json"), {}).get("arch")
    if not arch: raise ValueError("pieces.json is not valid JSON and there is no earlier build to recover it from")
    with open(path, "w", encoding="utf-8") as f: json.dump(arch, f, ensure_ascii=False, indent=1)
    _log("drain.log", f"{os.path.basename(folder)}: pieces.json was not valid JSON; put back from the last build")


def _severity(item): return {"high": 0, "medium": 1, "low": 2}.get(item.get("severity"), 3)


def compact(source):
    """Keeps each list within LIMITS. What goes is returned, to be archived. The finished go first: decisions replaced, then done, then
    outdated; risks done, then outdated; inside a group the oldest `confirmed` first (no date counts as the oldest). Then each item comes
    from the subject (the first tag; no tag is one subject) that has most items, so a subject is not emptied while another keeps all: the
    oldest of that subject, its low risks first. A tie goes to the subject with the oldest item. Pinned items stay.
    Glossary and cards go oldest first. Returns the dict of what was moved, by list."""
    moved = {}

    def subject(item): return (item.get("tags") or [""])[0]

    def take(kind, order, by_subject=False, finished=lambda item: None):
        items, limit = source.get(kind, []), LIMITS.get(kind)
        if limit is None or len(items) <= limit: return set()
        excess = len(items) - limit
        candidates = [i for i in order if not items[i].get("pinned")]
        gone = sorted((i for i in candidates if finished(items[i]) is not None), key=lambda i: (finished(items[i]), str(items[i].get("confirmed") or "")))[:excess]
        left = [i for i in candidates if i not in gone]
        while len(gone) < excess and left:
            size = Counter(subject(x) for i, x in enumerate(items) if i not in gone)
            oldest = lambda i: min(j for j in left if subject(items[j]) == subject(items[i]))
            pick = max(left, key=lambda i: (size[subject(items[i])], -oldest(i))) if by_subject else left[0]
            gone.append(pick)
            left.remove(pick)
        moved[kind] = [items[i] for i in sorted(gone)]
        source[kind] = [x for i, x in enumerate(items) if i not in set(gone)]
        return {items[i].get("id") for i in gone}

    decisions = source.get("decisions", [])
    gone = take("decisions", range(len(decisions)), by_subject=True, finished=lambda d: {"replaced": 0, "done": 1, "outdated": 2}.get(d.get("status")))
    again = [d for d in source.get("decisions", []) if d.get("replaced_by") in gone]  # a decision that was replaced by one that left goes with it
    if again:
        moved.setdefault("decisions", []).extend(again)
        source["decisions"] = [d for d in source["decisions"] if d not in again]
        gone |= {d.get("id") for d in again}
    for r in source.get("risks", []):
        if r.get("decision") in gone: del r["decision"]
    risks = source.get("risks", [])
    take("risks", sorted(range(len(risks)), key=lambda i: (-_severity(risks[i]), i)), by_subject=True, finished=lambda r: {"done": 0, "outdated": 1}.get(r.get("status")))
    for kind in ("glossary", "cards"): take(kind, list(range(len(source.get(kind, [])))))
    story = source.get("story")
    story_flow = story.get("flow") if isinstance(story, dict) else None
    story_tour, kept = None, []  # the story is read as a whole: it takes no place among the newest and is never cut
    for t in source.get("walkthroughs", []):
        if story_flow is not None and t.get("id") == story_flow and story_tour is None: story_tour = t
        elif t.get("id") == SESSION_WALKTHROUGH: moved.setdefault("steps", []).extend(t.get("steps", []))
        else: kept.append(t)
    if len(kept) > MAX_WALKTHROUGHS:
        moved["walkthroughs"] = kept[:-MAX_WALKTHROUGHS]
        kept = kept[-MAX_WALKTHROUGHS:]
    for t in kept:
        if len(t.get("steps", [])) > MAX_STEPS_PER_WALKTHROUGH:
            moved.setdefault("steps", []).extend(t["steps"][:-MAX_STEPS_PER_WALKTHROUGH])
            t["steps"] = t["steps"][-MAX_STEPS_PER_WALKTHROUGH:]
    if "walkthroughs" in source:
        keep = {id(t) for t in [story_tour, *kept] if t is not None}  # the story stays where it was among the others
        source["walkthroughs"] = [t for t in source["walkthroughs"] if id(t) in keep]
    return moved


def sanitize(source):
    """Drops what the builder would refuse and a retry of the model would only pay to fix: a code anchor with no usable pattern, a fact with no key."""
    for n in source.get("nodes", []):
        def usable(a):
            if not (isinstance(a, dict) and isinstance(a.get("path"), str) and isinstance(a.get("pattern"), str)): return False
            try: re.compile(a["pattern"])
            except re.error: return False
            return True
        if "code" in n: n["code"] = [a for a in n["code"] if usable(a)]
        if "facts" in n: n["facts"] = [f for f in n["facts"] if isinstance(f, dict) and "k" in f and "v" in f]
    return source


def _removed(before, after):
    """What the model took out of the lists it may prune, by list. The archive keeps it: pruning is for the reader, not a loss."""
    gone = {}
    for kind in REMOVABLE:
        kept = {x.get("id") for x in after.get(kind, []) if isinstance(x, dict)}
        lost = [x for x in before.get(kind, []) if isinstance(x, dict) and x.get("id") not in kept and not x.get("pinned")]
        if lost: gone[kind] = lost
    return gone


def _date(value, today):
    """The date of a `confirmed` value, or None when it is not a real YYYY-MM-DD date that is today or earlier."""
    if not (isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)): return None
    try: day = datetime.date.fromisoformat(value)
    except ValueError: return None
    return day if day <= today else None


def _stamp(source, before, today):
    """Keeps `confirmed` true by code: today on a node, decision or risk that is new or has other content than in `before`; on an unchanged one
    the date it had (today if none), or a valid date that the run wrote on it to say it still holds. A malformed or future date goes back to the old one."""
    for kind in ("nodes", "decisions", "risks"):
        old = {x.get("id"): x for x in before.get(kind, []) if isinstance(x, dict)}
        for item in source.get(kind, []):
            if not isinstance(item, dict): continue
            previous = old.get(item.get("id"))
            content = lambda x: {k: v for k, v in x.items() if k != "confirmed"}
            if previous is None or content(previous) != content(item): item["confirmed"] = today.isoformat()
            elif not _date(item.get("confirmed"), today):
                item["confirmed"] = previous["confirmed"] if _date(previous.get("confirmed"), today) else today.isoformat()
    return source


def _finished(source, today):
    """Takes out the `done` and `outdated` decisions and risks that were confirmed more than DONE_KEEP_DAYS days ago. Not a pinned one, not a node,
    and not a decision that another decision still points to with `replaced_by`. A risk that pointed at a decision that left loses that reference.
    Returns what was taken, by list, to be archived."""
    pointed = {d.get("replaced_by") for d in source.get("decisions", []) if isinstance(d, dict)}
    moved = {}
    for kind in ("decisions", "risks"):
        def old(x):
            day = _date(x.get("confirmed"), today)
            return bool(day) and (today - day).days > DONE_KEEP_DAYS and x.get("status") in ("done", "outdated") and not x.get("pinned") and x.get("id") not in pointed
        items = source.get(kind, [])
        gone = [x for x in items if isinstance(x, dict) and old(x)]
        if gone:
            moved[kind] = gone
            source[kind] = [x for x in items if not any(x is g for g in gone)]
    left = {d.get("id") for d in moved.get("decisions", [])}
    for r in source.get("risks", []):
        if r.get("decision") in left: del r["decision"]
    return moved


def _archive(folder, moved):
    if not moved: return
    path = os.path.join(folder, "pieces.archive.json")
    archive = _read(path, {})
    for kind, items in moved.items(): archive.setdefault(kind, []).extend(items)
    _write_json_atomic(path, archive)


def _size_problems(source):
    if len(source.get("nodes", [])) > MAX_NODES:
        return [f"nodes: {len(source['nodes'])} is too many (the limit is {MAX_NODES}). Merge related nodes into one and remove what no longer matters."]
    return []


def queue_path(sid):
    return os.path.join(data_dir(), "live", "queue", sid + ".json")


def _log(name, error):
    try:
        os.makedirs(os.path.join(data_dir(), "live"), exist_ok=True)
        with open(os.path.join(data_dir(), "live", name), "a", encoding="utf-8") as log:
            log.write(f"{datetime.datetime.now().isoformat(timespec='seconds')} {error}\n")
    except OSError: pass


def _text(path):
    with open(path, encoding="utf-8") as f: return f.read()


def _write_json_atomic(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as f: json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)


def _drainer_running():
    """True when another process holds the lock of the drainer."""
    os.makedirs(os.path.join(data_dir(), "live"), exist_ok=True)
    with open(os.path.join(data_dir(), "live", "drain.lock"), "a") as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: return True
        return False


def _spawn_drainer(base):
    subprocess.Popen([sys.executable, os.path.abspath(flowmap.__file__), "live", base, "--drain"], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)


TITLE_TAIL_BYTES = 1_000_000  # Claude Code repeats `ai-title` all along a transcript: its end holds the current one


def transcript_title(transcript, name=""):
    """What Claude Code itself calls the session: the name the person gave it (`custom-title`) and its topic (`ai-title`).
    It costs no run, so it works when the budget of the day is spent. `name` is the last one seen: the end of a long transcript may not hold it."""
    topic = ""
    try:
        with open(transcript, "rb") as f:
            f.seek(max(0, _size(transcript) - TITLE_TAIL_BYTES))
            for line in f.read().decode("utf-8", "ignore").splitlines():
                if '"custom-title"' not in line and '"ai-title"' not in line: continue
                try: entry = json.loads(line)
                except ValueError: continue
                if entry.get("type") == "custom-title": name = str(entry.get("customTitle") or name).strip()
                elif entry.get("type") == "ai-title": topic = str(entry.get("aiTitle") or topic).strip()
    except OSError: return name, ""
    return name, topic


def _without_name(name, text):
    """`text` without the `name · ` that a composed title puts in front, however many times and in any case."""
    return re.sub(rf"^(?:{re.escape(name)} · )+", "", text, flags=re.I) if name else text


def _compose(name, topic):
    """`name · topic`, with no part twice."""
    topic = re.sub(r"\s*⑂.*$", "", topic).strip()  # a forked session's `ai-title` carries the start of its first prompt after ⑂
    topic = _without_name(name, topic)
    if topic.lower() == name.lower(): topic = ""
    return " · ".join(part for part in (name, topic) if part)


def _refresh_title(sid, transcript):
    """Puts the title of the session in the registry and on its map, when it changed. The topic is the one the run wrote for the map
    (`generated`) when there is one, because it follows the work; before that, the `ai-title` of the transcript."""
    with _locked():
        entry = _read(registry_path(), {}).get(sid)
    if not entry: return
    name, topic = transcript_title(transcript, entry.get("name", ""))
    title = _compose(name, entry.get("generated") or topic)
    if not title: return
    folder = entry["folder"]
    path = os.path.join(folder, "pieces.json")
    source = _read(path, None)
    in_registry = title == entry.get("title") and name == entry.get("name")
    if in_registry and (source is None or source.get("title") == title) and flowmap._load(folder).get("title") == title: return  # the three copies agree
    if source is not None and source.get("title") != title:
        _write_json_atomic(path, {**source, "title": title})
        with _silent(): pieces.build(folder, accept=False)
    mp = flowmap._load(folder)  # the builder keeps the title the map was made with
    if mp.get("title") != title: flowmap._save(folder, {**mp, "title": title})
    _save_entry(sid, {"title": title, "name": name})


def notify(base, payload, final=False, spawn=_spawn_drainer):
    """Leaves a notice that the session has something new, and starts the drainer if it is not running."""
    sid = payload["session_id"]
    ensure(base, payload)  # a session that began before the hook was installed gets its map now
    _refresh_title(sid, payload.get("transcript_path", ""))
    with _locked():
        q = _read(queue_path(sid), {})
        seq = q.get("seq", 0) + 1
        q.update(seq=seq, last=time.time(), final=final, final_seq=seq if final else q.get("final_seq", 0), transcript=payload.get("transcript_path", ""), base=base)
        _write_json_atomic(queue_path(sid), q)
    if not _drainer_running(): spawn(base)


def hook_notify(base, final=False, spawn=_spawn_drainer):
    """The Stop hook (and with `final`, SessionEnd and PreCompact): same promises as `hook_start`."""
    if os.environ.get(GUARD): return 0
    try:
        payload = json.load(sys.stdin)
        if payload.get("session_id"): notify(os.path.abspath(base), payload, final, spawn)
    except Exception as error:
        _log("hook.log", f"{type(error).__name__}: {error}")
    return 0


def start_offset(transcript):
    """Where the first update of a session reads from: its beginning, or for a long transcript the last TAIL_BYTES, from a whole line."""
    size = _size(transcript)
    if size <= TAIL_BYTES: return 0
    try:
        with open(transcript, "rb") as f:
            f.seek(size - TAIL_BYTES)
            return size - TAIL_BYTES + len(f.readline())
    except OSError: return 0


def condense(transcript, offset):
    """What a person and the assistant said since `offset`: only their text, nothing a tool returned.
    Returns (text, new offset, whether more of the file is left). Reads in chunks until it finds something to say."""
    out, size = [], 0
    try:
        with open(transcript, "rb") as f:
            end = os.fstat(f.fileno()).st_size
            while offset < end:
                f.seek(offset)
                raw = f.read(CHUNK_BYTES)
                used, full = 0, False
                for line in raw.splitlines(keepends=True):
                    if not line.endswith(b"\n"): break  # the last line is still being written
                    try: text = _said(json.loads(line))
                    except ValueError: text = ""
                    if text and size + len(text) > MAX_DELTA_CHARS and out:  # the rest is for the next update
                        full = True
                        break
                    used += len(line)
                    if text: out.append(text); size += len(text)
                if used == 0 and len(raw) == CHUNK_BYTES and b"\n" not in raw: used = len(raw)  # one line longer than a chunk: skip it
                offset += used
                if full or out or used == 0: break
    except OSError: return "", offset, False
    return "\n\n".join(out), offset, offset < end


def _said(d):
    role = d.get("type")
    if role not in ("user", "assistant") or d.get("isSidechain") or d.get("isMeta"): return ""
    content = (d.get("message") or {}).get("content")
    parts = [content] if isinstance(content, str) else [b.get("text", "") for b in content or [] if isinstance(b, dict) and b.get("type") == "text"]
    text = re.sub(r"<system-reminder>.*?</system-reminder>", "", "\n".join(parts), flags=re.S).strip()
    if not text or text.startswith(("<command-", "<local-command", "<bash-")): return ""
    return f"{'PERSON' if role == 'user' else 'ASSISTANT'}: {text[:2500]}"


def _items(source):
    """Every item of pieces.json that the person pinned, by list and id."""
    return {(k, x["id"]): x for k, v in source.items() if isinstance(v, list) for x in v if isinstance(x, dict) and x.get("pinned") and "id" in x}


def _restore_pins(source, pins):
    """Puts back, as they were, the pinned items the run changed or removed."""
    for (kind, ident), item in pins.items():
        items = source.setdefault(kind, [])
        at = next((i for i, x in enumerate(items) if isinstance(x, dict) and x.get("id") == ident), None)
        if at is None: items.append(item)
        else: items[at] = item
    return source


FINAL_NOTE = ("This is the final update of the session, or the person asked for one now. Besides the new text, read the whole map as a stranger "
              "would: set `status` to `done` on what is fixed or finished and to `outdated` on what is no longer true (do not remove it), rename what has another name now, merge what repeats, and rewrite `title` and the "
              "summary of the node `session` so they say what the session is doing at this moment, and bring its four `sections` up to date the same way.")


NOTHING_NEW = "Nothing new was said since the last update. The person asked for the map to be put in order as it is."
SECTION_ITEMS = 5  # the limit of live-session.md for each section of the node `session`
OVER_HEADER = ("These sections of the node `session` were over their limits. The program emptied them and put their old items at the end of live-delta.md. Write each "
               "again as at most 5 items of one short sentence (200 characters) that say what is true now: merge what repeats and drop what is finished or is a "
               "detail. A point that is still open and needs more than a sentence belongs in a risk or in a node of type `note`, not in the section:")
FINDING_LINES = 3  # lines of the block that the findings keep, whatever is left to revisit
CHECKPOINT_LINES_FINAL = 12  # a final update reads the whole map: it gets a longer block


CHECKPOINT_KINDS = ("missing", "untagged", "drift", "unexplained", "long", "stale", "duplicate", "orphan")  # what the run can fix, in the order the block takes them; `undated` the stamp fixes, `hub` is only for the lint
CHECKPOINT_LINES = 5
CHECKPOINT_HEADER = ("Checkpoint (found by code in this map; fix each one the new text touches, "
                     "or re-confirm it with today's date in `confirmed` when it still holds):")


def _checkpoint(source, review, today, final=False):
    """The lines of the Checkpoint block, as (text, (list, id), whether it is a finding): what the last update left to revisit, then the findings
    the run can act on, the first of each kind, then the second of each kind, and so on. One line for each item, at most CHECKPOINT_LINES
    (CHECKPOINT_LINES_FINAL in a final update). An item that has a finding gets the line of its finding (of the kind that comes first in CHECKPOINT_KINDS),
    not a revisit line: the finding says what is wrong. The findings keep FINDING_LINES of the lines when there are that many: the review does not crowd them out."""
    limit = CHECKPOINT_LINES_FINAL if final else CHECKPOINT_LINES
    held = {(k, x["id"]) for k in checkpoint.LISTS for x in source.get(k, []) if isinstance(x, dict) and "id" in x}
    found = [f for f in checkpoint.findings(source, today) if f["kind"] in CHECKPOINT_KINDS]
    with_finding = {(f["list"], f["item"]) for f in found}
    revisit = {}
    for ref in review:
        key = tuple(ref.split("/", 1))
        if key in held and key not in with_finding and key not in revisit: revisit[key] = (f"revisit {ref}: it is joined to a piece that changed in the last update", key, False)
    kept = list(revisit.values())[:limit - min(FINDING_LINES, len(with_finding))]
    by_kind = [[f for f in found if f["kind"] == kind] for kind in CHECKPOINT_KINDS]
    finds = {}
    for f in (f for round_ in itertools.zip_longest(*by_kind) for f in round_ if f):
        finds.setdefault((f["list"], f["item"]), (checkpoint.line(f), (f["list"], f["item"]), True))
    return (kept + list(finds.values()))[:limit]


def _unresolved(block, source, today):
    """How many finding lines of the block still hold: their item still has a finding that the run could have fixed."""
    open_items = {(f["list"], f["item"]) for f in checkpoint.findings(source, today) if f["kind"] in CHECKPOINT_KINDS}
    return sum(1 for _, key, is_finding in block if is_finding and key in open_items)


def _session_node(source):
    return next((n for n in source.get("nodes", []) if isinstance(n, dict) and n.get("id") == "session"), {})


def _set_aside(source):
    """Empties the sections of the node `session` that are over the limits of live-session.md and returns them as [(title, items)]. A tidy-up gives
    the old items to the run as text to read, so the run writes a few short items and does not pay to quote the long ones it replaces."""
    node = _session_node(source)
    aside = []
    for section in node.get("sections") or []:
        items = [i for i in section.get("items") or [] if isinstance(i, str)]
        if str(section.get("title", "")).startswith(tasks.TITLE) or not (len(items) > SECTION_ITEMS or any(len(i) > checkpoint.TEXT_MAX for i in items)): continue
        aside.append((section["title"], items))
        section["items"] = []
    return aside


def _session_sections(source):
    """The sections of the node `session` as {title: items}, without the task list, which the program writes."""
    node = _session_node(source)
    return {s.get("title"): [i for i in s.get("items") or [] if isinstance(i, str)] for s in node.get("sections") or []
            if isinstance(s, dict) and not str(s.get("title", "")).startswith(tasks.TITLE)}


def _section_problems(source, given, aside):
    """The limits of live-session.md for the sections of the node `session` that the run wrote, that is, whose items differ from `given` (the map
    as the run found it): at most SECTION_ITEMS items of at most checkpoint.TEXT_MAX characters. A section that was set aside must also come back
    with an item. One the run left as it was is never a problem, so an old map over the limits keeps updating and a tidy-up is what fixes it."""
    now, was = _session_sections(source), _session_sections(given)
    where = lambda title: f"section «{title}» of the node `session`"
    problems = [f"{where(title)} is empty: write it again from its old items in live-delta.md, at most {SECTION_ITEMS} items of one short sentence" for title, _ in aside if not now.get(title)]
    for title, items in now.items():
        if items == was.get(title): continue
        if len(items) > SECTION_ITEMS: problems.append(f"{where(title)} has {len(items)} items, the limit is {SECTION_ITEMS}")
        if any(len(item) > checkpoint.TEXT_MAX for item in items):
            problems.append(f"{where(title)} has an item of {max(map(len, items))} characters, the limit is {checkpoint.TEXT_MAX}")
    return problems


TRIM_MARGIN = 60  # an item this many characters over the limit or less is cut by the program; a longer one the run must write again, because cutting it would lose its meaning


def _trimmed(text):
    """The start of `text` cut at a word to fit checkpoint.TEXT_MAX, with an ellipsis; `text` as it is when it fits or is far over."""
    if not checkpoint.TEXT_MAX < len(text) <= checkpoint.TEXT_MAX + TRIM_MARGIN: return text
    cut = text[:checkpoint.TEXT_MAX - 1]
    space = cut.rfind(" ")
    if space > checkpoint.TEXT_MAX // 2: cut = cut[:space]
    return cut.rstrip(" ,;:.") + "…"


def _trim_sections(source, given):
    """The items a little over the limit in the sections of the node `session` that the run wrote (those that differ from `given`), cut by the program:
    in 16 refused updates the item was 201 to 209 characters, and each retry was a whole Claude for a few words."""
    was = _session_sections(given)
    for section in _session_node(source).get("sections") or []:
        if not isinstance(section, dict) or str(section.get("title", "")).startswith(tasks.TITLE): continue
        items = section.get("items") or []
        if [i for i in items if isinstance(i, str)] == was.get(section.get("title")): continue
        section["items"] = [_trimmed(i) if isinstance(i, str) else i for i in items]


def _prompt(folder, problems="", final=False, checkpoint=(), task_list=(), aside=()):
    def ref(name):
        with open(os.path.join(REFERENCES, name), encoding="utf-8") as f: return f.read()
    return "\n\n".join([
        f"You keep the map of a Claude Code session, in the folder {folder}. Read live-delta.md (what was said since the last update) and "
        "pieces.json, then edit pieces.json as the rules below say. Edit nothing else and run no command.",
        ref("live-session.md"), *([FINAL_NOTE] if final else []),
        *(["\n".join([CHECKPOINT_HEADER, *(f"- {text}" for text in checkpoint)])] if checkpoint else []),
        *([tasks.prompt_block(task_list)] if task_list else []),
        *(["\n".join([OVER_HEADER, *(f"- «{title}» (it had {len(items)} items)" for title, items in aside)])] if aside else []), "The shapes of pieces.json:", ref("pieces.md"),
        *([f"Your last edit of pieces.json was refused. Fix these problems:\n{problems}"] if problems else [])])


def _external_route(env):
    return any((env.get(key) or "").strip().lower() not in ("", "0", "false") for key in EXTERNAL_ROUTES)


def claude_environment(env, local_login):
    """The environment of a headless run: with a login of the person and no external route, the inherited keys are dropped, so that the run uses the login (the subscription) and not a key left in a shell profile."""
    if not local_login or _external_route(env): return env
    return {k: v for k, v in env.items() if k not in CLAUDE_CREDENTIALS}


def has_local_login(claude, env):
    """Whether `claude auth status` finds a login with an account of claude.ai once the keys are removed. Not knowing counts as no login."""
    if _external_route(env) or not any(key in env for key in CLAUDE_CREDENTIALS): return False  # nothing to drop: the run needs no answer
    try:
        done = subprocess.run([claude, "auth", "status"], env=claude_environment(env, True), stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=20)
        status = json.loads(done.stdout)
        return status.get("loggedIn") is True and status.get("authMethod") == "claude.ai"
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError): return False


def run_claude(prompt, folder):
    """One headless Claude run that may only read and edit inside the map folder. Returns (ended well, cost in US dollars, why a new run would end the same way: "" when it could end otherwise)."""
    if UNSAFE_FOR_RULES & set(folder): raise ValueError(f"{folder} holds a character that a permission rule cannot hold")
    claude = os.environ.get("FLOW_MAP_LIVE_CLAUDE") or shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
    pattern = f"/{folder}/**"
    env = {k: v for k, v in os.environ.items() if k not in ("CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_MESSAGING_SOCKET")}
    env = claude_environment(env, has_local_login(claude, env))
    env[GUARD] = "1"  # the hooks of this run do nothing, or each run would start more runs
    no_transcript = [] if os.environ.get("FLOW_MAP_DEBUG") else ["--no-session-persistence"]  # a saved run fills `claude --resume`; FLOW_MAP_DEBUG keeps it to be read
    done = subprocess.run([claude, "-p", prompt, "--model", "sonnet", "--output-format", "json", "--max-budget-usd", str(RUN_BUDGET_USD),
                           "--tools", "Read,Edit", "--strict-mcp-config", *no_transcript, "--allowedTools", f"Read({pattern})", f"Edit({pattern})"],
                          cwd=folder, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=RUN_TIMEOUT)
    if done.returncode: _log("drain.log", f"claude exited {done.returncode}: {_failure_reason(done)}")
    refused = _refused(done.stdout)
    why = f"claude was refused: {refused}" if refused else f"claude stopped at its budget of US${RUN_BUDGET_USD:g} (error_max_budget_usd)" if _stopped_at_budget(done.stdout) else ""
    return done.returncode == 0 and not why, _cost(done.stdout), why


def _failure_reason(done):
    """Why a run exited with an error, in at most 300 characters: its stderr, else what the JSON on its stdout says (with `--output-format json` the CLI writes the error there), else the start of stdout."""
    if done.stderr.strip(): return done.stderr.strip()[:300]
    try: out = json.loads(done.stdout)
    except ValueError: out = None
    if not isinstance(out, dict): return done.stdout.strip()[:300]
    detail = out.get("result") or out.get("error") or out.get("errors") or ""
    parts = [out.get("subtype") if out.get("subtype") != "success" else "", detail if isinstance(detail, str) else json.dumps(detail, ensure_ascii=False)]
    return (": ".join(p for p in parts if p) or done.stdout.strip())[:300]


def _cost(output):
    try: return float(json.loads(output).get("total_cost_usd") or 0)
    except (ValueError, TypeError, AttributeError): return 0.0


def _outcome(result):
    """A runner answers (ended well, cost, why it would fail again); the last one is optional, and one that answers only a bool is free."""
    return (*result, "")[:3] if isinstance(result, tuple) else (bool(result), 0.0, "")


def _refused(output):
    """What the run was not allowed to do. A refused edit still ends with exit code 0, so the exit code alone says nothing."""
    try: denials = json.loads(output).get("permission_denials") or []
    except ValueError: return ""
    return ", ".join(sorted({f"{d.get('tool_name')} {(d.get('tool_input') or {}).get('file_path', '')}" for d in denials}))


def _stopped_at_budget(output):
    try: return json.loads(output).get("subtype") == "error_max_budget_usd"
    except (ValueError, AttributeError): return False


def _build_problems(folder):
    """Checks and builds the map. Anything the builder cannot take is a problem to tell the model, not a crash."""
    try:
        found = pieces.problems(folder)
        if not found:
            with _silent(): pieces.build(folder, accept=False)
        return found
    except (KeyError, TypeError, ValueError, AttributeError, flowmap.FlowMapError) as error:
        return [f"{type(error).__name__}: {error}"]


def _update(sid, entry, q, runner):
    """One update of the map of a session. Returns a dict of the fields of the registry entry that changed."""
    folder = entry["folder"]
    transcript = q.get("transcript") or entry.get("transcript", "")
    start = entry.get("offset")
    if start is None: start = start_offset(transcript)
    delta, offset, more = condense(transcript, start)
    unfinished = bool(delta) and more  # a long stretch of conversation takes several updates
    done = {"done_seq": q["seq"] - 1 if unfinished else q["seq"], "offset": offset, "failures": 0, "retry_at": 0}
    tidy = q.get("tidy_seq", 0) > entry.get("done_seq", 0)  # the person asked for an update: it runs with nothing new said, to put the map in order
    if not delta and not tidy: return done
    final = _final_pending(entry, q)
    skipped = "" if final else "thin" if len(delta) < MIN_DELTA_CHARS else "cap" if _runs_today(entry) >= MAX_RUNS_PER_DAY else ""
    if skipped:  # the notice is seen, the offset stays: the text is read by the next update that runs
        _record_run(sid, final=False, delta=len(delta), skipped=skipped)
        return {**done, "done_seq": q["seq"], "offset": start}
    path, delta_path = os.path.join(folder, "pieces.json"), os.path.join(folder, "live-delta.md")
    _recover(folder)
    source = json.loads(_text(path))
    moved = compact(sanitize(source))
    _archive(folder, moved)
    task_list = tasks.advance(folder, transcript)
    tasks.put_section(source, task_list)
    _write_json_atomic(path, source)
    before = _text(path)
    aside = _set_aside(source) if tidy else []
    if aside: _write_json_atomic(path, source)
    given = _text(path)  # what the run finds: `before`, or `before` with the sections over their limits emptied
    old_items = "".join(f"\n\n## Old items of «{title}»\n" + "\n".join(f"- {item}" for item in items) for title, items in aside)
    today = datetime.date.today()  # one date for the whole update
    pins, problems, why, slept = _items(source), "", "", False
    block = _checkpoint(json.loads(before), entry.get("review") or [], today, final)
    try:
        with open(delta_path, "w", encoding="utf-8") as f: f.write((delta or NOTHING_NEW) + old_items)
        for attempt in range(2):  # a refused edit gets one more run that is told why
            if attempt and budget_spent(read_control()): break  # the first attempt may have spent the day's budget
            was, started, ticks, cost, changed, accepted, extra = _read(path, None), time.time(), time.monotonic(), 0.0, False, False, {}
            try:
                ok, cost, why = _outcome(runner(_prompt(folder, problems, final, [text for text, _, _ in block], task_list, aside), folder))
                changed = _read(path, None) != was
                _bump(sid, cost)
                if why or not ok: break
                try: source = _restore_pins(json.loads(_text(path)), pins)
                except ValueError as error:
                    problems = f"pieces.json was not valid JSON ({error}) and was put back as it was. Make small edits with the Edit tool; never rewrite the whole file."
                    with open(path, "w", encoding="utf-8") as f: f.write(given)
                    continue
                tasks.put_section(source, task_list)
                baseline = json.loads(before)
                _stamp(source, baseline, today)
                moved = _removed(baseline, source)
                for kind, items in _finished(source, today).items(): moved.setdefault(kind, []).extend(items)
                for kind, items in compact(sanitize(source)).items(): moved.setdefault(kind, []).extend(items)
                was_given = json.loads(given)
                _trim_sections(source, was_given)
                with open(path, "w", encoding="utf-8") as f: json.dump(source, f, ensure_ascii=False, indent=1)
                found = _section_problems(source, was_given, aside) or _size_problems(source) or _build_problems(folder)
                if not found:
                    accepted = True
                    if block: extra["unresolved"] = _unresolved(block, source, today)
                    if aside: moved["sections"] = [{"title": title, "items": items} for title, items in aside]
                    _archive(folder, moved)  # only when the update stands: a retry would archive the same items twice
                    generated = _without_name(entry.get("name", ""), source.get("title", entry.get("generated", "")))  # `_refresh_title` left `name · topic` there
                    review = [f"{kind}/{ident}" for kind, ident in checkpoint.review_set(source, baseline, today)]
                    return {**done, "review": review, "generated": generated, "title": _compose(entry.get("name", ""), generated) or entry.get("title")}
                problems = "\n".join(found)
            finally:  # also when the runner raises: the cost of that run is what the record is for
                slept = not accepted and (time.time() - started) - (time.monotonic() - ticks) > SLEEP_SECONDS  # the monotonic time of the run does not tick while the Mac sleeps, the clock does; only the last attempt counts
                _count_run(sid)
                _record_run(sid, final=final, delta=len(delta), cost=cost, ok=accepted, changed=changed, seconds=round(time.time() - started, 1), attempt=attempt + 1, **extra)
        with open(path, "w", encoding="utf-8") as f: f.write(before)  # a failed update leaves the map as it was
        _log("drain.log", f"{sid[:8]}: update failed. {(why or problems)[:300]}")
    except BaseException:
        with open(path, "w", encoding="utf-8") as f: f.write(before)  # whatever went wrong, the file is never left broken
        raise
    finally:
        with contextlib.suppress(OSError): os.remove(delta_path)
    if why: return {**done, "dead": {"why": why, "attempts": 1, "from_offset": start}}  # a refusal or a run budget would come again: that part of the transcript is given up now
    if slept:  # 4 of the 7 runs that lasted over 5 minutes in a week ended as the Mac woke up and found no network: that is not the update failing
        _log("drain.log", f"{sid[:8]}: the machine slept during the run: it is tried again, and it does not count as a failure")
        return {"retry_at": time.time() + max(IDLE_SECONDS, 30)}
    failures = entry.get("failures", 0) + 1
    if failures >= MAX_FAILURES:  # that part of the transcript is given up
        return {**done, "dead": {"why": f"the update failed {failures} times: {problems or 'the run gave no result'}", "attempts": failures, "from_offset": start}}
    return {"failures": failures, "retry_at": time.time() + max(IDLE_SECONDS, 30)}


def dead_path(): return os.path.join(data_dir(), "live", "dead")


def _dead_letter(sid, folder, seq, why, attempts, from_offset):
    """A part of a transcript that is given up is kept, not dropped: where it began and why, so it can be put back with `retry_dead`. The text stays in the transcript."""
    _write_json_atomic(os.path.join(dead_path(), f"{sid[:8]}-{seq}.json"), {
        "session": sid, "folder": folder, "seq": seq, "at": datetime.datetime.now().isoformat(timespec="seconds"), "why": why[:500], "attempts": attempts, "from_offset": from_offset})


def _final_notice(sid, q, **extra):
    """Writes into the notice of a session (`q`, read under the lock) that a final update is due now. Returns its seq."""
    seq = q.get("seq", 0) + 1
    q.update(seq=seq, last=time.time(), final=True, final_seq=seq, **extra)
    _write_json_atomic(queue_path(sid), q)
    return seq


def retry_dead(base, name, spawn=_spawn_drainer):
    """Puts a dead letter back: the session reads its transcript again from where that part began, in a final update."""
    path = os.path.join(dead_path(), os.path.basename(name))
    letter = _read(path, None)
    if not letter: raise ValueError(f"no dead letter {name}")
    sid = letter["session"]
    with _locked():
        registry = _read(registry_path(), {})
        if sid not in registry: raise ValueError(f"no session {sid} is known")
        registry[sid].update(offset=letter["from_offset"], failures=0, retry_at=0)
        _write_json_atomic(registry_path(), registry)
        _final_notice(sid, _read(queue_path(sid), {}))
    os.remove(path)
    if not _drainer_running(): spawn(base)


def _final_pending(entry, q):
    """`final_seq` is the seq of the last final notice: it asks for one update, and ends once that seq is done."""
    return q.get("final_seq", 0) > entry.get("done_seq", 0)


def _due(entry, q, now):
    if q.get("seq", 0) <= entry.get("done_seq", 0) or now < entry.get("retry_at", 0): return False
    return _final_pending(entry, q) or now - q.get("last", now) >= IDLE_SECONDS or q["seq"] - entry.get("done_seq", 0) >= TURNS_BEFORE_RUN


def _save_entry(sid, change):
    with _locked():
        registry = _read(registry_path(), {})
        if sid in registry:
            registry[sid].update(change)
            _write_json_atomic(registry_path(), registry)


def drain_once(runner=run_claude, now=None, pressure=None):
    """Updates every session that is due. Returns (updated how many, whether some session is still waiting for its time).
    A session that is not followed, or any session while everything is paused, is not read: what happens meanwhile is left out."""
    now, updated, waiting, control = now or time.time(), 0, False, read_control()
    for sid, entry in list(_read(registry_path(), {}).items()):
        q = _read(queue_path(sid), {})
        if q.get("seq", 0) <= entry.get("done_seq", 0): continue
        if control["paused"] or control["follow"].get(sid) is False:
            _save_entry(sid, {"done_seq": q["seq"], "offset": _size(q.get("transcript") or entry.get("transcript", ""))})
            continue
        if budget_spent(control):
            if not _read(spend_path(), {}).get("hit"):
                _log("drain.log", f"the budget of the day (US${control['budget_usd']:g}) is spent: no map is updated until tomorrow or a higher budget")
                with _locked(): _write_json_atomic(spend_path(), {**spend_today(), "hit": True})
            return updated, False
        if not _due(entry, q, now):
            waiting = True  # its time will come: by being quiet, by a retry, or by the end of the session
            continue
        busy = (pressure or machine_pressure)()
        _note_pressure(busy)
        if busy:  # nothing is lost: the notice stays and the text stays in the transcript
            waiting = True
            continue
        try: change = _update(sid, entry, q, runner)
        except Exception as error:  # one broken session must not stop the others
            _log("drain.log", f"{sid[:8]}: {type(error).__name__}: {error}")
            change = {"failures": entry.get("failures", 0) + 1, "retry_at": now + max(IDLE_SECONDS, 30)}
            if change["failures"] >= MAX_FAILURES:
                change = {"done_seq": q["seq"], "failures": 0, "retry_at": 0, "dead": {"why": f"{type(error).__name__}: {error}", "attempts": change["failures"], "from_offset": entry.get("offset", 0)}}
        dead = change.pop("dead", None)  # the one place where a part that is given up is written down
        if dead: _dead_letter(sid, entry["folder"], q["seq"], **dead)
        _save_entry(sid, change)
        updated += 1
        waiting = waiting or change.get("done_seq", entry.get("done_seq", 0)) < q["seq"]  # a retry or a long stretch still to read
    return updated, waiting


def request_update(base, sid, spawn=_spawn_drainer):
    """The person asked, in the app, for the map of this session to be updated now."""
    with _locked():  # the read and the write are one hold: a notice that arrives meanwhile keeps its increment
        q = _read(queue_path(sid), {})
        if not q: raise ValueError(f"no session {sid} is known")
        q["tidy_seq"] = q.get("seq", 0) + 1  # the update that is due is the one that puts the map in order: its seq is the next one
        _final_notice(sid, q)
    if not _drainer_running(): spawn(base)


def drain(base=None, runner=run_claude, sleep=time.sleep):
    """The detached process: one at a time. Leaves when no session is waiting."""
    os.makedirs(os.path.join(data_dir(), "live"), exist_ok=True)
    with open(os.path.join(data_dir(), "live", "drain.lock"), "a") as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: return 0
        while True:
            try: updated, waiting = drain_once(runner)
            except Exception as error:
                _log("drain.log", f"{type(error).__name__}: {error}")
                return 0
            if not (updated or waiting):  # a notice that came during a run is seen by the scan that follows it
                if _busy_now(): _set_busy(None)  # a drainer that leaves says nothing is held: the next one starts from a clean state
                return 0
            if waiting: sleep(BUSY_POLL_SECONDS if _busy_now() else POLL_SECONDS)


def hook_start(base):
    """The SessionStart hook. Always returns 0 and prints nothing; a problem goes to `live/hook.log`."""
    if os.environ.get(GUARD): return 0
    try:
        payload = json.load(sys.stdin)
        if payload.get("session_id"): ensure(os.path.abspath(base), payload)
    except Exception as error:  # a hook that fails would disturb the session it is meant to follow
        try:
            os.makedirs(os.path.join(data_dir(), "live"), exist_ok=True)
            with open(os.path.join(data_dir(), "live", "hook.log"), "a", encoding="utf-8") as log:
                log.write(f"{datetime.datetime.now().isoformat(timespec='seconds')} {type(error).__name__}: {error}\n")
        except OSError: pass
    return 0
