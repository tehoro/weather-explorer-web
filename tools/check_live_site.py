"""Check that GitHub Pages serves what a deploy uploaded.

Pages has twice reported a deployment as successful while serving something else: on 10 Nov 2026
it kept the old site, and on 13 Dec 2026 it served six files (style.css, 3d/app3d.js, icons, tilt
data) as empty, although the uploaded artifact was complete. This compares the live feed with the
deployed one and every static file's size with the size it had in the artifact.

  python3 tools/check_live_site.py manifest     print the manifest for site/ (run before upload)
  python3 tools/check_live_site.py check        poll the live site until it matches (exit 0) or
                                                10 minutes pass (exit 1)

Environment for check: MANIFEST (the JSON printed by manifest), RUN (makes request URLs unique, so
no cache answers for Pages), SITE (default https://weatherexplorer.neilgordon.me).

The manifest is {"feed": sha256 of data/feed.json, "files": {path: size}} for the files tracked
in git under site/ (not data/ or relief/), measured after the release stamp, as uploaded.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SITE = os.environ.get("SITE", "https://weatherexplorer.neilgordon.me").rstrip("/")
TRIES, WAIT = 20, 30   # 10 minutes


def manifest() -> dict:
    tracked = subprocess.run(["git", "ls-files", "site"], capture_output=True, text=True, check=True)
    files = {}
    for line in tracked.stdout.splitlines():
        rel = line.removeprefix("site/")
        if rel.split("/")[0] in ("data", "relief") or not Path(line).is_file():
            continue
        files[rel] = Path(line).stat().st_size
    feed = hashlib.sha256(Path("site/data/feed.json").read_bytes()).hexdigest()
    return {"feed": feed, "files": files}


def get(path: str, tag: str) -> bytes | None:
    req = urllib.request.Request(f"{SITE}/{path}?run={tag}", headers={"User-Agent": "deploy-check"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()
    except OSError:
        return None


def differences(want: dict, tag: str) -> list[str]:
    paths = ["data/feed.json", *want["files"]]
    with ThreadPoolExecutor(8) as ex:
        bodies = dict(zip(paths, ex.map(lambda p: get(p, tag), paths)))
    out = []
    feed = bodies["data/feed.json"]
    if feed is None or hashlib.sha256(feed).hexdigest() != want["feed"]:
        out.append("data/feed.json differs from the deployed feed")
    for path, size in want["files"].items():
        body = bodies[path]
        if body is None:
            out.append(f"{path}: not served")
        elif len(body) != size:
            out.append(f"{path}: {len(body)} bytes served, {size} deployed")
    return out


def check() -> int:
    want = json.loads(os.environ["MANIFEST"])
    run = os.environ.get("RUN", str(int(time.time())))
    for i in range(1, TRIES + 1):
        diff = differences(want, f"{run}-{i}")
        if not diff:
            print(f"live site matches: feed and {len(want['files'])} files")
            return 0
        if i < TRIES:
            time.sleep(WAIT)
    for line in diff:
        print(line)
    print(f"::warning::the live site still differs after {TRIES * WAIT // 60} min ({len(diff)} problems)")
    return 1


if __name__ == "__main__":
    if sys.argv[1:] == ["manifest"]:
        print(json.dumps(manifest(), separators=(",", ":")))
    elif sys.argv[1:] == ["check"]:
        sys.exit(check())
    else:
        sys.exit(__doc__)
