"""Live maps of Claude Code sessions: each session has one map of pieces, found again when the session is resumed.

A hook of Claude Code runs `flowmap.py live <folder> --start` at the start of every session. The hook gets the session as JSON on
its standard input. If the registry (`live/index.json` in the Flow Map data folder) already knows the session id, nothing is made;
if not, a map of pieces is started in `<folder>`. The hook never prints, never fails and never waits for a model: Claude Code
adds what a SessionStart hook prints to the context of the session, and a failing hook must not disturb the work.
"""
import contextlib, datetime, fcntl, glob, json, os, re, sys, time

import flowmap
import pieces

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
    with contextlib.redirect_stdout(open(os.devnull, "w")): pieces.build(folder, accept=False)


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
