#!/usr/bin/env python3
# FILE #920 · Copy Supabase data into the Hostinger MySQL database · see docs/FILE-MAP.md
"""
CRDC: copy the Supabase (PostgreSQL) data into the Hostinger MySQL schema.

Reads every table that database/mysql/schema.sql defines from the Supabase
database (read-only: it only runs SELECT), plus the login accounts from
auth.users, and writes ONE .sql file of INSERT statements that can be imported
into the new MySQL database (phpMyAdmin on Hostinger, or the mysql client).
Optionally downloads the stored files (media and uploads buckets) and checks
row counts after the import.

Nothing is written to Supabase, and nothing is sent to MySQL except by the
`verify` command, which also only runs SELECT COUNT(*).

Usage
  pip install "psycopg[binary]" pymysql        # pymysql only for `verify`

  # 1. Export (PG_URL = the Supabase connection string, Session pooler, with password)
  python3 database/migrate/supabase_to_mysql.py export --pg-url "$PG_URL" --out crdc-data.sql

  # 2. Import into an EMPTY database that already has database/mysql/schema.sql:
  mysql -h 127.0.0.1 -u USER -p DBNAME < crdc-data.sql     (or phpMyAdmin > Import)

  # 3. Optional: download stored files (needs the service_role key; keep it private)
  python3 database/migrate/supabase_to_mysql.py files --pg-url "$PG_URL" \
      --supabase-url https://<ref>.supabase.co --service-key "$SERVICE_KEY" --dest ./storage

  # 4. Check row counts match
  python3 database/migrate/supabase_to_mysql.py verify --pg-url "$PG_URL" --mysql-url "mysql://USER:PASS@HOST:3306/DBNAME"

Never commit the exported .sql file or the downloaded files: they hold
customer data and password hashes.
"""
from __future__ import annotations

import argparse
import datetime as dt
import decimal
import json
import os
import sys
import urllib.parse
import urllib.request
import uuid

# Parents before children, so foreign keys are satisfied while inserting.
TABLES = [
    "role_permissions",
    "profiles",
    "site_settings",
    "entries",
    "service_categories",
    "services",
    "booking_settings",
    "availability_rules",
    "availability_exceptions",
    "bookings",
    "artworks",
    "orders",
    "requests",
    "quotes",
    "quote_payments",
    "request_updates",
    "courses",
    "course_registrations",
    "payments",
    "invoices",
    "notifications",
    "newsletter_subscribers",
    "page_views",
    "audit_log",
]

# Supabase auth.users column -> MySQL users column
USER_COLUMNS = {
    "id": "id",
    "email": "email",
    "encrypted_password": "password_hash",
    "email_confirmed_at": "email_confirmed_at",
    "raw_user_meta_data": "user_metadata",
    "last_sign_in_at": "last_sign_in_at",
    "created_at": "created_at",
    "updated_at": "updated_at",
}

# Tables whose ids are AUTO_INCREMENT in MySQL; the counter is reset after import.
SERIAL_TABLES = ["page_views", "audit_log"]


# ------------------------------------------------------------------ values --
def sql_string(s: str) -> str:
    """Quote a string for MySQL (default sql_mode, backslash escapes on)."""
    out = (
        s.replace("\\", "\\\\")
        .replace("'", "\\'")
        .replace("\x00", "\\0")
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("\x1a", "\\Z")
    )
    return "'" + out + "'"


def to_utc(value: dt.datetime) -> str:
    if value.tzinfo is not None:
        value = value.astimezone(dt.timezone.utc).replace(tzinfo=None)
    return value.strftime("%Y-%m-%d %H:%M:%S.%f")


def sql_value(value, json_column: bool) -> str:
    if value is None:
        return "NULL"
    if json_column or isinstance(value, (dict, list)):
        # jsonb arrives as dict/list, text[] as list; both become JSON text
        return sql_string(json.dumps(value, ensure_ascii=False, separators=(",", ":")))
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, decimal.Decimal)):
        return str(value)
    if isinstance(value, float):
        return repr(value)
    if isinstance(value, uuid.UUID):
        return sql_string(str(value))
    if isinstance(value, dt.datetime):
        return sql_string(to_utc(value))
    if isinstance(value, (dt.date, dt.time)):
        return sql_string(value.isoformat())
    if isinstance(value, (bytes, memoryview)):
        return "0x" + bytes(value).hex()
    return sql_string(str(value))


# -------------------------------------------------------------- postgres --
def pg_connect(url: str):
    try:
        import psycopg
    except ImportError:
        sys.exit('psycopg is missing: pip install "psycopg[binary]"')
    conn = psycopg.connect(url, autocommit=False)
    # Read-only and one consistent snapshot for the whole export.
    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    conn.execute("SET TIME ZONE 'UTC'")
    return conn


def pg_columns(conn, schema: str, table: str) -> list[tuple[str, str]]:
    rows = conn.execute(
        "select column_name, udt_name from information_schema.columns "
        "where table_schema = %s and table_name = %s order by ordinal_position",
        (schema, table),
    ).fetchall()
    return [(r[0], r[1]) for r in rows]


def pg_count(conn, schema: str, table: str) -> int:
    return conn.execute(f'select count(*) from "{schema}"."{table}"').fetchone()[0]


# ----------------------------------------------------------------- export --
def insert_statements(table: str, columns: list[str], json_cols: set[str], rows, batch: int = 100):
    cols = ", ".join(f"`{c}`" for c in columns)
    for i in range(0, len(rows), batch):
        chunk = rows[i : i + batch]
        values = ",\n  ".join(
            "(" + ", ".join(sql_value(v, c in json_cols) for c, v in zip(columns, row)) + ")" for row in chunk
        )
        yield f"INSERT INTO `{table}` ({cols}) VALUES\n  {values};\n"


def export(args) -> None:
    conn = pg_connect(args.pg_url)
    counts: dict[str, int] = {}
    out_lines: list[str] = [
        "-- CRDC data exported from Supabase on " + dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC") + "\n",
        "-- Contains customer data and password hashes: keep private, never commit.\n",
        "-- Import into a database that already has database/mysql/schema.sql.\n",
        "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;\nSET time_zone = '+00:00';\n",
        "SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO';\n",
        "SET FOREIGN_KEY_CHECKS = 0;\nSTART TRANSACTION;\n\n",
        "-- Clear the default rows schema.sql adds, so the copied ones replace them.\n",
    ]
    for table in reversed(TABLES):
        out_lines.append(f"DELETE FROM `{table}`;\n")
    out_lines.append("DELETE FROM `users`;\n\n")

    # Login accounts
    user_cols = [c for c, _ in pg_columns(conn, "auth", "users")]
    src = [c for c in USER_COLUMNS if c in user_cols]
    missing = [c for c in ("id", "email") if c not in src]
    if missing:
        sys.exit(f"auth.users has no {missing} column")
    order = "created_at nulls first, id" if "created_at" in src else "id"
    rows = conn.execute(f'select {", ".join(chr(34) + c + chr(34) for c in src)} from auth.users order by {order}').fetchall()
    counts["users"] = len(rows)
    out_lines.append(f"-- users ({len(rows)} rows)\n")
    out_lines.extend(insert_statements("users", [USER_COLUMNS[c] for c in src], {"user_metadata"}, rows))
    out_lines.append("\n")

    for table in TABLES:
        cols = pg_columns(conn, "public", table)
        if not cols:
            sys.exit(f"Table public.{table} not found in Supabase")
        names = [c for c, _ in cols]
        json_cols = {c for c, t in cols if t in ("json", "jsonb") or t.startswith("_")}
        order = "id" if "id" in names else names[0]
        rows = conn.execute(
            f'select {", ".join(chr(34) + c + chr(34) for c in names)} from public."{table}" order by "{order}"'
        ).fetchall()
        counts[table] = len(rows)
        out_lines.append(f"-- {table} ({len(rows)} rows)\n")
        out_lines.extend(insert_statements(table, names, json_cols, rows))
        out_lines.append("\n")

    # Invoice numbering continues where Postgres left off
    seq = conn.execute(
        "select case when is_called then last_value else 0 end from public.invoice_seq"
    ).fetchone()[0] if conn.execute("select to_regclass('public.invoice_seq')").fetchone()[0] else 0
    out_lines.append(f"INSERT INTO `counters` (name, value) VALUES ('invoice', {int(seq)}) ON DUPLICATE KEY UPDATE value = {int(seq)};\n")
    for table in SERIAL_TABLES:
        out_lines.append(f"-- next id for {table} is set from MAX(id) automatically by InnoDB\n")

    out_lines.append("\nCOMMIT;\nSET FOREIGN_KEY_CHECKS = 1;\n")
    conn.rollback()
    conn.close()

    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.writelines(out_lines)
    try:
        os.chmod(args.out, 0o600)
    except OSError:
        pass

    width = max(len(t) for t in counts)
    print(f"Wrote {args.out}")
    for table, n in counts.items():
        print(f"  {table.ljust(width)}  {n}")
    print(f"  {'invoice counter'.ljust(width)}  {seq}")


# ------------------------------------------------------------------ files --
def safe_join(root: str, *parts: str) -> str:
    path = os.path.realpath(os.path.join(root, *parts))
    if not path.startswith(os.path.realpath(root) + os.sep):
        raise ValueError(f"unsafe path: {parts}")
    return path


def files(args) -> None:
    conn = pg_connect(args.pg_url)
    objects = conn.execute(
        "select bucket_id, name from storage.objects where bucket_id in ('media', 'uploads') order by bucket_id, name"
    ).fetchall()
    conn.rollback()
    conn.close()
    base = args.supabase_url.rstrip("/")
    os.makedirs(args.dest, exist_ok=True)
    ok = 0
    for bucket, name in objects:
        target = safe_join(args.dest, bucket, *name.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        url = f"{base}/storage/v1/object/{bucket}/{urllib.parse.quote(name)}"
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {args.service_key}", "apikey": args.service_key})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp, open(target, "wb") as fh:
                fh.write(resp.read())
            ok += 1
            print(f"  {bucket}/{name}")
        except Exception as exc:  # report and continue with the rest
            print(f"  FAILED {bucket}/{name}: {exc}", file=sys.stderr)
    print(f"Downloaded {ok} of {len(objects)} files into {args.dest}")
    if ok != len(objects):
        sys.exit(1)


# ----------------------------------------------------------------- verify --
def verify(args) -> None:
    try:
        import pymysql
    except ImportError:
        sys.exit("pymysql is missing: pip install pymysql")
    conn = pg_connect(args.pg_url)
    u = urllib.parse.urlparse(args.mysql_url)
    my = pymysql.connect(host=u.hostname, port=u.port or 3306, user=urllib.parse.unquote(u.username or ""),
                         password=urllib.parse.unquote(u.password or ""), database=u.path.lstrip("/"), charset="utf8mb4")
    bad = 0
    with my.cursor() as cur:
        pairs = [("users", pg_count(conn, "auth", "users"))]
        pairs += [(t, pg_count(conn, "public", t)) for t in TABLES]
        for table, expected in pairs:
            cur.execute(f"SELECT COUNT(*) FROM `{table}`")
            got = cur.fetchone()[0]
            flag = "ok" if got == expected else "MISMATCH"
            bad += got != expected
            print(f"  {table.ljust(24)} supabase {expected:>6}   mysql {got:>6}   {flag}")
    conn.rollback()
    conn.close()
    my.close()
    if bad:
        sys.exit(f"{bad} table(s) differ")
    print("All row counts match.")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("export", help="write the MySQL import file")
    e.add_argument("--pg-url", required=True)
    e.add_argument("--out", required=True)
    f = sub.add_parser("files", help="download stored files")
    f.add_argument("--pg-url", required=True)
    f.add_argument("--supabase-url", required=True)
    f.add_argument("--service-key", required=True)
    f.add_argument("--dest", required=True)
    v = sub.add_parser("verify", help="compare row counts")
    v.add_argument("--pg-url", required=True)
    v.add_argument("--mysql-url", required=True)
    args = p.parse_args()
    {"export": export, "files": files, "verify": verify}[args.cmd](args)


if __name__ == "__main__":
    main()
