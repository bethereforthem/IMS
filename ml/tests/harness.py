"""A ~50-line test harness, so `pip install -r requirements.txt` stays honest.

pytest is not in requirements.txt because nothing else needs it, and a
verification suite that only runs when a developer has the right extras
installed is a verification suite that does not run.
"""

from __future__ import annotations

import traceback
from dataclasses import dataclass, field


@dataclass
class Result:
    name: str
    passed: bool
    detail: str = ""


@dataclass
class Suite:
    name: str
    results: list[Result] = field(default_factory=list)

    def check(self, ok: bool, name: str, detail: str = "") -> bool:
        self.results.append(Result(name, bool(ok), detail))
        return bool(ok)

    def fail(self, name: str, detail: str) -> None:
        self.results.append(Result(name, False, detail))

    @property
    def ok(self) -> bool:
        return all(r.passed for r in self.results)

    def report(self) -> str:
        lines = []
        for r in self.results:
            mark = "PASS" if r.passed else "FAIL"
            lines.append(f"  [{mark}] {r.name}" + (f"\n         {r.detail}" if r.detail else ""))
        return "\n".join(lines)


def run(tests: list, verbose: bool = True) -> int:
    """Run `(name, fn)` pairs. Returns a process exit code."""
    failures = 0
    for name, fn in tests:
        suite = Suite(name)
        try:
            fn(suite)
        except Exception as exc:  # a raising test is a failing test, not a crash
            suite.fail(f"{name} raised", f"{type(exc).__name__}: {exc}\n"
                                         + "".join(traceback.format_tb(exc.__traceback__))[-800:])
        status = "OK" if suite.ok else "FAILED"
        print(f"\n{name}: {status}")
        if verbose or not suite.ok:
            print(suite.report())
        if not suite.ok:
            failures += 1
    print(f"\n{'=' * 60}")
    print(f"{len(tests) - failures}/{len(tests)} suites passed")
    return 1 if failures else 0
