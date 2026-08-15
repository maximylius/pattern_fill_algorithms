"""
Lightweight versioned migration runner (see DATABASE_ROADMAP.md §0 — "a
schema_migrations table + numbered .sql files applied in order at startup"
rather than hand-editing the schema in place, and rather than pulling in
Alembic/Flask-Migrate at this scale).

Migration files live in api/db/migrations/*.sql, named ``NNNN_description.sql``
(4-digit zero-padded version prefix, e.g. ``0001_init.sql``). Each is applied at
most once per database file, in ascending numeric order, inside its own
transaction; the applied version is recorded in ``schema_migrations``.
"""
import os
import re
import sqlite3

MIGRATIONS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'migrations')

_FILENAME_RE = re.compile(r'^(\d{4})_.*\.sql$')


def _bootstrap_migrations_table(conn: sqlite3.Connection):
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version     INTEGER PRIMARY KEY,
            filename    TEXT NOT NULL,
            applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    conn.commit()


def _discover_migrations() -> list[tuple[int, str, str]]:
    """Return [(version, filename, full_path), ...] sorted by version."""
    if not os.path.isdir(MIGRATIONS_DIR):
        return []
    found = []
    for fn in os.listdir(MIGRATIONS_DIR):
        m = _FILENAME_RE.match(fn)
        if not m:
            continue
        version = int(m.group(1))
        found.append((version, fn, os.path.join(MIGRATIONS_DIR, fn)))
    found.sort(key=lambda t: t[0])
    return found


def applied_versions(conn: sqlite3.Connection) -> set[int]:
    _bootstrap_migrations_table(conn)
    rows = conn.execute('SELECT version FROM schema_migrations').fetchall()
    return {row[0] for row in rows}


def run_migrations(conn: sqlite3.Connection, migrations_dir: str = None) -> list[int]:
    """Apply every not-yet-applied migration, in order. Returns the list of
    newly-applied version numbers (empty if the DB was already current)."""
    _bootstrap_migrations_table(conn)
    already = applied_versions(conn)

    newly_applied = []
    search_dir = migrations_dir or MIGRATIONS_DIR
    if migrations_dir:
        candidates = []
        for fn in os.listdir(search_dir):
            m = _FILENAME_RE.match(fn)
            if m:
                candidates.append((int(m.group(1)), fn, os.path.join(search_dir, fn)))
        candidates.sort(key=lambda t: t[0])
    else:
        candidates = _discover_migrations()

    for version, filename, path in candidates:
        if version in already:
            continue
        with open(path, 'r', encoding='utf-8') as f:
            sql = f.read()
        try:
            conn.executescript(sql)
            conn.execute(
                'INSERT INTO schema_migrations (version, filename) VALUES (?, ?)',
                (version, filename),
            )
            conn.commit()
            newly_applied.append(version)
        except Exception:
            conn.rollback()
            raise
    return newly_applied
