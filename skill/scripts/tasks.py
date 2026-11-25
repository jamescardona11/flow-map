"""The task ledger of a live session map: the task list of the session, read by code from its transcript.

A Claude Code session that keeps a task list writes every change of it in its transcript: a `TaskCreate` call (whose result gives the task its
number) and `TaskUpdate` calls (a new status, a new subject, or `deleted`). This module follows those calls and keeps the list in `tasks.json`
of the map folder, with the place of the transcript it read up to, so no model decides what is pending and what is done.
The ledger starts at the beginning of the transcript, whatever part of it the map itself began from. A session with no task list has no ledger.
"""
import json, os, re

LEDGER = "tasks.json"
CHUNK_BYTES = 4_000_000  # a transcript is read in pieces: one of them can weigh hundreds of megabytes
MARKS = (b"TaskCreate", b"TaskUpdate", b"Task #")  # a line with none of these is not parsed
CREATED = re.compile(r"Task #(\d+) created")
TEXT_MAX = 200  # the limit of a text of a session map (live-session.md)
OPEN_SHOWN = 15
DONE_SHOWN = 5
TITLE = "Tareas ("  # the section of the node `session` that this module owns starts like this


def _blocks(record):
    content = (record.get("message") or {}).get("content")
    return [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []


def _result_text(block):
    content = block.get("content")
    return content if isinstance(content, str) else " ".join(b.get("text", "") for b in content or [] if isinstance(b, dict))


def _apply(state, record):
    """One line of the transcript on the ledger. A call made inside a subagent is not of the session."""
    if record.get("isSidechain"): return
    tasks, waiting = state["tasks"], state["pending"]
    for block in _blocks(record):
        call = block.get("input") if block.get("type") == "tool_use" and isinstance(block.get("input"), dict) else None
        if call is not None and block.get("name") == "TaskCreate":
            waiting[block.get("id")] = str(call.get("subject", ""))  # the number comes with the result
        elif call is not None and block.get("name") == "TaskUpdate":
            task = next((t for t in tasks if t["id"] == str(call.get("taskId"))), None)
            if task is None: continue
            if call.get("status") == "deleted": tasks.remove(task)
            else: task.update({k: str(call[k]) for k in ("status", "subject") if call.get(k)})
        elif block.get("type") == "tool_result" and block.get("tool_use_id") in waiting:
            subject, made = waiting.pop(block["tool_use_id"]), CREATED.search(_result_text(block))
            if not made: continue
            if any(t["id"] == made.group(1) for t in tasks): tasks.clear()  # numbers never repeat in one list: the session began a new one
            tasks.append({"id": made.group(1), "subject": subject, "status": "pending"})


def advance(folder, transcript):
    """Reads what is new in the transcript and returns the task list as it is now: `[{id, subject, status}]`, in the order the tasks were made."""
    path = os.path.join(folder, LEDGER)
    try:
        with open(path, encoding="utf-8") as f: state = json.load(f)
    except (OSError, ValueError): state = {"offset": 0, "pending": {}, "tasks": []}
    start = state["offset"]
    try:
        with open(transcript, "rb") as f:
            end = os.fstat(f.fileno()).st_size
            while state["offset"] < end:
                f.seek(state["offset"])
                raw = f.read(CHUNK_BYTES)
                used = 0
                for line in raw.splitlines(keepends=True):
                    if not line.endswith(b"\n"): break  # the last line is still being written
                    used += len(line)
                    if not any(mark in line for mark in MARKS): continue
                    try: record = json.loads(line)
                    except ValueError: continue
                    if isinstance(record, dict): _apply(state, record)
                if used == 0 and len(raw) == CHUNK_BYTES: used = len(raw)  # one line longer than a chunk: skip it
                if used == 0: break
                state["offset"] += used
    except OSError: pass
    if state["offset"] != start:
        with open(path + ".tmp", "w", encoding="utf-8") as f: json.dump(state, f, ensure_ascii=False)
        os.replace(path + ".tmp", path)
    return state["tasks"]


def _clip(text):
    text = " ".join(text.split())
    return text if len(text) <= TEXT_MAX else text[:TEXT_MAX - 1] + "…"


def _open(tasks):
    """The tasks that are not done, the ones in progress first."""
    return [t for t in tasks if t["status"] == "in_progress"] + [t for t in tasks if t["status"] not in ("in_progress", "completed")]


def _done(tasks): return [t for t in tasks if t["status"] == "completed"]


def put_section(source, tasks):
    """Writes the task list as the last section of the node `session`, in place of the one written before: what is open, then the last tasks
    that were done. With no task the section is taken out. The run cannot change this section: the update writes it again after the run."""
    node = next((n for n in source.get("nodes", []) if isinstance(n, dict) and n.get("id") == "session"), None)
    if node is None or not (tasks or "sections" in node): return
    sections = [s for s in node.get("sections") or [] if not (isinstance(s, dict) and str(s.get("title", "")).startswith(TITLE))]
    if tasks:
        waiting, done = _open(tasks), _done(tasks)
        items = [_clip(("En curso: " if t["status"] == "in_progress" else "") + t["subject"]) for t in waiting[:OPEN_SHOWN]]
        if len(waiting) > OPEN_SHOWN: items.append(f"… y {len(waiting) - OPEN_SHOWN} abiertas más")
        items += [_clip("✓ " + t["subject"]) for t in reversed(done[-DONE_SHOWN:])]
        sections.append({"title": f"{TITLE}{len(done)} de {len(tasks)} hechas)", "items": items})
    node["sections"] = sections


def prompt_block(tasks):
    """What the run is told about the task list, or "" when the session has none."""
    if not tasks: return ""
    lines = [f"- done: {_clip(t['subject'])}" for t in _done(tasks)[-DONE_SHOWN * 2:]] + [f"- open: {_clip(t['subject'])}" for t in _open(tasks)[:OPEN_SHOWN]]
    return "\n".join([
        "Task list of the session (read by code from its transcript; the last tasks done and the open ones). The section of the node `session` whose "
        f"title starts with «{TITLE}» is written by code from this list: do not edit it and do not repeat a task in another section. When a done task "
        "closes a risk or finishes a decision, set `status` `done` on it; when it closes an item of the open section, take that item out.", *lines])
