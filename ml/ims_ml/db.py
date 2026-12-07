"""Minimal client for the platform's own PostgreSQL database.

ml/ needs three verbs — select every row of an allow-listed column set, insert,
and update by key — and this module provides exactly those, over a direct
connection to the local database (backend/.env: IMS_DB_URL, IMS_DB_USERNAME,
IMS_DB_PASSWORD).

It used to call Supabase's REST API. The platform's data must stay on servers in
Rwanda, so the cloud project was decommissioned; like the backend's
DataResidencyGuard, this client refuses any database host that is not approved
(IMS_DB_ALLOWED_HOSTS, default this machine) and every hosted service abroad.

The connection uses the database owner's credentials, which bypass row-level
security, so this module is only ever invoked by an operator running a batch
job — never from the request path.
"""

from __future__ import annotations

from typing import Any, Iterable
from urllib.parse import urlparse

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb
from psycopg.types.string import StrDumperUnknown

FOREIGN_SUFFIXES = (".supabase.co", ".supabase.com", ".supabase.net", ".neon.tech", ".rds.amazonaws.com",
                    ".azure.com", ".aivencloud.com", ".render.com", ".railway.app")


class DbError(RuntimeError):
    pass


# The old name, kept so callers catching it keep working.
PostgrestError = DbError


def _approved(host: str, allowed: str) -> None:
    h = (host or "").lower()
    if not h:
        raise DbError("IMS_DB_URL is missing or unreadable — see backend/.env.")
    if h.endswith(FOREIGN_SUFFIXES):
        raise DbError(f"Database host {host} is a hosted service outside Rwanda; refusing to connect.")
    approved = {a.strip().lower() for a in allowed.split(",") if a.strip()}
    if h not in approved:
        raise DbError(f"Database host {host} is not in IMS_DB_ALLOWED_HOSTS {sorted(approved)}.")


class Client:
    def __init__(self, jdbc_url: str, user: str, password: str, allowed_hosts: str = "localhost,127.0.0.1,::1"):
        if not jdbc_url or not user:
            raise DbError("IMS_DB_URL / IMS_DB_USERNAME missing. ml/ reads them from backend/.env — see ml/README.md.")
        u = urlparse(jdbc_url[5:] if jdbc_url.startswith("jdbc:") else jdbc_url)
        _approved(u.hostname or "", allowed_hosts)
        try:
            self.conn = psycopg.connect(host=u.hostname, port=u.port or 5432, dbname=u.path.lstrip("/"),
                                        user=user, password=password, autocommit=True, connect_timeout=15)
        except psycopg.Error as exc:
            raise DbError(f"could not connect to {u.hostname}:{u.port}: {exc}") from exc
        # Send text parameters untyped, as the REST API did, so the server infers
        # enum and other column types ("column is of type user_role ..." otherwise).
        self.conn.adapters.register_dumper(str, StrDumperUnknown)

    def select(self, table: str, columns: Iterable[str], order: str | None = None) -> list[dict]:
        """Every row of `table`, limited to an allow-list of columns.

        Asking for `*` would mean a column added upstream lands in a snapshot
        without anyone deciding it should.
        """
        cols = list(columns)
        query = sql.SQL("SELECT {} FROM {}").format(
            sql.SQL(", ").join(sql.Identifier(c) for c in cols), sql.Identifier(table))
        if order:
            col, _, direction = order.partition(".")
            query += sql.SQL(" ORDER BY {} {}").format(
                sql.Identifier(col), sql.SQL("DESC" if direction.lower() == "desc" else "ASC"))
        try:
            with self.conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
                cur.execute(query)
                return [dict(r) for r in cur.fetchall()]
        except psycopg.Error as exc:
            raise DbError(f"select {table}: {exc}") from exc

    def insert(self, table: str, rows: list[dict], returning: bool = True) -> list[dict]:
        if not rows:
            return []
        cols = list(rows[0].keys())
        query = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
            sql.Identifier(table), sql.SQL(", ").join(sql.Identifier(c) for c in cols),
            sql.SQL(", ").join(sql.Placeholder() for _ in cols))
        if returning:
            query += sql.SQL(" RETURNING *")
        out: list[dict] = []
        try:
            with self.conn.transaction(), self.conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
                for row in rows:
                    cur.execute(query, [_value(row.get(c)) for c in cols])
                    if returning:
                        out.append(dict(cur.fetchone()))
        except psycopg.Error as exc:
            raise DbError(f"insert {table}: {exc}") from exc
        return out

    def update(self, table: str, match: dict[str, Any], patch: dict) -> None:
        query = sql.SQL("UPDATE {} SET {} WHERE {}").format(
            sql.Identifier(table),
            sql.SQL(", ").join(sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder()) for k in patch),
            sql.SQL(" AND ").join(sql.SQL("{} = {}").format(sql.Identifier(k), sql.Placeholder()) for k in match))
        try:
            with self.conn.cursor() as cur:
                cur.execute(query, [_value(v) for v in patch.values()] + [_value(v) for v in match.values()])
        except psycopg.Error as exc:
            raise DbError(f"update {table}: {exc}") from exc


def _value(v: Any) -> Any:
    """JSON-shaped values go to jsonb columns as JSON, as the REST API sent them."""
    return Jsonb(v) if isinstance(v, (dict, list)) else v


def from_env(env: dict[str, str]) -> Client:
    return Client(env.get("IMS_DB_URL", ""), env.get("IMS_DB_USERNAME", ""), env.get("IMS_DB_PASSWORD", ""),
                  env.get("IMS_DB_ALLOWED_HOSTS", "localhost,127.0.0.1,::1"))
