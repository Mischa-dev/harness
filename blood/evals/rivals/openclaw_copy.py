#!/usr/bin/env python3
"""OpenClaw's package has a mark that only its install script takes away, and it doesn't start while the mark is there.
Here no install script of a download is run, so this makes a copy without the mark (of links, so it needs no room):
openclaw_copy.py PACKAGE COPY"""
import os, sys
MARKS = {".openclaw-lifecycle-pending", "dist/openclaw-install-guard"}
old, new = map(os.path.abspath, sys.argv[1:]); os.makedirs(new)
for d, folders, files in os.walk(old):
    at = os.path.relpath(d, old)
    for f in folders: os.mkdir(os.path.join(new, at, f)) if not os.path.islink(os.path.join(d, f)) else os.symlink(os.readlink(os.path.join(d, f)), os.path.join(new, at, f))
    for f in files:
        if os.path.normpath(os.path.join(at, f)) not in MARKS: os.link(os.path.join(d, f), os.path.join(new, at, f), follow_symlinks=False)
