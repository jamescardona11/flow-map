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
import contextlib, datetime, fcntl, glob, json, os, re, shutil, subprocess, sys, time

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
RUN_TIMEOUT = 600
REFERENCES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "references")
UNSAFE_FOR_RULES = set("*?[]()\\")  # a folder with these would need escaping in a permission rule: the run is not made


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


def notify(base, payload, final=False, spawn=_spawn_drainer):
    """Leaves a notice that the session has something new, and starts the drainer if it is not running."""
    sid = payload["session_id"]
    ensure(base, payload)  # a session that began before the hook was installed gets its map now
    with _locked():
        q = _read(queue_path(sid), {})
        q.update(seq=q.get("seq", 0) + 1, last=time.time(), final=bool(q.get("final")) or final, transcript=payload.get("transcript_path", ""), base=base)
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


def condense(transcript, offset):
    """What a person and the assistant said since `offset`: only their text, nothing a tool returned. Returns (text, new offset)."""
    try:
        with open(transcript, "rb") as f:
            f.seek(offset)
            raw = f.read()
    except OSError: return "", offset
    out, size, used = [], 0, 0
    for line in raw.splitlines(keepends=True):
        if not line.endswith(b"\n"): break  # the last line is still being written
        try: d = json.loads(line)
        except ValueError:
            used += len(line)
            continue
        text = _said(d)
        if text and size + len(text) > MAX_DELTA_CHARS and out: break  # the rest is for the next update
        used += len(line)
        if text: out.append(text); size += len(text)
    return "\n\n".join(out), offset + used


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


def _prompt(folder, problems=""):
    def ref(name):
        with open(os.path.join(REFERENCES, name), encoding="utf-8") as f: return f.read()
    return "\n\n".join([
        f"You keep the map of a Claude Code session, in the folder {folder}. Read live-delta.md (what was said since the last update) and "
        "pieces.json, then edit pieces.json as the rules below say. Edit nothing else and run no command.",
        ref("live-session.md"), "The shapes of pieces.json:", ref("pieces.md"),
        *([f"Your last edit of pieces.json was refused. Fix these problems:\n{problems}"] if problems else [])])


def run_claude(prompt, folder):
    """One headless Claude run that may only read and edit inside the map folder. Returns True when it ended well."""
    if UNSAFE_FOR_RULES & set(folder): raise ValueError(f"{folder} holds a character that a permission rule cannot hold")
    claude = os.environ.get("FLOW_MAP_LIVE_CLAUDE") or shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
    pattern = f"/{folder}/**"
    env = {k: v for k, v in os.environ.items() if k not in ("CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_MESSAGING_SOCKET")}
    env[GUARD] = "1"  # the hooks of this run do nothing, or each run would start more runs
    done = subprocess.run([claude, "-p", prompt, "--model", "sonnet", "--output-format", "json", "--allowedTools", f"Read({pattern})", f"Edit({pattern})"],
                          cwd=folder, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=RUN_TIMEOUT)
    if done.returncode: _log("drain.log", f"claude exited {done.returncode}: {done.stderr.strip()[:300]}")
    refused = _refused(done.stdout)
    if refused: _log("drain.log", f"claude was refused: {refused}")
    return done.returncode == 0 and not refused


def _refused(output):
    """What the run was not allowed to do. A refused edit still ends with exit code 0, so the exit code alone says nothing."""
    try: denials = json.loads(output).get("permission_denials") or []
    except ValueError: return ""
    return ", ".join(sorted({f"{d.get('tool_name')} {(d.get('tool_input') or {}).get('file_path', '')}" for d in denials}))


def _update(sid, entry, q, runner):
    """One update of the map of a session. Returns a dict of the fields of the registry entry that changed."""
    folder = entry["folder"]
    delta, offset = condense(q.get("transcript") or entry.get("transcript", ""), entry.get("offset", 0))
    done = {"done_seq": q["seq"], "offset": offset, "failures": 0, "retry_at": 0}
    if not delta: return done
    path, delta_path = os.path.join(folder, "pieces.json"), os.path.join(folder, "live-delta.md")
    before = _text(path)
    pins, problems = _items(json.loads(before)), ""
    try:
        with open(delta_path, "w", encoding="utf-8") as f: f.write(delta)
        for attempt in range(2):  # a refused edit gets one more run that is told why
            if not runner(_prompt(folder, problems), folder): break
            source = _restore_pins(json.loads(_text(path)), pins)
            with open(path, "w", encoding="utf-8") as f: json.dump(source, f, ensure_ascii=False, indent=1)
            found = pieces.problems(folder)
            if not found:
                with _silent(): pieces.build(folder, accept=False)
                return {**done, "title": source.get("title", entry.get("title"))}
            problems = "\n".join(found)
        with open(path, "w", encoding="utf-8") as f: f.write(before)  # a failed update leaves the map as it was
        _log("drain.log", f"{sid[:8]}: update failed. {problems[:300]}")
    finally:
        with contextlib.suppress(OSError): os.remove(delta_path)
    failures = entry.get("failures", 0) + 1
    if failures >= MAX_FAILURES: return done  # that part of the transcript is given up
    return {"failures": failures, "retry_at": time.time() + max(IDLE_SECONDS, 30)}


def _due(entry, q, now):
    if q.get("seq", 0) <= entry.get("done_seq", 0) or now < entry.get("retry_at", 0): return False
    return q.get("final") or now - q.get("last", now) >= IDLE_SECONDS or q["seq"] - entry.get("done_seq", 0) >= TURNS_BEFORE_RUN


def drain_once(runner=run_claude, now=None):
    """Updates every session that is due. Returns (updated how many, whether some session is still waiting for its time)."""
    now, updated, waiting = now or time.time(), 0, False
    for sid, entry in list(_read(registry_path(), {}).items()):
        q = _read(queue_path(sid), {})
        if q.get("seq", 0) <= entry.get("done_seq", 0): continue
        if not _due(entry, q, now):
            waiting = True  # its time will come: by being quiet, by a retry, or by the end of the session
            continue
        try: change = _update(sid, entry, q, runner)
        except Exception as error:  # one broken session must not stop the others
            _log("drain.log", f"{sid[:8]}: {type(error).__name__}: {error}")
            change = {"failures": entry.get("failures", 0) + 1, "retry_at": now + max(IDLE_SECONDS, 30)}
            if change["failures"] >= MAX_FAILURES: change = {"done_seq": q["seq"], "failures": 0, "retry_at": 0}
        with _locked():
            registry = _read(registry_path(), {})
            if sid in registry:
                registry[sid].update(change)
                _write_json_atomic(registry_path(), registry)
        updated += 1
    return updated, waiting


def drain(base=None, runner=run_claude, sleep=time.sleep):
    """The detached process: one at a time. Leaves when no session is waiting."""
    os.makedirs(os.path.join(data_dir(), "live"), exist_ok=True)
    with open(os.path.join(data_dir(), "live", "drain.lock"), "a") as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: return 0
        while True:
            try: _, waiting = drain_once(runner)
            except Exception as error:
                _log("drain.log", f"{type(error).__name__}: {error}")
                return 0
            if not waiting: return 0
            sleep(POLL_SECONDS)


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
