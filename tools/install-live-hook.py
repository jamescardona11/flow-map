#!/usr/bin/env python3
"""Adds the SessionStart hook of the live session maps to the settings of Claude Code.

Usage: install-live-hook.py [--settings PATH] [--folder PATH] [--apply]

Without --apply it only shows what it would add. With it, the settings file is copied to `<file>.bak-<time>` first, and the hook is
added once: running it again changes nothing. Other hooks and settings are kept; the file is written back with 2-space indentation.
"""
import argparse, json, os, shutil, sys, time

DEFAULT_FOLDER = "~/j11/flow-maps/sessions"
SCRIPT = "~/.claude/skills/flow-map/scripts/flowmap.py"
MARK = "flowmap.py live"


def entry(folder):
    return {"hooks": [{"type": "command", "command": f"python3 {SCRIPT} live {folder} --start"}]}


def add(settings, folder):
    """Adds the hook to `settings`; returns False when it was already there."""
    groups = settings.setdefault("hooks", {}).setdefault("SessionStart", [])
    if any(MARK in h.get("command", "") for g in groups for h in g.get("hooks", [])): return False
    groups.append(entry(folder))
    return True


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--settings", default="~/.claude/settings.json")
    p.add_argument("--folder", default=DEFAULT_FOLDER, help="where the maps of the sessions are kept")
    p.add_argument("--apply", action="store_true", help="write the change (without it, only show it)")
    args = p.parse_args(argv)
    path = os.path.expanduser(args.settings)
    try:
        with open(path, encoding="utf-8") as f: settings = json.load(f)
    except FileNotFoundError: settings = {}
    except ValueError as error:
        print(f"error: {path} is not valid JSON ({error}); nothing was changed", file=sys.stderr)
        return 1
    if not add(settings, args.folder):
        print("already installed: nothing to change")
        return 0
    print("hook to add under hooks.SessionStart:\n" + json.dumps(entry(args.folder), indent=2))
    if not args.apply:
        print(f"\nnothing written. To add it to {path}, run again with --apply")
        return 0
    if os.path.exists(path): shutil.copy2(path, f"{path}.bak-{time.strftime('%Y%m%d-%H%M%S')}")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: json.dump(settings, f, ensure_ascii=False, indent=2); f.write("\n")
    os.replace(tmp, path)
    print(f"\nadded to {path}. Open a new Claude session to start using it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
