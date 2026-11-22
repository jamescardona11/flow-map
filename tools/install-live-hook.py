#!/usr/bin/env python3
"""Adds the hooks of the live session maps to the settings of Claude Code: SessionStart, Stop, SessionEnd and PreCompact.

Usage: install-live-hook.py [--settings PATH] [--folder PATH] [--apply]

Without --apply it only shows what it would change. With it, the settings file is copied to `<file>.bak-<time>` first, and the hook is
added once for each event: running it again changes nothing. If a hook is there with another command, it is replaced, so that moving the
maps or a new version of the hooks needs only this script. Other hooks and settings are kept; the file is written back with 2-space indentation.
"""
import argparse, json, os, shutil, sys, time

DEFAULT_FOLDER = "~/.flow-map/maps/sessions"
SCRIPT = "~/.claude/skills/flow-map/scripts/flowmap.py"
MARK = "flowmap.py live"


# what each event does: SessionStart finds or starts the map; Stop leaves a notice; SessionEnd and PreCompact leave one that is due at once
EVENTS = {"SessionStart": "--start", "Stop": "--notify", "SessionEnd": "--final", "PreCompact": "--final"}


def entry(folder, flag="--start"):
    return {"hooks": [{"type": "command", "command": f"python3 {SCRIPT} live {folder} {flag}"}]}


def add(settings, folder):
    """Adds the hooks to `settings`, or points the ones that are there at `folder`; returns False when nothing changes."""
    changed = False
    for event, flag in EVENTS.items():
        groups = settings.setdefault("hooks", {}).setdefault(event, [])
        command = entry(folder, flag)["hooks"][0]["command"]
        ours = [h for g in groups for h in g.get("hooks", []) if MARK in h.get("command", "")]
        if not ours:
            groups.append(entry(folder, flag))
            changed = True
        for h in ours:
            if h["command"] != command: h["command"], changed = command, True
    return changed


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
    print("hooks to add or update:\n" + "\n".join(f"  {event}: python3 {SCRIPT} live {args.folder} {flag}" for event, flag in EVENTS.items()))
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
