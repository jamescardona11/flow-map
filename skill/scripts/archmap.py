#!/usr/bin/env python3
"""Builds a map of pieces from one source file, `arch.json`, in the map folder.

`arch.json` is what a person or an agent edits. This script checks it, reads the code each piece points at, writes the detail page
of each piece, and updates `map.json` (pieces, arrows, and the layers: walkthroughs, cards, glossary, decisions, changes).
Captures and diagrams stay ordinary Flow Map screens; a piece only names them in `media`.

  archmap.py build <folder>            check, build, and record what changed since the last build
  archmap.py build <folder> --accept   also accept the code as it is now (clears "code changed")
  archmap.py check <folder>            check only
"""
import hashlib, html, json, os, re, subprocess, sys, datetime

TYPES = {"service", "database", "external", "actor", "note"}
EDGE_KINDS = {"call", "write", "read", "event", "ref"}
MEDIA_KINDS = {"screen", "diagram"}
SEVERITY = ["high", "medium", "low"]
# how sure a statement is: checked against the code in this session, read in the code or a document earlier, or deduced
EVIDENCE = {"verified": "comprobado en el código", "read": "leído, sin volver a comprobar", "deduced": "deducido, sin comprobar"}
SEV_ES = {"high": "alta", "medium": "media", "low": "baja"}
FLOWMAP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "flowmap.py")
CSS = """body{margin:0;font:15px/1.55 system-ui,sans-serif;background:#0b0d10;color:#eef1f4}.c{padding:26px 30px;max-width:900px}
small{font:600 12px system-ui;letter-spacing:.08em;text-transform:uppercase;color:#8cc4ee}h1{font:600 26px ui-monospace,Menlo,monospace;margin:6px 0 6px}
h2{font-size:13px;letter-spacing:.07em;text-transform:uppercase;margin:28px 0 8px;color:#8a95a3}p{margin:0 0 12px}.lead{font-size:17px;color:#cfd6de}
table{border-collapse:collapse;width:100%;font-size:14px}td{padding:6px 10px 6px 0;border-bottom:1px solid #1d242d;vertical-align:top}td:first-child{color:#8a95a3;white-space:nowrap;width:1%}
pre{font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#141a21;border-radius:8px;padding:12px;overflow:auto;color:#cfe3f5;margin:6px 0 4px}
code{font:12.5px ui-monospace,Menlo,monospace;background:#141a21;padding:2px 6px;border-radius:5px}.path{color:#8a95a3;font-size:12.5px}
.b{display:inline-block;font:600 11px system-ui;border-radius:999px;padding:1px 9px;margin-left:8px}.stale{background:#4a3410;color:#f0c060}.drift{background:#4a1d1d;color:#ff9c9c}.match{background:#143a26;color:#7fd8a4}
.sev-high{background:#4a1d1d;color:#ff9c9c}.sev-medium{background:#4a3410;color:#f0c060}.sev-low{background:#1f2a36;color:#9fb6cc}.ev{background:#1a2028;color:#8a95a3;font-weight:500}.d.sev-high{border-color:#b04a4a;background:none;color:inherit}.d.sev-medium{border-color:#a8791f;background:none;color:inherit}.d.sev-low{background:none;color:inherit}.warn{color:#f0c060!important}.d{border-left:3px solid #2a3340;padding:2px 0 2px 14px;margin:0 0 16px}.d.drift{border-color:#b04a4a;background:none;color:inherit}.d b{display:block;margin-bottom:4px}.d span{color:#8a95a3}
abbr{text-decoration:underline dotted #5b6675;cursor:help}li{margin:5px 0}ul{margin:0;padding-left:20px}.q{color:#cfd6de}.q i{color:#8a95a3;font-style:normal}"""

def fail(problems):
    for p in problems: print("  ✗", p)
    sys.exit(f"arch.json has {len(problems)} problem(s); nothing was written")

def load(folder):
    return json.load(open(os.path.join(folder, "arch.json")))

def check(arch, mp):
    bad, nodes = [], {n["id"]: n for n in arch["nodes"]}
    screens = {s["id"] for s in mp["screens"]}
    if len(nodes) != len(arch["nodes"]): bad.append("two nodes share an id")
    for n in arch["nodes"]:
        if n.get("type") not in TYPES: bad.append(f"{n['id']}: type must be one of {sorted(TYPES)}")
        if not n.get("summary"): bad.append(f"{n['id']}: needs a summary (one or two sentences)")
        if len(n.get("lines", [])) > 2: bad.append(f"{n['id']}: at most 2 lines on the card")
        for m in n.get("media", []):
            if m.get("kind") not in MEDIA_KINDS or m.get("ref") not in screens: bad.append(f"{n['id']}: media {m} is not a capture or diagram of this map")
    pairs = set()
    for e in arch["edges"]:
        if e["from"] not in nodes or e["to"] not in nodes: bad.append(f"edge {e['from']} → {e['to']}: both ends must be nodes")
        if e.get("kind", "call") not in EDGE_KINDS: bad.append(f"edge {e['from']} → {e['to']}: kind must be one of {sorted(EDGE_KINDS)}")
        pairs.add((e["from"], e["to"]))
    for t in arch.get("walkthroughs", []):
        for i, st in enumerate(t["steps"], 1):
            if st["piece"] not in nodes: bad.append(f"walkthrough {t['id']} step {i}: unknown piece {st['piece']}")
            if st.get("from") and (st["from"], st["piece"]) not in pairs: bad.append(f"walkthrough {t['id']} step {i}: no arrow {st['from']} → {st['piece']}")
            if st.get("screen") and st["screen"] not in screens: bad.append(f"walkthrough {t['id']} step {i}: unknown screen {st['screen']}")
    for c in arch.get("cards", []):
        if c.get("piece") not in nodes: bad.append(f"card {c.get('id')}: unknown piece {c.get('piece')}")
    for kind in ("decisions", "risks"):
        for d in arch.get(kind, []):
            if d.get("evidence") not in EVIDENCE: bad.append(f"{kind} {d['id']}: evidence must be one of {sorted(EVIDENCE)}")
            if not d.get("nodes"): bad.append(f"{kind} {d['id']}: name at least one piece")
            for n in d.get("nodes", []):
                if n not in nodes: bad.append(f"{kind} {d['id']}: unknown piece {n}")
    for r in arch.get("risks", []):
        if r.get("severity") not in SEVERITY: bad.append(f"risk {r['id']}: severity must be one of {SEVERITY}")
        if not r.get("why"): bad.append(f"risk {r['id']}: say why it matters")
        if r.get("decision") and r["decision"] not in {d["id"] for d in arch.get("decisions", [])}: bad.append(f"risk {r['id']}: unknown decision {r['decision']}")
    for d in arch.get("decisions", []):
        if not d.get("why"): bad.append(f"decision {d['id']}: say why it was decided")
    return bad

def read_code(arch, lock, accept):
    """Finds each code anchor by its pattern, not by a line number, and says if the code under it changed since it was accepted."""
    repo, seen, out = arch.get("repo", ""), lock.setdefault("code", {}), {}
    for n in arch["nodes"]:
        for i, a in enumerate(n.get("code", [])):
            key, found = f"{n['id']}#{a['path']}#{a['pattern']}", {"path": a["path"], "note": a.get("note", "")}
            try:
                lines = open(os.path.join(repo, a["path"]), encoding="utf-8").read().split("\n")
                at = next(k for k, line in enumerate(lines) if re.search(a["pattern"], line))
                text = "\n".join(lines[at:at + a.get("lines", 10)])
                digest = hashlib.sha1(text.encode()).hexdigest()[:12]
                if accept or key not in seen: seen[key] = digest
                found.update(line=at + 1, text=text, stale=seen[key] != digest)
            except (OSError, StopIteration):
                found.update(missing=True, stale=True)
            out.setdefault(n["id"], []).append(found)
    return out

def page(n, arch, code, edges):
    esc, nodes = html.escape, {x["id"]: x for x in arch["nodes"]}
    terms = sorted(arch.get("glossary", []), key=lambda g: -len(g["term"]))
    def gloss(text):  # the first use of a glossary term in a text carries its definition
        text = esc(text)
        for g in terms:
            text = re.sub(rf"(?<![\w>])({re.escape(esc(g['term']))})(?![\w<])", lambda m: f"<abbr title=\"{esc(g['def'])}\">{m.group(1)}</abbr>", text, count=1, flags=re.I)
        return text
    h = [f"<!doctype html><meta charset='utf-8'><title>{esc(n['title'])}</title><style>{CSS}</style><div class='c'><small>{esc(n['type'])} · {esc(n.get('view',''))}</small><h1>{esc(n['title'])}</h1><p class='lead'>{gloss(n['summary'])}</p>"]
    if n.get("facts"):
        h.append("<h2>Datos</h2><table>" + "".join(f"<tr><td>{esc(f['k'])}</td><td>{gloss(f['v'])}</td></tr>" for f in n["facts"]) + "</table>")
    ev = lambda x: f"<span class='b ev'>{EVIDENCE[x['evidence']]}</span>"
    rs = sorted((r for r in arch.get("risks", []) if n["id"] in r["nodes"]), key=lambda r: SEVERITY.index(r["severity"]))
    if rs:
        h.append("<h2>Puntos críticos</h2>" + "".join(f"<div class='d sev-{r['severity']}'><b>{esc(r['title'])}<span class='b sev-{r['severity']}'>gravedad {SEV_ES[r['severity']]}</span>{ev(r)}</b>{gloss(r['why'])}" + (f"<br><span>Qué lo contiene:</span> {gloss(r['mitigation'])}" if r.get("mitigation") else "") + "</div>" for r in rs))
    ds = [d for d in arch.get("decisions", []) if n["id"] in d["nodes"]]
    if ds:
        h.append("<h2>Decisiones</h2>" + "".join(f"<div class='d'><b>{esc(d['title'])}{ev(d)}</b><span>Por qué:</span> {gloss(d['why'])}" + (f"<br><span>Se descartó:</span> {gloss(d['rejected'])}" if d.get("rejected") else "") + (f"<br><span>A cambio de:</span> {gloss(d['cost'])}" if d.get("cost") else "") + (f"<br><span>De dónde sale:</span> {esc(d['source'])}" if d.get("source") else "") + (f"<br><span class='warn'>El documento dice otra cosa:</span> {gloss(d['doc'])}" if d.get("doc") else "") + "</div>" for d in ds))
    if code.get(n["id"]):
        h.append("<h2>Código</h2>")
        for a in code[n["id"]]:
            if a.get("missing"): h.append(f"<p class='path'>{esc(a['path'])}<span class='b stale'>no encontrado</span></p>"); continue
            h.append(f"<p class='path'>{esc(a['path'])}:{a['line']}{'<span class=\"b stale\">el código cambió</span>' if a['stale'] else ''} {esc(a['note'])}</p><pre>{esc(a['text'])}</pre>")
    link = [f"<li>→ <code>{esc(nodes[e['to']]['title'])}</code> {esc(e.get('label',''))}</li>" for e in edges if e["from"] == n["id"]] + [f"<li>← <code>{esc(nodes[e['from']]['title'])}</code> {esc(e.get('label',''))}</li>" for e in edges if e["to"] == n["id"]]
    if link: h.append("<h2>Conexiones</h2><ul>" + "".join(link) + "</ul>")
    qs = [c for c in arch.get("cards", []) if c["piece"] == n["id"]]
    if qs: h.append("<h2>Preguntas que se responden aquí</h2><ul>" + "".join(f"<li class='q'>{esc(c['q'])}<br><i>{esc(c['a'])}</i></li>" for c in qs) + "</ul>")
    return "".join(h) + "</div>"

def mutations(old, new):
    """What changed between two versions of arch.json, as short lines a person can read."""
    out = []
    def by(items, key): return {key(x): x for x in items}
    for label, key, name in (("pieza", lambda x: x["id"], lambda x: x.get("title", x["id"])), ("tarjeta", lambda x: x["id"], lambda x: x.get("q", "")), ("decisión", lambda x: x["id"], lambda x: x.get("title", "")), ("riesgo", lambda x: x["id"], lambda x: x.get("title", "")), ("término", lambda x: x["id"], lambda x: x.get("term", "")), ("recorrido", lambda x: x["id"], lambda x: x.get("title", ""))):
        field = {"pieza": "nodes", "tarjeta": "cards", "decisión": "decisions", "riesgo": "risks", "término": "glossary", "recorrido": "walkthroughs"}[label]
        a, b = by(old.get(field, []), key), by(new.get(field, []), key)
        out += [{"op": "add", "what": label, "id": k, "text": name(b[k])} for k in b if k not in a]
        out += [{"op": "remove", "what": label, "id": k, "text": name(a[k])} for k in a if k not in b]
        for k in b:
            if k in a and a[k] != b[k]:
                fields = sorted(f for f in set(a[k]) | set(b[k]) if a[k].get(f) != b[k].get(f))
                out.append({"op": "change", "what": label, "id": k, "text": f"{name(b[k])}: {', '.join(fields)}"})
    ek = lambda e: f"{e['from']}→{e['to']}"
    a, b = by(old.get("edges", []), ek), by(new.get("edges", []), ek)
    out += [{"op": "add", "what": "flecha", "id": k, "text": b[k].get("label", "")} for k in b if k not in a]
    out += [{"op": "remove", "what": "flecha", "id": k, "text": a[k].get("label", "")} for k in a if k not in b]
    out += [{"op": "change", "what": "flecha", "id": k, "text": b[k].get("label", "")} for k in b if k in a and a[k] != b[k]]
    return out

def build(folder, accept):
    arch, mpath, lpath = load(folder), os.path.join(folder, "map.json"), os.path.join(folder, "arch.lock.json")
    mp = json.load(open(mpath))
    bad = check(arch, mp)
    if bad: fail(bad)
    lock = json.load(open(lpath)) if os.path.exists(lpath) else {}
    code = read_code(arch, lock, accept)
    existing = {s["id"]: s for s in mp["screens"]}
    placeholder = next(os.path.join(folder, s["image"]) for s in mp["screens"] if s.get("meta", {}).get("kind") == "piece")
    for n in arch["nodes"]:
        src = os.path.join(folder, "screens-src", n["id"] + ".html")
        text = page(n, arch, code, arch["edges"])
        if n["id"] not in existing:
            tmp = os.path.join(folder, "_new.html"); open(tmp, "w").write(text)
            r = subprocess.run([sys.executable, FLOWMAP, "add", folder, "--id", n["id"], "--title", n["title"], "--flow", n["view"], "--image", placeholder, "--html", tmp, "--description", n["summary"]], capture_output=True, text=True)
            os.remove(tmp)
            if r.returncode: sys.exit(f"could not add {n['id']}: {r.stderr[-300:]}")
        else:
            open(src, "w").write(text)
    mp = json.load(open(mpath))
    ids = {n["id"] for n in arch["nodes"]}
    for s in mp["screens"]:
        n = next((x for x in arch["nodes"] if x["id"] == s["id"]), None)
        if not n: continue
        anchors = code.get(n["id"], [])
        rs = sorted((r["severity"] for r in arch.get("risks", []) if n["id"] in r["nodes"]), key=SEVERITY.index)
        s["title"], s["description"] = n["title"], n["summary"]
        s["meta"] = {"kind": "piece", "type": n["type"], "lines": n.get("lines", []), "graphic": False, "media": n.get("media", []), "tags": n.get("tags", []),
                     **({"highlight": True} if n.get("highlight") else {}), **({"stale": True} if any(a["stale"] for a in anchors) else {}),
                     **({"risk": rs[0], "risks": len(rs)} if rs else {})}
    mp["edges"] = [e for e in mp["edges"] if not (e["from"] in ids and e["to"] in ids)] + [{"from": e["from"], "to": e["to"], "action": e.get("label", ""), "kind": e.get("kind", "call"), "highlight": bool(e.get("highlight"))} for e in arch["edges"]]
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")
    changed = [{**m, "at": now} for m in mutations(lock["arch"], arch)] if "arch" in lock else []
    log = (changed + lock.get("changes", []))[:200]
    mp.setdefault("meta", {}).update(walkthroughs=arch.get("walkthroughs", []), cards=arch.get("cards", []), glossary=arch.get("glossary", []), decisions=arch.get("decisions", []), risks=arch.get("risks", []), changes=log[:60])
    json.dump(mp, open(mpath, "w"), ensure_ascii=False, indent=2)
    lock.update(arch=arch, changes=log)
    json.dump(lock, open(lpath, "w"), ensure_ascii=False, indent=1)
    stale = [f"{k} ({a['path']})" for k, v in code.items() for a in v if a["stale"]]
    print(f"built {len(arch['nodes'])} pieces, {len(arch['edges'])} arrows · {len(arch.get('walkthroughs', []))} walkthroughs · {len(arch.get('cards', []))} cards · {len(arch.get('glossary', []))} terms · {len(arch.get('decisions', []))} decisions · {len(arch.get('risks', []))} risks")
    print(f"changes since the last build: {len(changed)}" + "".join(f"\n  {m['op']} {m['what']} {m['id']}" for m in changed[:12]))
    if stale: print("code changed under:", ", ".join(stale), "\n  review those pieces, then run build --accept")

if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("build", "check"): sys.exit(__doc__)
    if sys.argv[1] == "check":
        bad = check(load(sys.argv[2]), json.load(open(os.path.join(sys.argv[2], "map.json"))))
        fail(bad) if bad else print("ok")
    else:
        build(sys.argv[2], "--accept" in sys.argv)
