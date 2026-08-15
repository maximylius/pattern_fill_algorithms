"""
SQLite connection helper for the (in-progress) persistence layer.

Per DATABASE_ROADMAP.md §0 the eventual model is one SQLite file per "project" —
that concept doesn't exist in the codebase yet (see DATABASE_ROADMAP.md §4). Until
projects land, everything persisted by this session's work goes into a single
default dev database at ``api/db/app.sqlite`` (gitignored — see .gitignore). Tests
must NEVER use this path; they always pass an explicit tempfile path to
``get_connection``/``run_migrations`` instead.
"""
import os
import sqlite3

# api/db/app.sqlite — sibling to this file's package dir.
DEFAULT_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app.sqlite')


def get_connection(db_path: str = None) -> sqlite3.Connection:
    """Open a SQLite connection with sane defaults (foreign keys on, row factory).

    db_path=None uses the default dev database (DEFAULT_DB_PATH). Callers doing
    anything test-related MUST pass an explicit path (e.g. a tempfile) instead.
    """
    path = db_path or DEFAULT_DB_PATH
    os.makedirs(os.path.dirname(path), exist_ok=True) if os.path.dirname(path) else None
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys = ON')
    return conn


def get_db(db_path: str = None) -> sqlite3.Connection:
    """Convenience: open a connection AND ensure migrations are applied.

    Cheap to call per-request (a no-op if already at the latest version) but not
    free — callers that need many round-trips in one request should hold a single
    connection rather than calling this repeatedly.
    """
    from .migrations import run_migrations
    conn = get_connection(db_path)
    run_migrations(conn)
    return conn
