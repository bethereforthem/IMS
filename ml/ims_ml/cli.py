"""Entrypoint boilerplate: import path and console encoding.

The console bit is not cosmetic. Windows defaults stdout to cp1252, so a box-
drawing character in a progress line raises UnicodeEncodeError and kills a
training run *after* it has done all the work but *before* it writes the report.
Every entrypoint under ml/ calls `init()` first.
"""

from __future__ import annotations

import sys

from . import paths


def init() -> None:
    paths.bootstrap_path()
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            # Redirected to something that cannot be reconfigured; ASCII output
            # still works, so this is not worth failing over.
            pass
