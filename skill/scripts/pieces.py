"""A map of pieces: the boxes of a system (services, stores, clients) and what joins them, with the layers that explain it.

`pieces.json`, in the map folder, is what a person or an agent edits. `flowmap.py pieces <folder>` checks it, reads the code each
piece points at, writes the detail page of each piece, and updates `map.json` (pieces, arrows, and the layers: walkthroughs,
cards, glossary, decisions, risks, changes). Captures and diagrams stay ordinary screens of the map; a piece names them in `media`.
"""
import datetime, hashlib, html, json, os, re, struct, tempfile, zlib

import flowmap

# What the page of each type of piece must have: its parts, in the order of the lines of «What this page has», each with the words the page uses for it.
# The only place that knows what a type needs; `check` and `page` both read it. A part is present when the source gives it: summary, facts, code, model (`entities`), table (`table`, of a rule), or (sequence) a story step that names the piece.
TYPES = {
    "service": {"summary": "summary", "facts": "facts", "code": "code", "sequence": "sequence"},
    "database": {"summary": "summary", "facts": "what it stores", "model": "data model", "code": "code"},
    "external": {"summary": "summary", "facts": "facts"},
    "actor": {"summary": "summary", "sequence": "sequence"},
    "note": {"summary": "summary"},
    "rule": {"summary": "summary", "facts": "facts", "code": "code", "table": "decision table"},
}
PARTS = {part for parts in TYPES.values() for part in parts}
# The icons a piece may choose with `icon` (what it is, beyond its type: a gate, a scheduler, an agent). The names are those of Material Symbols; the app draws them and falls back to the icon of the type of a
# piece that names none. The list is part of the contract between the skill and the app (ADR 0001): a name that is not here is refused, so a map never asks for a drawing the app does not have.
ICONS = ("api", "hub", "route", "schedule", "sync", "bolt", "play_circle", "code", "smart_toy", "psychology", "shield", "key", "fact_check", "monitoring", "search", "visibility", "web", "mail", "list", "folder", "description", "settings",
         "person", "computer", "database", "cloud", "sticky_note_2", "balance")
EDGE_KINDS = {"call", "write", "read", "event", "ref"}
MEDIA_KINDS = {"screen", "diagram"}
SEVERITY = ["high", "medium", "low"]
# how sure a statement is: checked against the code in this session, read in the code or a document earlier, or deduced
EVIDENCE = {"verified": "checked against the code", "read": "read earlier, not checked again", "deduced": "deduced, not checked"}
# the life of an item of `nodes`, `decisions` and `risks`: no `status` is `active`; only a decision is `replaced`
STATUSES = ("active", "done", "outdated")
LIFE_MARK = {"done": "done", "outdated": "outdated"}
# the rules of the walkthrough that is the story: at most STORY_STEPS steps, and no condition word, as a whole word, in the title of a step
STORY_STEPS = 12
CONDITION_WORDS = ("if", "unless", "otherwise", "else", "si", "a menos que", "en caso de")
CONDITION = re.compile(r"(?<!\w)(" + "|".join(r"\s+".join(word.split()) for word in CONDITION_WORDS) + r")(?!\w)", re.IGNORECASE)
CSS = """body{margin:0;font:15px/1.55 system-ui,sans-serif;background:#0b0d10;color:#eef1f4}.c{padding:26px 30px;max-width:900px}
small{font:600 12px system-ui;letter-spacing:.08em;text-transform:uppercase;color:#8cc4ee}h1{font:600 26px ui-monospace,Menlo,monospace;margin:6px 0 6px}
h2{font-size:13px;letter-spacing:.07em;text-transform:uppercase;margin:28px 0 8px;color:#8a95a3}p{margin:0 0 12px}.lead{font-size:17px;color:#cfd6de}
table{border-collapse:collapse;width:100%;font-size:14px}td{padding:6px 10px 6px 0;border-bottom:1px solid #1d242d;vertical-align:top}td:first-child{color:#8a95a3;white-space:nowrap;width:1%}
pre{font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#141a21;border-radius:8px;padding:12px;overflow:auto;color:#cfe3f5;margin:6px 0 4px}
code{font:12.5px ui-monospace,Menlo,monospace;background:#141a21;padding:2px 6px;border-radius:5px}.path{color:#8a95a3;font-size:12.5px}
.b{display:inline-block;font:600 11px system-ui;border-radius:999px;padding:1px 9px;margin-left:8px}.stale{background:#4a3410;color:#f0c060}
.sev-high{background:#4a1d1d;color:#ff9c9c}.sev-medium{background:#4a3410;color:#f0c060}.sev-low{background:#1f2a36;color:#9fb6cc}.ev{background:#1a2028;color:#8a95a3;font-weight:500}.d.r-high{border-color:#b04a4a}.d.r-medium{border-color:#a8791f}.warn{color:#f0c060!important}.d{border-left:3px solid #2a3340;padding:2px 0 2px 14px;margin:0 0 16px}.d b{display:block;margin-bottom:4px}.d span{color:#8a95a3}.d.done{text-decoration:line-through;color:#8a95a3}.d.outdated{opacity:.55}
.uml{margin:0 0 20px}.uml .t{font-weight:600;margin:0 0 2px}.uml .k{font:600 11px system-ui;letter-spacing:.06em;text-transform:uppercase;color:#8cc4ee;margin-left:8px}.uml .cap{color:#8a95a3;font-size:13px;margin:0 0 6px}.uml .box{overflow:auto;background:#10161c;border:1px solid #1d242d;border-radius:8px;padding:12px}.uml svg{max-width:100%;height:auto}
abbr{text-decoration:underline dotted #5b6675;cursor:help}li{margin:5px 0}ul{margin:0;padding-left:20px}.q{color:#cfd6de}.q i{color:#8a95a3;font-style:normal}.parts{list-style:none;padding:0}
.dt th{text-align:left;font:600 12px system-ui;letter-spacing:.06em;text-transform:uppercase;color:#8a95a3;padding:0 10px 6px 0;border-bottom:1px solid #2a3340}.dt td:first-child{color:inherit;white-space:normal;width:auto}.dt .b{margin-left:0;white-space:nowrap}"""

# What a page with UML diagrams adds: a click on a diagram opens a copy of it in an overlay that fits the window, with buttons to zoom.
# It is the page's own script (the CSP of the server allows inline ones only), so the page stays self-contained.
ZOOM_CSS = """.uml .box{cursor:zoom-in}#zoom{position:fixed;inset:0;z-index:10;display:flex;background:rgba(5,7,9,.92)}#zoom[hidden]{display:none}
#zoom .bar{position:absolute;top:8px;right:16px;display:flex;gap:6px}#zoom button{font:600 13px system-ui;background:#1a2028;color:#eef1f4;border:1px solid #2a3340;border-radius:6px;padding:5px 12px;cursor:pointer}
#zoom .stage{position:absolute;inset:48px 16px 16px;overflow:auto;display:flex;background:#10161c;border-radius:8px}#zoom svg{flex:none;margin:auto}"""
ZOOM_HTML = """<div id='zoom' role='dialog' aria-modal='true' aria-label='Enlarged diagram' hidden><div class='bar'><button data-act='in'>Zoom in</button><button data-act='out'>Zoom out</button><button data-act='reset'>Reset</button><button data-act='close'>Close</button></div><div class='stage'></div></div>
<script>
(function () {
  var dialog = document.getElementById('zoom'), stage = dialog.querySelector('.stage'), source = null, level = 1;
  // The copy is as wide as the stage lets it be (the fit) times the zoom level; its aspect is the one of the diagram on the page.
  function size() {
    var r = source.getBoundingClientRect(), fit = Math.min(stage.clientWidth, stage.clientHeight * r.width / r.height), svg = stage.firstChild;
    svg.style.width = fit * level + 'px';
    svg.style.height = fit * level * r.height / r.width + 'px';
  }
  function zoom(factor) { level = Math.min(8, Math.max(0.25, level * factor)); size(); }
  function close() { dialog.hidden = true; stage.replaceChildren(); }
  function open(svg) {
    var holder = document.createElement('div');
    // the copy gets its own id, and the references to it, so two elements of the page never share one
    holder.innerHTML = svg.id ? svg.outerHTML.split(svg.id).join(svg.id + '-zoom') : svg.outerHTML;
    var copy = holder.firstElementChild;
    ['style', 'width', 'height'].forEach(function (a) { copy.removeAttribute(a); });
    source = svg; level = 1;
    stage.replaceChildren(copy);
    dialog.hidden = false;
    size();
    dialog.querySelector('[data-act=close]').focus();
  }
  var acts = { 'in': function () { zoom(1.25); }, out: function () { zoom(0.8); }, reset: function () { level = 1; size(); }, close: close };
  dialog.addEventListener('click', function (e) {
    var act = e.target.dataset && e.target.dataset.act;
    if (act) acts[act](); else if (e.target === dialog || e.target === stage) close();
  });
  document.addEventListener('click', function (e) {
    var box = dialog.hidden && e.target.closest('.uml .box'), svg = box && box.querySelector('svg');
    if (svg) open(svg);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !dialog.hidden) close(); });
})();
</script>"""


# The sequence of a page can be played: Back, Next and Play go step by step, the arrow of the step is lit and a dot goes along it, and what travels is written over it.
# It is the page's own script, like the zoom, so the page stays self-contained; with no `prefers-reduced-motion` check the dot would move for everyone, so it is left out there.
REPLAY_CSS = """.replay{display:flex;gap:8px;align-items:center;margin:8px 0 0;flex-wrap:wrap}.replay button{font:600 12px system-ui;background:#1a2028;color:#eef1f4;border:1px solid #2a3340;border-radius:999px;padding:4px 12px;cursor:pointer}
.replay button:disabled{opacity:.4;cursor:default}.uml .now{font:12.5px ui-monospace,Menlo,monospace;color:#8a95a3}.uml .now b{color:#e0a63a;font-weight:600}"""
REPLAY_JS = """<script>
(function () {
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches, NS = 'http://www.w3.org/2000/svg';
  document.querySelectorAll('.uml').forEach(function (box) {
    var svg = box.querySelector('svg[data-sequence]'), arrows = svg ? [].slice.call(svg.querySelectorAll('g[data-arrow]')) : [];
    if (!arrows.length) return;
    var at = -1, timer = 0, dyn = document.createElementNS(NS, 'g'), bar = document.createElement('div'), now = document.createElement('span');
    svg.appendChild(dyn); bar.className = 'replay'; now.className = 'now';
    function button(text, run) { var b = document.createElement('button'); b.textContent = text; b.onclick = run; bar.appendChild(b); return b; }
    var back = button('Back', function () { stop(); go(at < 0 ? arrows.length - 1 : at - 1); }), next = button('Next', function () { stop(); go(at + 1); }), play = button('Play', function () { timer ? stop() : start(); });
    bar.appendChild(now); box.appendChild(bar);
    function stop() { clearInterval(timer); timer = 0; play.textContent = 'Play'; }
    function start() { play.textContent = 'Pause'; go(at + 1); timer = setInterval(function () { go(at + 1); }, 1800); }
    function go(k) {
      at = k >= arrows.length || k < 0 ? -1 : k;
      dyn.replaceChildren();
      arrows.forEach(function (g, i) { g.style.opacity = at < 0 || i <= at ? 1 : 0.25; g.style.filter = at === i ? 'drop-shadow(0 0 3px #7cc4ff)' : ''; g.querySelectorAll('path').forEach(function (p) { p.setAttribute('stroke', at === i ? '#7cc4ff' : '#c9d3dc'); if (p.getAttribute('fill') !== 'none') p.setAttribute('fill', at === i ? '#7cc4ff' : '#c9d3dc'); }); });
      next.textContent = at === arrows.length - 1 ? 'Restart' : 'Next';
      if (at < 0) { now.textContent = 'All steps shown'; return; }
      var g = arrows[at], line = g.querySelector('path'), box2 = line.getBBox(), y = Number(g.dataset.y), travels = g.dataset.travels;
      now.replaceChildren('Step ' + g.dataset.arrow);
      if (travels) { var strong = document.createElement('b'); strong.textContent = travels; now.append(' \u00b7 ', strong, ' travels'); }
      if (travels) { var t = document.createElementNS(NS, 'text'); t.setAttribute('x', box2.x + box2.width / 2); t.setAttribute('y', y + 18); t.setAttribute('text-anchor', 'middle'); t.setAttribute('fill', '#e0a63a'); t.setAttribute('font-size', '12'); t.setAttribute('font-weight', '600'); t.setAttribute('stroke', '#10161c'); t.setAttribute('stroke-width', '4'); t.setAttribute('paint-order', 'stroke'); t.textContent = '\u21e2 ' + travels; dyn.appendChild(t); }
      if (!still) {
        var dot = document.createElementNS(NS, 'circle'), m = document.createElementNS(NS, 'animateMotion'), x1 = Number(g.querySelector('circle').getAttribute('cx')), end = box2.x + box2.width, from = box2.x;
        dot.setAttribute('r', '5'); dot.setAttribute('fill', '#e0a63a');
        var rightwards = x1 <= box2.x + 12; m.setAttribute('dur', '1.4s'); m.setAttribute('repeatCount', 'indefinite');
        m.setAttribute('path', rightwards ? 'M' + from + ' ' + y + 'H' + end : 'M' + end + ' ' + y + 'H' + from);
        dot.appendChild(m); dyn.appendChild(dot);
      }
    }
    go(-1);
  });
})();
</script>"""


# The states of a page can be played too: it starts at the first state; the transitions that leave the state it is in are offered as buttons, with their trigger, and a click moves there.
STATES_JS = """<script>
(function () {
  document.querySelectorAll('.uml').forEach(function (box) {
    var svg = box.querySelector('svg[data-states]');
    if (!svg) return;
    var states = [].slice.call(svg.querySelectorAll('g[data-state]')), moves = [].slice.call(svg.querySelectorAll('g[data-transition]'));
    if (!states.length) return;
    var start = (svg.querySelector('g[data-state][data-start]') || states[0]).dataset.state, at = start, last = null, bar = document.createElement('div'), now = document.createElement('div');
    bar.className = 'replay states'; now.className = 'now';
    box.appendChild(bar); box.appendChild(now);
    function paint() {
      states.forEach(function (g) { var on = g.dataset.state === at; g.style.filter = on ? 'drop-shadow(0 0 4px #7cc4ff)' : ''; g.style.opacity = on ? 1 : 0.75; g.querySelectorAll('rect').forEach(function (r) { if (!r.dataset.stroke) r.dataset.stroke = r.getAttribute('stroke') || '#c9d3dc'; r.setAttribute('stroke', on ? '#7cc4ff' : r.dataset.stroke); r.setAttribute('stroke-width', on ? 2.4 : 1.2); }); });
      moves.forEach(function (g) { var can = g.dataset.from === at, was = g === last; g.style.opacity = can || was ? 1 : 0.3; g.querySelectorAll('[data-line]').forEach(function (p) { p.setAttribute('stroke', was ? '#e0a63a' : can ? '#7cc4ff' : '#c9d3dc'); p.setAttribute('stroke-width', was || can ? 2.4 : 1.7); }); });
      bar.replaceChildren();
      moves.filter(function (g) { return g.dataset.from === at; }).forEach(function (g) {
        var b = document.createElement('button'); b.textContent = (g.textContent.replace(/\\s+/g, ' ').trim() || 'go') + ' \u2192 ' + g.dataset.to;
        b.onclick = function () { last = g; at = g.dataset.to; paint(); };
        bar.appendChild(b);
      });
      var reset = document.createElement('button'); reset.textContent = 'Restart'; reset.onclick = function () { at = start; last = null; paint(); }; bar.appendChild(reset);
      now.textContent = last ? 'In ' + at + ' (from ' + last.dataset.from + ')' : 'In ' + at + ', the first state';
    }
    paint();
  });
})();
</script>"""


def _read_json(path):
    with open(path, encoding="utf-8") as f: return json.load(f)


def _write_json(path, data, indent):
    flowmap.write_atomic(path, json.dumps(data, ensure_ascii=False, indent=indent))


def _write_text(path, text):
    flowmap.write_atomic(path, text)


def _blank_png(path):
    """A piece has no capture: its screen gets a small dark image, which the app never shows."""
    row = b"\x00" + b"\x0b\x0d\x10" * 16
    def chunk(kind, data): return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    with open(path, "wb") as f: f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 16, 16, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(row * 16)) + chunk(b"IEND", b""))


def load(folder):
    path = os.path.join(folder, "pieces.json")
    if not os.path.exists(path): raise flowmap.FlowMapError(f"{path} does not exist: a map of pieces is written there")
    return _read_json(path)


def scaffold(folder, title, repo):
    """Starts a map of pieces: the map folder and a `pieces.json` with one piece of each list, to be replaced with the real ones."""
    path = os.path.join(folder, "pieces.json")
    if os.path.exists(path): raise flowmap.FlowMapError(f"{path} already exists")
    if not os.path.exists(os.path.join(folder, "map.json")): flowmap.init(folder, title, "web")
    start = {"title": title, "repo": os.path.abspath(repo) if repo else "", "nodes": [
        {"id": "client", "view": "System", "type": "actor", "title": "Client", "lines": ["who starts"], "summary": "Replace: who uses the system and how."},
        {"id": "service", "view": "System", "type": "service", "title": "Service", "lines": ["what it does"], "summary": "Replace: what this piece does, in one or two sentences.", "highlight": True},
        {"id": "store", "view": "System", "type": "database", "title": "Store", "lines": ["what it keeps"], "summary": "Replace: what is kept here and who may touch it."}],
        "edges": [{"from": "client", "to": "service", "label": "asks", "kind": "call", "highlight": True}, {"from": "service", "to": "store", "label": "writes", "kind": "write"}],
        "walkthroughs": [{"id": "main-case", "title": "The one case", "steps": [
            {"piece": "service", "from": "client", "title": "1 · Client asks the service", "note": "Replace: what the client sends and what the service does with it.", "no_code": "Replace: point this step at its code, or say why it has none."},
            {"piece": "store", "from": "service", "title": "2 · Service writes to the store", "note": "Replace: what is written and when.", "no_code": "Replace: point this step at its code, or say why it has none."}]}],
        "story": {"flow": "main-case", "claim": "Replace: the one sentence this map proves."},
        "cards": [], "risks": [], "decisions": [], "glossary": []}
    _write_json(path, start, 1)
    build(folder, accept=False)


PAYLOAD_CHARS = 1200
DEFAULT_VIEW = "Sistema"


def with_traces(folder, arch):
    """A trace is a walkthrough read from a capture: each event of the file that a rule names becomes a step with what travelled.

    The file is a list of `{"at": ms, "name": ..., "data": ...}`, in the map folder. A rule is `{"match": regex on the name,
    "piece", "from"?, "title"?, "note"?}`; the first rule that matches wins and an event with no rule is left out.
    """
    tours = []
    for t in arch.get("traces", []):
        try:
            tours.append(_trace(folder, t))
        except (KeyError, TypeError, ValueError, re.error) as error:  # a wrong rule or event is a problem to report, not a crash
            raise flowmap.FlowMapError(f"trace {t.get('id')}: {type(error).__name__}: {error}") from error
    return {**arch, "walkthroughs": arch.get("walkthroughs", []) + tours}


def _trace(folder, t):
    path = os.path.realpath(os.path.join(folder, t["file"]))
    if not path.startswith(os.path.realpath(folder) + os.sep): raise flowmap.FlowMapError(f"trace {t['id']}: {t['file']} must be a file inside the map folder")
    if not os.path.exists(path): raise flowmap.FlowMapError(f"trace {t['id']}: {path} does not exist")
    events, steps = sorted(_read_json(path), key=lambda e: e["at"]), []
    for e in events:
        rule = next((r for r in t["rules"] if re.search(r["match"], e["name"])), None)
        if not rule: continue
        data = e.get("data", "")
        text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=1)
        steps.append({"piece": rule["piece"], **({"from": rule["from"]} if rule.get("from") else {}), "title": f"{len(steps) + 1} · {rule.get('title', e['name'])}",
                      "note": rule.get("note", ""), "event": e["name"], "at": e["at"],
                      "payload": text[:PAYLOAD_CHARS] + (" …" if len(text) > PAYLOAD_CHARS else "")})
    if not steps: raise flowmap.FlowMapError(f"trace {t['id']}: no event of {t['file']} matches a rule")
    for st in steps[::-1]: st["at"] -= steps[0]["at"]  # time since the first step
    return {"id": t["id"], "title": t["title"], "real": True, "events": len(events), "steps": steps}


def problems(folder):
    try:
        full = with_traces(folder, load(folder))
        return check(full, flowmap._load(folder)) + step_code_problems(full)
    except (KeyError, TypeError, AttributeError, ValueError) as error:  # a shape `check` does not name: still a problem to read, not a traceback
        return [f"pieces.json is malformed: {type(error).__name__}: {error}"]


def _is_text(value):
    return isinstance(value, str) and bool(value)


def _one_of(value, allowed):
    """A text that is one of `allowed`. A list or an object is not, and must not reach the set: it cannot be looked up there."""
    return isinstance(value, str) and value in allowed


def _today():
    return datetime.date.today()


def _is_past_date(value):
    """A real calendar date written YYYY-MM-DD, today or earlier."""
    if not (isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)): return False
    try: return datetime.date.fromisoformat(value) <= _today()
    except ValueError: return False


def _check_life(label, item, allowed, bad):
    status = item.get("status", "active")
    if not (isinstance(status, str) and status in allowed): bad.append(f"{label}: status must be one of {list(allowed)}")
    if "confirmed" in item and not _is_past_date(item["confirmed"]): bad.append(f"{label}: confirmed must be a real date YYYY-MM-DD that is not in the future")


def _anchor_problem(a):
    """Why `a` is not a code anchor `{path, pattern}` (a piece's or a step's), or None."""
    if not (isinstance(a, dict) and isinstance(a.get("path"), str) and isinstance(a.get("pattern"), str)): return "a code anchor needs a path and a pattern (text)"
    try: re.compile(a["pattern"])
    except re.error: return f"the pattern {a['pattern']!r} of a code anchor is not a valid regular expression"


def _items(owner, name, label, bad, required=False):
    """The list at `owner[name]`. A value that is not a list is a problem and counts as an empty list."""
    value = owner.get(name, None if required else [])
    if isinstance(value, list): return value
    bad.append(f"{label}: {name} must be a list")
    return []


def _entity_problems(piece_id, entities):
    """Why `entities` is not a list of `{name, fields: [text]}`, one line for each entity that is wrong; an entity with no usable name is named by its place."""
    if not isinstance(entities, list): return [f"{piece_id}: entities must be a list of {{name, fields}}"]
    bad = []
    for i, e in enumerate(entities, 1):
        name = e.get("name") if isinstance(e, dict) else None
        label = f"{piece_id}: entity {name!r}" if _is_text(name) else f"{piece_id}: entity {i}"
        if not _is_text(name): bad.append(f"{label}: needs a name (text)")
        elif not (isinstance(e.get("fields"), list) and all(_is_text(f) for f in e["fields"])): bad.append(f"{label}: fields must be a list of texts")
    return bad


def _life_cycle_problems(piece_id, n):
    """Why the `states` (a list of names) and `transitions` (a list of `{from, to, on}`) of piece `n` are malformed, one line for each fault; a state with no name is named by its place."""
    bad, names = [], []
    states, transitions = n.get("states", []), n.get("transitions", [])
    if not isinstance(states, list): bad.append(f"{piece_id}: states must be a list of names (text)"); states = []
    for i, s in enumerate(states, 1):
        if not (_is_text(s) and s.strip()): bad.append(f"{piece_id}: state {i}: needs a name (text)")
        elif s in names: bad.append(f"{piece_id}: state {s!r} is listed twice")
        else: names.append(s)
    if not isinstance(transitions, list): return bad + [f"{piece_id}: transitions must be a list of {{from, to, on}}"]
    for i, t in enumerate(transitions, 1):
        if not isinstance(t, dict): bad.append(f"{piece_id}: transition {i}: must be an object {{from, to, on}}"); continue
        for end in ("from", "to"):
            if not _one_of(t.get(end), names): bad.append(f"{piece_id}: transition {i}: {end!r} names {t.get(end)!r}, which is not a state")
        if not (_is_text(t.get("on")) and t["on"].strip()): bad.append(f"{piece_id}: transition {i}: needs a trigger (text) in 'on'")
    return bad


def _table_problems(piece_id, table):
    """Why `table` is not `{question, cases: [{when, result, note?, evidence?}]}`, one line for each fault; a case is named by its place (`case 2`)."""
    if not isinstance(table, dict): return [f"{piece_id}: table must be an object {{question, cases}}"]
    bad = [] if _is_text(table.get("question")) else [f"{piece_id}: table needs a question (text)"]
    cases = table.get("cases")
    if not (isinstance(cases, list) and cases): return bad + [f"{piece_id}: table needs cases, a list of {{when, result}} with at least one"]
    for i, c in enumerate(cases, 1):
        if not isinstance(c, dict): bad.append(f"{piece_id}: case {i}: must be an object {{when, result}}"); continue
        bad += [f"{piece_id}: case {i}: needs a {field} (text)" for field in ("when", "result") if not _is_text(c.get(field))]
        if "note" in c and not _is_text(c["note"]): bad.append(f"{piece_id}: case {i}: note must be a text")
        if "evidence" in c and not _one_of(c["evidence"], EVIDENCE): bad.append(f"{piece_id}: case {i}: evidence must be one of {sorted(EVIDENCE)}")
    return bad


def _arrows(piece_id, steps):
    """The steps of a flow that name `piece_id` with an arrow, as (number in the flow, step): `from` is set, it is not the piece itself, and one end is `piece_id`."""
    return [(i, s) for i, s in enumerate(steps, 1) if s.get("from") and s["from"] != s["piece"] and piece_id in (s["from"], s["piece"])]


def _phase_problems(walkthrough_id, steps):
    """The problems of the phases of the story: a `phase` is a non-empty text, the first step has one when any step has, and a name does not come back after another began.
    A step with no phase continues the one before it."""
    bad, began, current = [], [], None
    label = f"walkthrough {walkthrough_id}"
    if steps and "phase" not in steps[0] and any("phase" in st for st in steps): bad.append(f"{label} step 1: has no phase, and a later step has one")
    for i, st in enumerate(steps, 1):
        if "phase" not in st: continue
        if not _is_text(st["phase"]): bad.append(f"{label} step {i}: phase must be a short text")
        elif st["phase"] != current:
            if st["phase"] in began: bad.append(f"{label} step {i}: phase {st['phase']!r} comes back after another phase began")
            began.append(st["phase"])
            current = st["phase"]
    return bad


def check(arch, mp):
    bad = []
    node_list, edges = _items(arch, "nodes", "pieces.json", bad, required=True), _items(arch, "edges", "pieces.json", bad, required=True)
    cards, glossary_terms, tours = (_items(arch, name, "pieces.json", bad) for name in ("cards", "glossary", "walkthroughs"))
    nodes = {n["id"]: n for n in node_list}
    screens = {s["id"] for s in mp["screens"]}
    if len(nodes) != len(node_list): bad.append("two nodes share an id")
    views = {n.get("view", DEFAULT_VIEW) for n in node_list}
    if views and not views - {n.get("opens") for n in node_list}: bad.append("every view is the inside of a piece: one view must be the top of the map")
    tour_ids = [t["id"] for t in tours]
    if len(set(tour_ids)) != len(tour_ids): bad.append("two walkthroughs or traces share an id")
    for n in node_list:
        if not flowmap.ID_PATTERN.match(n["id"]): bad.append(f"{n['id']}: an id is lowercase letters, digits and hyphens")
        if not _one_of(n.get("type"), TYPES): bad.append(f"{n['id']}: type must be one of {sorted(TYPES)}")
        if "icon" in n and not _one_of(n["icon"], ICONS): bad.append(f"{n['id']}: icon must be one of {list(ICONS)}")
        _check_life(n["id"], n, STATUSES, bad)
        if "no_diagram" in n and not _is_text(n["no_diagram"]): bad.append(f"{n['id']}: no_diagram must be a short text")
        if not _is_text(n.get("title")): bad.append(f"{n['id']}: needs a title (text)")
        if not n.get("summary"): bad.append(f"{n['id']}: needs a summary (one or two sentences)")
        if len(_items(n, "lines", n["id"], bad)) > 2: bad.append(f"{n['id']}: at most 2 lines on the card")
        for a in _items(n, "code", n["id"], bad):
            if why := _anchor_problem(a): bad.append(f"{n['id']}: {why}")
        for f in _items(n, "facts", n["id"], bad):
            if not (isinstance(f, dict) and "k" in f and "v" in f): bad.append(f"{n['id']}: a fact needs k and v")
        if "entities" in n: bad += _entity_problems(n["id"], n["entities"])
        if "states" in n or "transitions" in n: bad += _life_cycle_problems(n["id"], n)
        if "table" in n: bad += _table_problems(n["id"], n["table"])
        if n.get("opens") and (n["opens"] == n.get("view", DEFAULT_VIEW) or n["opens"] not in views): bad.append(f"{n['id']}: opens {n['opens']!r}, which must be another view with pieces")
        if any("|" in t for t in _items(n, "tags", n["id"], bad)): bad.append(f"{n['id']}: a tag cannot hold the character |")
        for part in _items(n, "deduced", n["id"], bad):
            if not _one_of(part, PARTS): bad.append(f"{n['id']}: deduced names {part!r}, which is not a part of a page; the parts are {sorted(PARTS)}")
            elif _one_of(n.get("type"), TYPES) and part not in TYPES[n["type"]]: bad.append(f"{n['id']}: deduced names {part!r}, which a {n['type']} page does not need")
        for m in _items(n, "media", n["id"], bad):
            if not isinstance(m, dict) or m.get("kind") not in MEDIA_KINDS or m.get("ref") not in screens: bad.append(f"{n['id']}: media {m} is not a capture or diagram of this map")
    pairs = set()
    for e in edges:
        if e["from"] not in nodes or e["to"] not in nodes: bad.append(f"edge {e['from']} → {e['to']}: both ends must be nodes")
        if e.get("kind", "call") not in EDGE_KINDS: bad.append(f"edge {e['from']} → {e['to']}: kind must be one of {sorted(EDGE_KINDS)}")
        pairs.add((e["from"], e["to"]))
    story = arch.get("story")
    story_flow = story.get("flow") if isinstance(story, dict) else None  # a flow that is unknown or a trace is refused below, and judged by nothing here
    declared = {t["id"] for t in tours if not t.get("real")}  # a trace is a capture, not a flow somebody wrote
    story_steps = None
    for t in tours:
        is_story = _one_of(story_flow, declared) and t["id"] == story_flow and not t.get("real")
        steps = _items(t, "steps", f"walkthrough {t['id']}", bad, required=True)
        if is_story: story_steps = steps
        if is_story and len(steps) > STORY_STEPS: bad.append(f"walkthrough {t['id']}: the story has {len(steps)} steps; {STORY_STEPS} is the most")
        if is_story: bad += _phase_problems(t["id"], steps)
        for i, st in enumerate(steps, 1):
            if is_story:
                if "code" not in st and "no_code" not in st and not arch.get("session"): bad.append(f"walkthrough {t['id']} step {i}: no code and no reason: say why in no_code")
                if _is_text(st.get("title")) and (found := CONDITION.search(st["title"])):
                    bad.append(f"walkthrough {t['id']} step {i}: the title holds the condition \"{' '.join(found.group(1).lower().split())}\"; a story tells one case with no branches")
            if "no_code" in st and not _is_text(st["no_code"]): bad.append(f"walkthrough {t['id']} step {i}: no_code must be a short text")
            if st["piece"] not in nodes: bad.append(f"walkthrough {t['id']} step {i}: unknown piece {st['piece']}")
            if st.get("from") and (st["from"], st["piece"]) not in pairs: bad.append(f"walkthrough {t['id']} step {i}: no arrow {st['from']} → {st['piece']}")
            if st.get("screen") and st["screen"] not in screens: bad.append(f"walkthrough {t['id']} step {i}: unknown screen {st['screen']}")
            if "travels" in st and not _is_text(st["travels"]): bad.append(f"walkthrough {t['id']} step {i}: travels must be a short text")
            if "code" in st and (why := _anchor_problem(st["code"])): bad.append(f"walkthrough {t['id']} step {i}: {why}")
            if "fails" in st:
                failure = st["fails"]
                if not isinstance(failure, dict): bad.append(f"walkthrough {t['id']} step {i}: fails must be an object {{note, evidence}}")
                else:
                    if not _is_text(failure.get("note")): bad.append(f"walkthrough {t['id']} step {i}: fails needs a note (text) that says what shows the failure")
                    if not _one_of(failure.get("evidence"), EVIDENCE): bad.append(f"walkthrough {t['id']} step {i}: fails evidence must be one of {sorted(EVIDENCE)}")
    if story_steps is not None and not arch.get("session"):  # a piece of a type that needs a sequence must have one in the story, or say why not
        for n in node_list:
            if _one_of(n.get("type"), TYPES) and "sequence" in TYPES[n["type"]] and "no_diagram" not in n and not _arrows(n["id"], story_steps):
                bad.append(f"{n['id']}: no sequence: no step of the story names it with an arrow; say why in no_diagram")
    if "story" in arch:
        story = arch["story"]
        if not isinstance(story, dict): bad.append("story: must be an object {flow, claim}")
        else:
            if not _one_of(story.get("flow"), declared): bad.append(f"story: flow {story.get('flow')!r} is not the id of a walkthrough of pieces.json")
            if not _is_text(story.get("claim")): bad.append("story: needs a claim (text)")
    for c in cards:
        if c.get("piece") not in nodes: bad.append(f"card {c.get('id')}: unknown piece {c.get('piece')}")
        if not (_is_text(c.get("q")) and _is_text(c.get("a"))): bad.append(f"card {c.get('id')}: needs q and a (text)")
    for g in glossary_terms:
        if not (_is_text(g.get("term")) and _is_text(g.get("def"))): bad.append(f"glossary {g.get('id')}: needs a term and a def (text)")
    decisions, risks = _items(arch, "decisions", "pieces.json", bad), _items(arch, "risks", "pieces.json", bad)
    for kind, items in (("decisions", decisions), ("risks", risks)):
        for d in items:
            if not _is_text(d.get("title")): bad.append(f"{kind} {d['id']}: needs a title (text)")
            _check_life(f"{kind} {d['id']}", d, STATUSES + ("replaced",) if kind == "decisions" else STATUSES, bad)
            if not _one_of(d.get("evidence"), EVIDENCE): bad.append(f"{kind} {d['id']}: evidence must be one of {sorted(EVIDENCE)}")
            if not d.get("nodes"): bad.append(f"{kind} {d['id']}: name at least one piece")
            if any("|" in t for t in _items(d, "tags", f"{kind} {d['id']}", bad)): bad.append(f"{kind} {d['id']}: a tag cannot hold the character |")
            for n in _items(d, "nodes", f"{kind} {d['id']}", bad):
                if n not in nodes: bad.append(f"{kind} {d['id']}: unknown piece {n}")
    for r in risks:
        if r.get("severity") not in SEVERITY: bad.append(f"risk {r['id']}: severity must be one of {SEVERITY}")
        if not r.get("why"): bad.append(f"risk {r['id']}: say why it matters")
        if r.get("decision") and r["decision"] not in {d["id"] for d in decisions}: bad.append(f"risk {r['id']}: unknown decision {r['decision']}")
    decided = {d["id"] for d in decisions}
    for d in decisions:
        if not d.get("why"): bad.append(f"decision {d['id']}: say why it was decided")
        if d.get("status") == "replaced" and d.get("replaced_by") not in decided - {d["id"]}: bad.append(f"decision {d['id']}: replaced_by must be another decision")
    return bad

def _find_place(repo, files, path, pattern):
    """The lines of `path` under `repo` and the index of the first one that matches `pattern`: (None, None) when the file cannot be read, (lines, None) when no line matches.
    `files` keeps what was read, so a file is read once however many anchors name it."""
    if path not in files:
        try:
            with open(os.path.join(repo, path), encoding="utf-8") as f: files[path] = f.read().split("\n")
        except (OSError, UnicodeDecodeError): files[path] = None
    lines = files[path]
    if lines is None: return None, None
    return lines, next((k for k, line in enumerate(lines) if re.search(pattern, line)), None)


def step_code_problems(arch, files=None):
    """The steps whose `code` is not found under `repo`, as lines that name the walkthrough and the step. Nothing is looked for when the map says no `repo`."""
    repo, files, bad = arch.get("repo"), {} if files is None else files, []
    if not repo: return bad
    for t in arch.get("walkthroughs", []):
        for i, st in enumerate(t["steps"] if isinstance(t["steps"], list) else [], 1):  # a `steps` that is not a list is `check`'s problem
            a = st.get("code")
            if _anchor_problem(a): continue  # a step with no code, or one `check` faults for its shape
            lines, at = _find_place(repo, files, a["path"], a["pattern"])
            if lines is None: bad.append(f"walkthrough {t['id']} step {i}: code {a['path']} is not found in {repo}")
            elif at is None: bad.append(f"walkthrough {t['id']} step {i}: the pattern {a['pattern']!r} is not found in {a['path']}")
    return bad


def read_code(arch, lock, accept, files=None):
    """Finds each code anchor by its pattern, not by a line number, and says if the code under it changed since it was accepted."""
    repo, seen, out, files = arch.get("repo", ""), lock.setdefault("code", {}), {}, {} if files is None else files
    for n in arch["nodes"]:
        for a in n.get("code", []):
            key, found = f"{n['id']}#{a['path']}#{a['pattern']}", {"path": a["path"], "note": a.get("note", "")}
            lines, at = _find_place(repo, files, a["path"], a["pattern"])
            if at is None: found.update(missing=True, stale=True)
            else:
                text = "\n".join(lines[at:at + a.get("lines", 10)])
                digest = hashlib.sha1(text.encode()).hexdigest()[:12]
                if accept or key not in seen: seen[key] = digest
                found.update(line=at + 1, text=text, stale=seen[key] != digest)
            out.setdefault(n["id"], []).append(found)
    return out

def read_uml(folder, arch):
    """The SVG of each UML diagram a piece names (`uml: [{title, kind, file, caption}]`), read from the map folder. Returns (svgs, problems)."""
    svgs, bad, root = {}, [], os.path.realpath(folder)
    for n in arch["nodes"]:
        for d in n.get("uml", []):
            f = d.get("file", "") if isinstance(d, dict) else ""
            if not (isinstance(d, dict) and d.get("title") and isinstance(f, str) and f): bad.append(f"{n['id']}: a uml diagram needs a title and a file"); continue
            path = os.path.realpath(os.path.join(folder, f))
            if not f.endswith(".svg") or os.path.commonpath([root, path]) != root: bad.append(f"{n['id']}: uml file {f} must be an .svg inside the map folder"); continue
            try:
                with open(path, encoding="utf-8") as fh: text = fh.read()
            except OSError: bad.append(f"{n['id']}: uml file {f} does not exist"); continue
            if "<script" in text.lower(): bad.append(f"{n['id']}: uml file {f} holds a script"); continue
            svgs[(n["id"], f)] = text
    return svgs, bad

def read_sections(arch):
    """The problems of the `sections` a piece carries (`sections: [{title, items: [text, ...]}]`)."""
    bad = []
    for n in arch["nodes"]:
        if "sections" not in n: continue
        ok = isinstance(n["sections"], list) and all(
            isinstance(s, dict) and isinstance(s.get("title"), str) and s["title"]
            and isinstance(s.get("items"), list) and all(isinstance(i, str) for i in s["items"]) for s in n["sections"])
        if not ok: bad.append(f"{n['id']}: sections must be a list of {{title, items}} with a title and a list of texts")
    return bad

def glossary(arch):
    """Marks up a text: the first use of a glossary term carries its definition. One pass, so a definition is never marked up."""
    esc, terms = html.escape, sorted(arch.get("glossary", []), key=lambda g: -len(g["term"]))
    if not terms: return esc
    by_term = {g["term"].lower(): g for g in terms}
    words = re.compile(r"(?<!\w)(" + "|".join(re.escape(g["term"]) for g in terms) + r")(?!\w)", re.I)
    def gloss(text):
        seen, out, at = set(), [], 0
        for m in words.finditer(text):
            key = m.group(1).lower()
            if key in seen: continue
            seen.add(key)
            out.append(esc(text[at:m.start()]) + f"<abbr title=\"{esc(by_term[key]['def'])}\">{esc(m.group(1))}</abbr>")
            at = m.end()
        return "".join(out) + esc(text[at:])
    return gloss


# The Sequence of a page: the steps of the story that name the piece with an arrow, drawn as a sequence diagram. All sizes are in px of the viewBox;
# CHAR_W is an estimate of the width of one character, so a text is wrapped by its length and the drawing never depends on a font.
SEQ_BOX_W, SEQ_COL_W, SEQ_PAD, SEQ_LINE_H, SEQ_CHAR_W, SEQ_TITLE_CHARS, SEQ_MIN_CHARS = 150, 190, 20, 16, 7, 18, 12
STEP_NUMBER = re.compile(r"^\s*\d+\s*·\s*")


def _wrap(text, width):
    """The words of `text` in lines of at most `width` characters; a word longer than that is cut."""
    lines, line = [], ""
    for word in text.split():
        while len(word) > width:
            if line: lines.append(line); line = ""
            lines.append(word[:width]); word = word[width:]
        if line and len(line) + 1 + len(word) > width: lines.append(line); line = word
        else: line = f"{line} {word}".strip()
    return lines + [line] if line or not lines else lines


def _tspans(lines, x):
    return "".join(f"<tspan x='{x}' dy='{0 if i == 0 else SEQ_LINE_H}'>{html.escape(line)}</tspan>" for i, line in enumerate(lines))


def sequence(n, arch, nodes):
    """The drawing of the steps of the story that name piece `n` with an arrow, or "" when there is none (no story, a session map, or no such step).

    One column for the piece, on the left, then one for each piece it talks to, in the order the steps first name them; one row for each step, in the
    order of the story, numbered as in the story. A step with no origin, or whose origin is its own piece, is not an arrow. Nothing is placed by hand.
    """
    story = arch.get("story")
    if arch.get("session") or not isinstance(story, dict): return ""
    steps = next((t["steps"] for t in arch.get("walkthroughs", []) if t["id"] == story.get("flow")), [])
    arrows = _arrows(n["id"], steps)
    if not arrows: return ""
    columns = [n["id"]]
    for _, s in arrows:
        other = s["from"] if s["piece"] == n["id"] else s["piece"]
        if other not in columns: columns.append(other)
    x = {c: SEQ_PAD + SEQ_BOX_W // 2 + k * SEQ_COL_W for k, c in enumerate(columns)}
    width = 2 * SEQ_PAD + SEQ_BOX_W + (len(columns) - 1) * SEQ_COL_W
    titles = {c: _wrap(nodes[c]["title"], SEQ_TITLE_CHARS) for c in columns}
    head = 14 + SEQ_LINE_H * max(len(t) for t in titles.values())
    rows, y = [], 8 + head + 16
    for i, s in arrows:
        label = _wrap(STEP_NUMBER.sub("", s.get("title") or nodes[s["piece"]]["title"]), max(SEQ_MIN_CHARS, (width - SEQ_PAD - min(x[s["from"]], x[s["piece"]]) - 16) // SEQ_CHAR_W))
        line_y = y + 14 + SEQ_LINE_H * (len(label) - 1) + 14
        rows.append((i, s, label, y, line_y))
        y = line_y + 14
    height = y + 4
    ink, back = "#c9d3dc", "#10161c"
    out = [f"<svg xmlns='http://www.w3.org/2000/svg' data-sequence='true' viewBox='0 0 {width} {height}' width='{width}' height='{height}' role='img' aria-label='{html.escape('Sequence of ' + n['title'], quote=True)}' font-family='system-ui,sans-serif'>"]
    for c in columns:
        out.append(f"<g data-column='{html.escape(c, quote=True)}' data-x='{x[c]}'><line x1='{x[c]}' y1='{8 + head}' x2='{x[c]}' y2='{height - 4}' stroke='#333d49' stroke-dasharray='3 5'/>"
                   f"<rect x='{x[c] - SEQ_BOX_W // 2}' y='8' width='{SEQ_BOX_W}' height='{head}' rx='8' fill='#181e25' stroke='#333d49'/>"
                   f"<text x='{x[c]}' y='28' text-anchor='middle' fill='#eef1f4' font-size='13' font-weight='600'>{_tspans(titles[c], x[c])}</text></g>")
    for i, s, label, top, line_y in rows:
        start, end = x[s["from"]], x[s["piece"]]
        d = 1 if end > start else -1
        travels = f" data-travels='{html.escape(s['travels'], quote=True)}'" if s.get("travels") else ""
        out.append(f"<g data-arrow='{i}' data-from='{html.escape(s['from'], quote=True)}' data-to='{html.escape(s['piece'], quote=True)}' data-y='{line_y}'{travels}>"
                   f"<path d='M{start + 10 * d} {line_y}H{end - 8 * d}' stroke='{ink}' stroke-width='1.7' fill='none'/><path d='M{end} {line_y}L{end - 9 * d} {line_y - 4}L{end - 9 * d} {line_y + 4}Z' fill='{ink}'/>"
                   f"<circle cx='{start}' cy='{line_y}' r='10' fill='#12161b' stroke='{ink}' stroke-width='1.5'/><text x='{start}' y='{line_y + 4}' text-anchor='middle' fill='{ink}' font-size='11' font-weight='700'>{i}</text>"
                   f"<text x='{min(start, end) + 16}' y='{top + 14}' fill='#eef1f4' font-size='12.5' stroke='{back}' stroke-width='4' paint-order='stroke'>{_tspans(label, min(start, end) + 16)}</text></g>")
    return "<div class='uml'><div class='box'>" + "".join(out) + "</svg></div></div>"


# The Data model of a page: the entities of a data store, drawn as a grid of boxes, in the order the author gave them, row by row. Same rules as the sequence:
# sizes in px of the viewBox, text wrapped by its length, nothing placed by hand. A box is as wide as the widest line of any box, so the columns line up.
MODEL_COLS, MODEL_GAP, MODEL_PAD, MODEL_MARGIN, MODEL_MIN_W, MODEL_CHARS = 3, 24, 12, 8, 140, 28


def data_model(n):
    """The drawing of the entities of data store `n` (`entities: [{name, fields: [text]}]`), or "" when it lists none."""
    entities = n.get("entities") if n.get("type") == "database" else None
    if not entities: return ""
    boxes = []
    for e in entities:
        name, fields = _wrap(e["name"], MODEL_CHARS), [_wrap(f, MODEL_CHARS) for f in e["fields"]]
        text_w = max([len(line) * (SEQ_CHAR_W + 1) for line in name] + [len(line) * SEQ_CHAR_W for lines in fields for line in lines])  # the name is bold
        head = 2 * MODEL_PAD + SEQ_LINE_H * len(name)
        boxes.append((e["name"], name, fields, text_w + 2 * MODEL_PAD, head, head + (2 * MODEL_PAD + sum(SEQ_LINE_H * len(f) + 4 for f in fields) if fields else 0)))
    cols = min(MODEL_COLS, len(boxes))
    col_w = max(MODEL_MIN_W, max(box[3] for box in boxes))
    width = 2 * MODEL_MARGIN + cols * col_w + (cols - 1) * MODEL_GAP
    out, y = [], MODEL_MARGIN
    for start in range(0, len(boxes), cols):
        row = boxes[start:start + cols]
        row_h = max(box[5] for box in row)
        for c, (name, name_lines, fields, _, head, _) in enumerate(row):
            x = MODEL_MARGIN + c * (col_w + MODEL_GAP)
            text_x, field_y = x + MODEL_PAD, y + head + MODEL_PAD + 12
            parts = [f"<g data-entity='{html.escape(name, quote=True)}' data-x='{x}' data-y='{y}' data-w='{col_w}' data-h='{row_h}'>"
                     f"<rect x='{x}' y='{y}' width='{col_w}' height='{row_h}' rx='8' fill='#181e25' stroke='#333d49'/>"
                     f"<text data-name='true' x='{text_x}' y='{y + MODEL_PAD + 12}' fill='#eef1f4' font-size='13' font-weight='600'>{_tspans(name_lines, text_x)}</text>"]
            if fields: parts.append(f"<line x1='{x}' y1='{y + head}' x2='{x + col_w}' y2='{y + head}' stroke='#333d49'/>")
            for i, lines in enumerate(fields):
                parts.append(f"<text data-field='{i}' x='{text_x}' y='{field_y}' fill='#c9d3dc' font-size='12.5'>{_tspans(lines, text_x)}</text>")
                field_y += SEQ_LINE_H * len(lines) + 4
            out.append("".join(parts) + "</g>")
        y += row_h + MODEL_GAP
    height = y - MODEL_GAP + MODEL_MARGIN
    return (f"<div class='uml'><div class='box'><svg xmlns='http://www.w3.org/2000/svg' data-model='true' viewBox='0 0 {width} {height}' width='{width}' height='{height}' role='img' "
            f"aria-label='{html.escape('Data model of ' + n['title'], quote=True)}' font-family='system-ui,sans-serif'>" + "".join(out) + "</svg></div></div>")


def decision_table(n):
    """The decision table of rule `n` (`table: {question, cases: [{when, result, note?, evidence?}]}`): the question, then one row for each case in the given order.
    The note column is there only when some case has one. The evidence column is too, unless every case carries the same word: then the word is said once, in a line under the question, and the column is left out.
    Written from the data: nothing placed by hand, every text escaped."""
    table = n.get("table") if n.get("type") == "rule" else None
    if not table: return ""
    esc = html.escape
    words = {case.get("evidence") for case in table["cases"]}
    said_once = EVIDENCE[words.pop()] if len(words) == 1 and None not in words else None
    shown = lambda c: any(case.get(c) for case in table["cases"]) and not (c == "evidence" and said_once)
    columns = [("when", "When"), ("result", "Result")] + [(c, label) for c, label in (("note", "Note"), ("evidence", "How sure")) if shown(c)]
    text = lambda case, column: f"<span class='b ev'>{EVIDENCE[case[column]]}</span>" if column == "evidence" and case.get(column) else esc(case.get(column, ""))
    rows = "".join(f"<tr data-case='{i}'>" + "".join(f"<td data-cell='{column}'>{text(case, column)}</td>" for column, _ in columns) + "</tr>" for i, case in enumerate(table["cases"], 1))
    line = f"<p data-all-evidence='true'>All cases: {said_once}</p>" if said_once else ""
    return (f"<p data-question='true'>{esc(table['question'])}</p>{line}<table class='dt' data-decision='true'><tr>" + "".join(f"<th>{label}</th>" for _, label in columns) + f"</tr>{rows}</table>")


def data_access(n, arch, nodes):
    """«Who writes and reads it» of data store `n`: the pieces with an arrow of kind `write` into it and the pieces at the other end of an arrow of kind `read` that touches it,
    each with the label of its arrow, in the order of the arrows. A writer is the `from` of a write into the store. A reader counts whichever way its read arrow points;
    a piece joined by two read arrows is listed once, with the first, and the store is never its own reader."""
    if n.get("type") != "database": return ""
    esc = html.escape
    def items(pairs, nobody):
        listed = {}
        for piece_id, label in pairs: listed.setdefault(piece_id, label)
        return "".join(f"<li data-piece='{esc(i, quote=True)}'><code>{esc(nodes[i]['title'])}</code> {esc(label)}</li>" for i, label in listed.items()) or f"<li data-none='true'>{nobody}</li>"
    edges = [e for e in arch["edges"] if n["id"] in (e["from"], e["to"])]
    kind = lambda e: e.get("kind", "call")
    writers = [(e["from"], e.get("label", "")) for e in edges if kind(e) == "write" and e["to"] == n["id"]]
    readers = [(e["to"] if e["from"] == n["id"] else e["from"], e.get("label", "")) for e in edges if kind(e) == "read" and e["from"] != e["to"]]
    return ("<h2>Who writes and reads it</h2><p><b>Writes</b></p><ul data-role='writers'>" + items(writers, "Nobody writes it.") + "</ul>"
            "<p><b>Reads</b></p><ul data-role='readers'>" + items(readers, "Nobody reads it.") + "</ul>")


# The States of a page: the life cycle of a piece (`states`: names, the first is the start; `transitions`: `{from, to, on}`), drawn as boxes in columns, one for each layer,
# joined by orthogonal arrows. Same rules as the sequence: sizes in px of the viewBox, text wrapped by its length, nothing placed by hand, nothing random.
STATE_CHARS, STATE_TRIGGER_CHARS, STATE_PAD, STATE_MIN_W, STATE_TRACK, STATE_MARGIN, STATE_ROW_GAP = 18, 22, 10, 120, 12, 8, 30


def _state_layers(names, transitions):
    """The layer of each state: the longest chain of transitions that reaches it. Same rule as the layers of the story view (`placePieces`): a transition counts unless
    its target already reaches its origin through the ones counted before it, so a loop does not count, and neither does a transition into the first state."""
    successors = {s: [] for s in names}
    def reaches(a, b, seen):
        if a == b: return True
        if a in seen: return False
        seen.append(a)
        return any(reaches(t, b, seen) for t in successors[a])
    counted = []
    for t in transitions:
        if t["to"] != names[0] and not reaches(t["to"], t["from"], []):
            successors[t["from"]].append(t["to"])
            counted.append(t)
    layer = {s: 0 for s in names}
    for _ in names:
        for t in counted: layer[t["to"]] = max(layer[t["to"]], layer[t["from"]] + 1)
    return layer


def life_cycle(n):
    """The drawing of the states of piece `n`, or "" when it lists none.

    One column for each layer, left to right; inside a column the states keep the order of the list. An arrow between neighbouring layers is an elbow in the gap between their
    columns (forward from the right side of its origin, back from the left side). A jump over a layer goes up to a lane above the boxes, a return of more than one layer
    (or into the start) down to a lane below them. A transition to itself is a loop above its box. Every arrow has its own point on the side of a box, its own vertical
    track in a gap and its own lane, so two arrows never share a line.
    """
    names, transitions = n.get("states") or [], n.get("transitions") or []
    if not names: return ""
    esc, layer = lambda text: html.escape(text, quote=True), _state_layers(names, transitions)
    columns = [[s for s in names if layer[s] == c] for c in range(max(layer.values()) + 1)]
    wrapped = [_wrap(t["on"], STATE_TRIGGER_CHARS) for t in transitions]
    ports, tracks, loops, routes = {(names[0], "L"): ["start"]}, [0] * (len(columns) + 1), {}, []  # ports: the arrows that touch a side of a box, in order
    for i, t in enumerate(transitions):
        a, b = t["from"], t["to"]
        if a == b:
            routes.append({"kind": "loop", "n": loops.get(a, 0)})
            loops[a] = loops.get(a, 0) + 1
            continue
        forward = layer[b] > layer[a]
        out, into = ("R", "L") if forward else ("L", "R")
        out_gap, in_gap = (layer[a] + 1, layer[b]) if forward else (layer[a], layer[b] + 1)
        lane = None if abs(layer[b] - layer[a]) == 1 else "up" if forward else "down"
        ports.setdefault((a, out), []).append(i)
        ports.setdefault((b, into), []).append(i)
        routes.append({"kind": "direct" if lane is None else "lane", "lane": lane, "out": out, "in": into, "out_gap": out_gap, "in_gap": in_gap, "out_track": tracks[out_gap]})
        tracks[out_gap] += 1
        routes[-1]["in_track"] = routes[-1]["out_track"] if lane is None else tracks[in_gap]
        if lane: tracks[in_gap] += 1
    slot = lambda key: 20 if key == "start" else SEQ_LINE_H * len(wrapped[key]) + 8  # the room an arrow takes on the side of a box: its text sits right above its line
    titles = {s: _wrap(s, STATE_CHARS) for s in names}
    box_w = max(STATE_MIN_W, max(len(line) for lines in titles.values() for line in lines) * (SEQ_CHAR_W + 1) + 2 * STATE_PAD)
    box_h = max(2 * STATE_PAD + SEQ_LINE_H * max(len(lines) for lines in titles.values()), max(sum(slot(key) for key in keys) for keys in ports.values()) + 8)
    gap_w = [max(28 if g in (0, len(columns)) else 60, (tracks[g] + 1) * STATE_TRACK,
                 max([SEQ_CHAR_W * len(line) + 16 for i, r in enumerate(routes) if r["kind"] == "direct" and r["out_gap"] == g for line in wrapped[i]], default=0)) for g in range(len(columns) + 1)]
    gap_x, col_x = [0], []
    for c in range(len(columns)):
        col_x.append(gap_x[c] + gap_w[c])
        gap_x.append(col_x[c] + box_w)
    width = gap_x[-1] + gap_w[-1]
    room = 14 + 8 * (max(loops.values()) - 1) + SEQ_LINE_H * max(len(wrapped[i]) for i, r in enumerate(routes) if r["kind"] == "loop") + 6 if loops else 0  # above each row, for the loops
    band = lambda i: SEQ_LINE_H * len(wrapped[i]) + 12  # a lane: its text, then its line
    lane_y, top = {}, STATE_MARGIN
    for i, r in enumerate(routes):
        if r.get("lane") == "up": lane_y[i], top = top + band(i) - 8, top + band(i)
    pitch, rows = room + box_h + STATE_ROW_GAP, max(len(column) for column in columns)
    bottom = top + (rows - 1) * pitch + room + box_h + STATE_MARGIN
    pos = {s: (col_x[c], top + r * pitch + room) for c, column in enumerate(columns) for r, s in enumerate(column)}
    for i, r in enumerate(routes):
        if r.get("lane") == "down": lane_y[i], bottom = bottom + band(i) - 8, bottom + band(i)
    ink, back = "#c9d3dc", "#10161c"
    def port_y(s, side, key):
        keys = ports[(s, side)]
        return pos[s][1] + (box_h - sum(slot(k) for k in keys)) // 2 + sum(slot(k) for k in keys[:keys.index(key)]) + slot(key) - 4
    track_x = lambda gap, k: gap_x[gap] + STATE_TRACK * (k + 1)
    head = lambda x, y, dx, dy: f"<path d='M{x} {y}L{x - 9 * dx - 4 * dy} {y - 9 * dy + 4 * dx}L{x - 9 * dx + 4 * dy} {y - 9 * dy - 4 * dx}Z' fill='{ink}'/>"
    def label(lines, x, y, anchor="start"):
        return f"<text data-trigger='true' x='{x}' y='{y}' text-anchor='{anchor}' fill='#eef1f4' font-size='12.5' stroke='{back}' stroke-width='4' paint-order='stroke'>{_tspans(lines, x)}</text>"
    out = []
    for k, s in enumerate(names):
        x, y, start = *pos[s], " data-start='true'" if k == 0 else ""
        out.append(f"<g data-state='{esc(s)}' data-layer='{layer[s]}' data-x='{x}' data-y='{y}' data-w='{box_w}' data-h='{box_h}'{start}>"
                   f"<rect x='{x}' y='{y}' width='{box_w}' height='{box_h}' rx='18' fill='#181e25' stroke='#333d49'/>"
                   f"<text data-name='true' x='{x + box_w // 2}' y='{y + (box_h - SEQ_LINE_H * len(titles[s])) // 2 + 12}' text-anchor='middle' fill='#eef1f4' font-size='13' font-weight='600'>{_tspans(titles[s], x + box_w // 2)}</text></g>")
    start_y = port_y(names[0], "L", "start")
    out.append(f"<g data-start-mark='true'><circle cx='{gap_x[0] + 6}' cy='{start_y}' r='4' fill='{ink}'/><path d='M{gap_x[0] + 10} {start_y}H{col_x[0]}' stroke='{ink}' stroke-width='1.7' fill='none'/>{head(col_x[0], start_y, 1, 0)}</g>")
    reach = width
    for i, (t, r) in enumerate(zip(transitions, routes)):
        a, b, lines = t["from"], t["to"], wrapped[i]
        if r["kind"] == "loop":
            x, y = pos[a]
            x1, x2, up = x + box_w - 40, x + box_w - 16, y - 14 - 8 * r["n"]
            d, tip, text = f"M{x1} {y}V{up}H{x2}V{y}", (x2, y, 0, 1), label(lines, x + 6, up - 6 - SEQ_LINE_H * (len(lines) - 1))
            reach = max(reach, x + 6 + SEQ_CHAR_W * max(len(line) for line in lines))
        else:
            x0, y0 = pos[a][0] + (box_w if r["out"] == "R" else 0), port_y(a, r["out"], i)
            x1, y1 = pos[b][0] + (box_w if r["in"] == "R" else 0), port_y(b, r["in"], i)
            xa, xb = track_x(r["out_gap"], r["out_track"]), track_x(r["in_gap"], r["in_track"])
            d, tip = (f"M{x0} {y0}H{xa}V{y1}H{x1}" if r["kind"] == "direct" else f"M{x0} {y0}H{xa}V{lane_y[i]}H{xb}V{y1}H{x1}"), (x1, y1, 1 if r["in"] == "L" else -1, 0)
            if r["kind"] == "lane": text = label(lines, min(xa, xb) + 6, lane_y[i] - 8 - SEQ_LINE_H * (len(lines) - 1))
            else: text = label(lines, x0 + 6 if r["out"] == "R" else x0 - 6, y0 - 6 - SEQ_LINE_H * (len(lines) - 1), "start" if r["out"] == "R" else "end")
        out.append(f"<g data-transition='{i + 1}' data-from='{esc(a)}' data-to='{esc(b)}'><path data-line='true' d='{d}' stroke='{ink}' stroke-width='1.7' fill='none'/>{head(*tip)}{text}</g>")
    return (f"<div class='uml'><div class='box'><svg xmlns='http://www.w3.org/2000/svg' data-states='true' viewBox='0 0 {reach} {bottom}' width='{reach}' height='{bottom}' role='img' "
            f"aria-label='{html.escape('States of ' + n['title'], quote=True)}' font-family='system-ui,sans-serif'>" + "".join(out) + "</svg></div></div>")


def checklist(n, arch, drawn):
    """«What this page has»: a line for each part the type of piece must have, present, deduced (`deduced` on the piece) or missing; the last two in amber.
    A map with no story asks no piece for a sequence. `drawn` is the Sequence of the page, or "" when it has none."""
    have = {"summary": bool(n.get("summary")), "facts": bool(n.get("facts")), "code": bool(n.get("code")), "model": bool(n.get("entities")), "table": bool(n.get("table")), "sequence": bool(drawn)}
    story = isinstance(arch.get("story"), dict)
    lines = []
    for part, label in TYPES[n["type"]].items():
        if part == "sequence" and not story: continue
        state = "missing" if not have[part] else "deduced, not checked" if part in n.get("deduced", []) else "present"
        warn = "" if state == "present" else " class='warn'"
        lines.append(f"<li data-part='{part}'{warn}><b>{label}</b> · {state}</li>")
    return "<h2>What this page has</h2><ul class='parts'>" + "".join(lines) + "</ul>"


def depth(n, arch, nodes):
    """The generated diagrams the page of `n` draws, in the order sequence, model, states, table; None when the piece records no depth: a session map,
    or a type that asks for no diagram (a note, an external system) and whose page draws none."""
    if arch.get("session"): return None
    drawn = [word for word, svg in (("sequence", sequence(n, arch, nodes)), ("model", data_model(n)), ("states", life_cycle(n)), ("table", decision_table(n))) if svg]
    asks = bool({"sequence", "model", "table"} & set(TYPES[n["type"]]))
    return drawn if drawn or asks else None


def page(n, arch, code, nodes, gloss, svgs=None):
    esc, edges = html.escape, arch["edges"]
    h = [f"<!doctype html><meta charset='utf-8'><title>{esc(n['title'])}</title><style>{CSS}</style><div class='c'><small>{esc(n['type'])} · {esc(n.get('view',''))}</small><h1>{esc(n['title'])}</h1><p class='lead'>{gloss(n['summary'])}</p>"]
    drawn, model, access, states, decisions = sequence(n, arch, nodes), "", "", "", ""
    if not arch.get("session"): model, access, states, decisions = data_model(n), data_access(n, arch, nodes), life_cycle(n), decision_table(n)
    if not arch.get("session"): h.append(checklist(n, arch, drawn))
    if n.get("facts"):
        h.append("<h2>Facts</h2><table>" + "".join(f"<tr><td>{esc(f['k'])}</td><td>{gloss(f['v'])}</td></tr>" for f in n["facts"]) + "</table>")
    if model: h.append("<h2>Data model</h2>" + model)
    if decisions: h.append("<h2>Decision table</h2>" + decisions)
    if access: h.append(access)
    if states: h.append("<h2>States</h2>" + states)
    if drawn: h.append("<h2>Sequence</h2>" + drawn)
    if n.get("uml"):
        h.append("<h2>UML diagrams</h2>" + "".join(f"<div class='uml'><div class='t'>{esc(d['title'])}<span class='k'>{esc(d.get('kind', ''))}</span></div>" + (f"<p class='cap'>{gloss(d['caption'])}</p>" if d.get("caption") else "") + f"<div class='box'>{(svgs or {}).get((n['id'], d['file']), '')}</div></div>" for d in n["uml"]))
    if n.get("uml") or drawn or model or states: h.append(f"<style>{ZOOM_CSS}</style>{ZOOM_HTML}")
    if "data-sequence" in "".join(h): h.append(f"<style>{REPLAY_CSS}</style>{REPLAY_JS}")
    if "data-states" in "".join(h): h.append(("" if "data-sequence" in "".join(h) else f"<style>{REPLAY_CSS}</style>") + STATES_JS)
    for s in n.get("sections", []):
        h.append(f"<h2>{esc(s['title'])}</h2><ul>" + "".join(f"<li>{esc(i)}</li>" for i in s["items"]) + "</ul>")
    ev = lambda x: f"<span class='b ev'>{EVIDENCE[x['evidence']]}</span>"
    replaced = lambda d: f"<span class='b stale'>replaced by {esc(next(x['title'] for x in arch['decisions'] if x['id'] == d['replaced_by']))}</span>" if d.get("status") == "replaced" else ""
    life = lambda x: (f"<span class='b ev'>{LIFE_MARK[x['status']]}</span>" if x.get("status") in LIFE_MARK else "") + (f"<span class='b ev'>confirmed {esc(x['confirmed'])}</span>" if x.get("confirmed") else "")
    life_class = lambda x: f" {x['status']}" if x.get("status") in LIFE_MARK else ""
    rs = sorted((r for r in arch.get("risks", []) if n["id"] in r["nodes"]), key=lambda r: SEVERITY.index(r["severity"]))
    if rs:
        h.append("<h2>Critical points</h2>" + "".join(f"<div class='d r-{r['severity']}{life_class(r)}'><b>{esc(r['title'])}<span class='b sev-{r['severity']}'>severity {r['severity']}</span>{ev(r)}{life(r)}</b>{gloss(r['why'])}" + (f"<br><span>What contains it:</span> {gloss(r['mitigation'])}" if r.get("mitigation") else "") + "</div>" for r in rs))
    ds = [d for d in arch.get("decisions", []) if n["id"] in d["nodes"]]
    if ds:
        h.append("<h2>Decisions</h2>" + "".join(f"<div class='d{life_class(d)}'><b>{esc(d['title'])}{ev(d)}{replaced(d)}{life(d)}</b><span>Why:</span> {gloss(d['why'])}" + (f"<br><span>Rejected:</span> {gloss(d['rejected'])}" if d.get("rejected") else "") + (f"<br><span>Cost:</span> {gloss(d['cost'])}" if d.get("cost") else "") + (f"<br><span>Source:</span> {esc(d['source'])}" if d.get("source") else "") + (f"<br><span class='warn'>The document says otherwise:</span> {gloss(d['doc'])}" if d.get("doc") else "") + "</div>" for d in ds))
    if code.get(n["id"]):
        h.append("<h2>Code</h2>")
        for a in code[n["id"]]:
            if a.get("missing"): h.append(f"<p class='path'>{esc(a['path'])}<span class='b stale'>code not found</span></p>"); continue
            h.append(f"<p class='path'>{esc(a['path'])}:{a['line']}{'<span class=\"b stale\">code changed</span>' if a['stale'] else ''} {esc(a['note'])}</p><pre>{esc(a['text'])}</pre>")
    link = [f"<li>→ <code>{esc(nodes[e['to']]['title'])}</code> {esc(e.get('label',''))}</li>" for e in edges if e["from"] == n["id"]] + [f"<li>← <code>{esc(nodes[e['from']]['title'])}</code> {esc(e.get('label',''))}</li>" for e in edges if e["to"] == n["id"]]
    if link: h.append("<h2>Connections</h2><ul>" + "".join(link) + "</ul>")
    qs = [c for c in arch.get("cards", []) if c["piece"] == n["id"]]
    if qs: h.append("<h2>Questions answered here</h2><ul>" + "".join(f"<li class='q'>{esc(c['q'])}<br><i>{esc(c['a'])}</i></li>" for c in qs) + "</ul>")
    return "".join(h) + "</div>"

LISTS = [("traces", "traza", "title"), ("nodes", "pieza", "title"), ("cards", "tarjeta", "q"), ("decisions", "decisión", "title"), ("risks", "riesgo", "title"), ("glossary", "término", "term"), ("walkthroughs", "recorrido", "title")]


def _diff(old, new, what, key, name, fields=False):
    a, b = {key(x): x for x in old}, {key(x): x for x in new}
    out = [{"op": "add", "what": what, "id": k, "text": name(b[k])} for k in b if k not in a]
    out += [{"op": "remove", "what": what, "id": k, "text": name(a[k])} for k in a if k not in b]
    for k in b:
        if k not in a or a[k] == b[k]: continue
        which = ": " + ", ".join(sorted(f for f in set(a[k]) | set(b[k]) if a[k].get(f) != b[k].get(f))) if fields else ""
        out.append({"op": "change", "what": what, "id": k, "text": name(b[k]) + which})
    return out


def mutations(old, new):
    """What changed between two versions of pieces.json, as short lines a person can read."""
    out = []
    for field, what, title in LISTS:
        out += _diff(old.get(field, []), new.get(field, []), what, lambda x: x["id"], lambda x, t=title: x.get(t, ""), fields=True)
    return out + _diff(old.get("edges", []), new.get("edges", []), "flecha", lambda e: f"{e['from']}→{e['to']}", lambda e: e.get("label", ""))


def build(folder, accept):
    arch, lpath = load(folder), os.path.join(folder, "pieces.lock.json")
    mp, full = flowmap._load(folder), with_traces(folder, arch)
    bad = check(full, mp)
    svgs, bad_uml = read_uml(folder, full)
    bad += bad_uml + read_sections(full)
    if bad: raise flowmap.FlowMapError("pieces.json has problems; nothing was written:\n  " + "\n  ".join(bad))
    lock = _read_json(lpath) if os.path.exists(lpath) else {}
    files = {}  # the code files read for this build, once each
    code = read_code(arch, lock, accept, files)
    existing = {s["id"]: s for s in mp["screens"]}
    nodes, gloss = {n["id"]: n for n in arch["nodes"]}, glossary(arch)
    with tempfile.TemporaryDirectory() as tmp:
        blank, draft = os.path.join(tmp, "piece.png"), os.path.join(tmp, "piece.html")
        _blank_png(blank)
        for n in arch["nodes"]:
            text = page(n, arch, code, nodes, gloss, svgs)
            if n["id"] in existing: _write_text(os.path.join(folder, "screens-src", n["id"] + ".html"), text)
            else:
                _write_text(draft, text)
                flowmap.add(folder, n["id"], n["title"], n.get("view", DEFAULT_VIEW), blank, description=n["summary"], html=draft)
    mp, ids = flowmap._load(folder), set(nodes)
    for s in mp["screens"]:  # a piece is in the part its `view` names, whether it is new or was already in the map
        if s["id"] not in nodes: continue
        part = nodes[s["id"]].get("view", DEFAULT_VIEW)
        s["flow"] = flowmap._slug(part)
        if not any(f["id"] == s["flow"] for f in mp["flows"]):
            mp["flows"].append(dict(id=s["flow"], title=part, color=flowmap.PALETTE[len(mp["flows"]) % len(flowmap.PALETTE)]))
    flow_of ={f["title"]: f["id"] for f in mp["flows"]}
    inside = {flow_of[n["opens"]] for n in arch["nodes"] if n.get("opens")}
    was = set(lock.get("inside", []))
    for f in mp["flows"]:  # the inside of a piece is not drawn until the piece is opened; a flow the person showed again stays shown
        if f["id"] in inside - was: f["hidden"] = True
        if f["id"] in was - inside: f.pop("hidden", None)
    lock["inside"] = sorted(inside)
    for s in mp["screens"]:
        n = nodes.get(s["id"])
        if not n: continue
        anchors = code.get(n["id"], [])
        rs = sorted((r["severity"] for r in arch.get("risks", []) if n["id"] in r["nodes"] and r.get("status") not in LIFE_MARK), key=SEVERITY.index)  # a risk that is done or outdated no longer marks its piece
        s["title"], s["description"] = n["title"], n["summary"]
        s["meta"] = {"kind": "piece", "type": n["type"], "lines": n.get("lines", []), "media": n.get("media", []), "tags": n.get("tags", []),
                     **({"highlight": True} if n.get("highlight") else {}), **({"icon": n["icon"]} if n.get("icon") else {}), **({"opens": flow_of[n["opens"]]} if n.get("opens") else {}), **({"stale": True} if any(a["stale"] for a in anchors) else {}), **({"status": n["status"]} if n.get("status") in LIFE_MARK else {}),
                     **({"risk": rs[0], "risks": len(rs)} if rs else {}), **({"depth": d} if (d := depth(n, arch, nodes)) is not None else {})}
    # a piece taken out of the source leaves the map, with its arrows; captures and diagrams are not pieces of the source and stay
    gone = {s["id"] for s in mp["screens"] if s["id"] not in ids and s.get("meta", {}).get("kind") == "piece" and s["meta"].get("type") in TYPES}
    mp["screens"] = [s for s in mp["screens"] if s["id"] not in gone]
    mp["edges"] = [e for e in mp["edges"] if e["from"] not in gone and e["to"] not in gone]
    if mp.get("entry") not in {s["id"] for s in mp["screens"]}: mp["entry"] = arch["nodes"][0]["id"]
    used = {s["flow"] for s in mp["screens"]}
    mp["flows"] = [f for f in mp["flows"] if f["id"] in used]  # a view with no piece left is not drawn
    mp["edges"] = [e for e in mp["edges"] if not (e["from"] in ids and e["to"] in ids)] + [{"from": e["from"], "to": e["to"], "action": e.get("label", ""), "kind": e.get("kind", "call"), "highlight": bool(e.get("highlight"))} for e in arch["edges"]]
    if not arch.get("session"): mp["kind"] = "system"  # a map of pieces that is not a live session is a system map
    if "story" in arch: mp["story"] = arch["story"]  # a source of either kind may name the story its map opens on
    else: mp.pop("story", None)
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")
    changed = [{**m, "at": now} for m in mutations(lock["arch"], arch)] if "arch" in lock else []
    log = (changed + lock.get("changes", []))[:60]
    mp.setdefault("meta", {}).update(walkthroughs=full["walkthroughs"], cards=arch.get("cards", []), glossary=arch.get("glossary", []), decisions=arch.get("decisions", []), risks=arch.get("risks", []), changes=log, **({"live": True} if arch.get("session") else {}))
    flowmap._save(folder, mp)
    lock.update(arch=arch, changes=log)
    _write_json(lpath, lock, 1)
    stale = [f"{k} ({a['path']})" for k, v in code.items() for a in v if a["stale"]]
    print(f"built {len(arch['nodes'])} pieces, {len(arch['edges'])} arrows · {len(full['walkthroughs'])} walkthroughs · {len(arch.get('cards', []))} cards · {len(arch.get('glossary', []))} terms · {len(arch.get('decisions', []))} decisions · {len(arch.get('risks', []))} risks")
    print(f"changes since the last build: {len(changed)}" + "".join(f"\n  {m['op']} {m['what']} {m['id']}" for m in changed[:12]))
    for line in step_code_problems(full, files): print(line)  # reported, not refused: as the code of a piece that is not found
    if stale: print("code changed under:", ", ".join(stale), "\n  review those pieces, then run: flowmap.py pieces <folder> --accept")
