"""Minimal PostgREST client.

Deliberately not supabase-py: ml/ needs exactly two verbs (paged select,
insert) and adding a client library to reach them would be the largest
dependency in requirements.txt. The service-role key used here bypasses RLS, so
this module is only ever invoked by an operator running a batch job — never
from the request path.
"""

from __future__ import annotations

import json
import time
from typing import Any, Callable, Iterable

import requests

PAGE_SIZE = 1000
RETRIES = 4          # a batch job over a remote database; a read timeout is not a failure
BACKOFF_SECONDS = 2.0


def _with_retry(fn: Callable[[], requests.Response], what: str) -> requests.Response:
    last: Exception | None = None
    for attempt in range(RETRIES):
        try:
            return fn()
        except (requests.Timeout, requests.ConnectionError) as exc:
            last = exc
            if attempt < RETRIES - 1:
                time.sleep(BACKOFF_SECONDS * (2 ** attempt))
    raise PostgrestError(f"{what}: network failure after {RETRIES} attempts: {last}")


class PostgrestError(RuntimeError):
    pass


class Client:
    def __init__(self, url: str, service_key: str, timeout: int = 60):
        if not url or not service_key:
            raise PostgrestError(
                "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing. "
                "ml/ reads them from web/.env.local — see ml/README.md."
            )
        self.base = url.rstrip("/") + "/rest/v1/"
        self.timeout = timeout
        self._session = requests.Session()
        self._session.headers.update({
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        })

    def select(self, table: str, columns: Iterable[str], order: str | None = None) -> list[dict]:
        """Fetch every row, paging through PostgREST's row cap.

        `columns` is an allow-list: asking for `*` would mean a column added
        upstream lands in a snapshot without anyone deciding it should.
        """
        cols = ",".join(columns)
        out: list[dict] = []
        offset = 0
        while True:
            params = {"select": cols}
            if order:
                params["order"] = order
            lo, hi = offset, offset + PAGE_SIZE - 1
            resp = _with_retry(
                lambda: self._session.get(
                    self.base + table,
                    params=params,
                    headers={"Range-Unit": "items", "Range": f"{lo}-{hi}"},
                    timeout=self.timeout,
                ),
                f"select {table}",
            )
            if resp.status_code not in (200, 206):
                raise PostgrestError(f"select {table}: {resp.status_code} {resp.text[:200]}")
            batch = resp.json()
            out.extend(batch)
            if len(batch) < PAGE_SIZE:
                return out
            offset += PAGE_SIZE

    def insert(self, table: str, rows: list[dict], returning: bool = True) -> list[dict]:
        if not rows:
            return []
        headers = {"Prefer": "return=representation" if returning else "return=minimal"}
        body = json.dumps(rows, default=str)
        resp = _with_retry(
            lambda: self._session.post(self.base + table, headers=headers, data=body, timeout=self.timeout),
            f"insert {table}",
        )
        if resp.status_code not in (200, 201, 204):
            raise PostgrestError(f"insert {table}: {resp.status_code} {resp.text[:400]}")
        return resp.json() if returning and resp.content else []

    def update(self, table: str, match: dict[str, Any], patch: dict) -> None:
        params = {k: f"eq.{v}" for k, v in match.items()}
        body = json.dumps(patch, default=str)
        resp = _with_retry(
            lambda: self._session.patch(
                self.base + table, params=params, headers={"Prefer": "return=minimal"},
                data=body, timeout=self.timeout,
            ),
            f"update {table}",
        )
        if resp.status_code not in (200, 204):
            raise PostgrestError(f"update {table}: {resp.status_code} {resp.text[:200]}")


def from_env(env: dict[str, str]) -> Client:
    return Client(
        env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL", ""),
        env.get("SUPABASE_SERVICE_ROLE_KEY", ""),
    )
