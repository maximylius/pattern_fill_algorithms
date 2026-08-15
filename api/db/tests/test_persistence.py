"""
Tests for api/db — migrations runner + pattern_modules/dependencies persistence.

Run with the project venv:
    api/patterns/Scripts/python.exe -m pytest api/db/tests/test_persistence.py -v
or directly:
    api/patterns/Scripts/python.exe api/db/tests/test_persistence.py

Always uses a tempfile SQLite path — never touches api/db/app.sqlite (the
default dev DB) or any file the running app might use.
"""
import os
import sys
import tempfile
import unittest

# Make `api` importable when run directly (repo root is two levels up from
# api/db/tests/).
_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from api.db.connection import get_connection
from api.db.migrations import run_migrations, applied_versions
from api.db.persistence import (
    save_pattern_module, save_pattern_dependencies, get_pattern_module, get_dependencies,
)


class TestMigrations(unittest.TestCase):
    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix='.sqlite')
        os.close(fd)
        os.remove(self.db_path)  # sqlite3 will (re)create it fresh

    def tearDown(self):
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def test_run_migrations_applies_0001(self):
        conn = get_connection(self.db_path)
        applied = run_migrations(conn)
        self.assertIn(1, applied)
        self.assertEqual(applied_versions(conn), {1})

        tables = {
            r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        for expected in ('schema_migrations', 'smart_shapes', 'shape_modules',
                          'pattern_modules', 'dependencies'):
            self.assertIn(expected, tables)
        conn.close()

    def test_run_migrations_is_idempotent(self):
        conn = get_connection(self.db_path)
        first = run_migrations(conn)
        second = run_migrations(conn)
        self.assertEqual(first, [1])
        self.assertEqual(second, [])  # nothing new to apply
        conn.close()

    def test_migrations_run_inside_transaction_per_file(self):
        # Sanity: schema_migrations row count matches number of migration files
        conn = get_connection(self.db_path)
        run_migrations(conn)
        count = conn.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0]
        self.assertEqual(count, 1)  # only 0001_init.sql exists so far
        conn.close()


class TestPatternModulePersistence(unittest.TestCase):
    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix='.sqlite')
        os.close(fd)
        os.remove(self.db_path)
        self.conn = get_connection(self.db_path)
        run_migrations(self.conn)

    def tearDown(self):
        self.conn.close()
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def test_save_and_reload_round_trip(self):
        pattern_id = 'test-pattern-uuid-1'
        face_elements = {
            'fe1': {'origin': {'type': 'smart', 'shapeName': 'create_ngon', 'args': {'n': 6}}},
            'fe2': {'origin': {'type': 'module', 'chainNode': {'operation': 'buffer'}}},
        }
        save_pattern_module(
            self.conn,
            pattern_id=pattern_id,
            label='My Pattern',
            seed=42,
            proj_meth='homography',
            repetition_group='p2',
            lattice_ref={'shape_id': 'lattice-shape-1'},
            face_elements=face_elements,
            face_element_repetition=['fe1', 'fe2', 'fe1'],
            output_layer_assignment={'layers': [{'layerId': 'L1', 'color': '10 20 30'}], 'rule': 'none'},
            cell_positions=[[0, 0, 0], [0, 1, 0]],
            custom_transforms=None,
            alternate=True,
            alternate_axis='columns',
        )
        save_pattern_dependencies(self.conn, pattern_id, ['fe1', 'fe2', 'fe1', None])

        loaded = get_pattern_module(self.conn, pattern_id)
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded['id'], pattern_id)
        self.assertEqual(loaded['label'], 'My Pattern')
        self.assertEqual(loaded['seed'], 42)
        self.assertEqual(loaded['proj_meth'], 'homography')
        self.assertEqual(loaded['repetition_group'], 'p2')
        self.assertEqual(loaded['lattice'], {'shape_id': 'lattice-shape-1'})
        self.assertEqual(loaded['face_elements'], face_elements)
        self.assertEqual(loaded['face_element_repetition'], ['fe1', 'fe2', 'fe1'])
        self.assertEqual(loaded['output_layer_assignment']['rule'], 'none')
        self.assertEqual(loaded['cell_positions'], [[0, 0, 0], [0, 1, 0]])
        self.assertTrue(loaded['alternate'])
        self.assertEqual(loaded['alternate_axis'], 'columns')

        deps = get_dependencies(self.conn, pattern_id)
        dep_ids = sorted(d['dependency_id'] for d in deps)
        self.assertEqual(dep_ids, ['fe1', 'fe2'])  # deduped, None dropped
        self.assertTrue(all(d['dependency_type'] == 'pattern_module.face_element' for d in deps))

    def test_get_missing_pattern_returns_none(self):
        self.assertIsNone(get_pattern_module(self.conn, 'does-not-exist'))

    def test_update_replaces_row_and_dependencies(self):
        pattern_id = 'test-pattern-uuid-2'
        save_pattern_module(
            self.conn, pattern_id=pattern_id, label='v1',
            face_elements={'a': {}}, face_element_repetition=['a'],
            output_layer_assignment={},
        )
        save_pattern_dependencies(self.conn, pattern_id, ['a'])

        # Re-save with different content (same id) — simulates re-running create-pattern
        save_pattern_module(
            self.conn, pattern_id=pattern_id, label='v2',
            face_elements={'b': {}}, face_element_repetition=['b'],
            output_layer_assignment={},
        )
        save_pattern_dependencies(self.conn, pattern_id, ['b'])

        loaded = get_pattern_module(self.conn, pattern_id)
        self.assertEqual(loaded['label'], 'v2')
        self.assertEqual(loaded['face_elements'], {'b': {}})

        deps = get_dependencies(self.conn, pattern_id)
        self.assertEqual([d['dependency_id'] for d in deps], ['b'])

        # Only one row should exist total (no duplicate on conflict)
        count = self.conn.execute('SELECT COUNT(*) FROM pattern_modules WHERE id=?',
                                   (pattern_id,)).fetchone()[0]
        self.assertEqual(count, 1)

    def test_recursive_dependency_query(self):
        # Sanity check that DATABASE_ROADMAP.md §0's "WITH RECURSIVE over
        # dependencies" approach actually works against this schema.
        save_pattern_module(self.conn, pattern_id='root', face_elements={}, face_element_repetition=[],
                             output_layer_assignment={})
        self.conn.executemany(
            "INSERT INTO dependencies (dependent_id, dependency_id, dependency_type) VALUES (?, ?, ?)",
            [
                ('root', 'child1', 'pattern_module.face_element'),
                ('child1', 'grandchild1', 'shape_module.shape'),
            ],
        )
        self.conn.commit()

        rows = self.conn.execute(
            """
            WITH RECURSIVE closure(id) AS (
                SELECT ?
                UNION
                SELECT d.dependency_id FROM dependencies d
                JOIN closure c ON d.dependent_id = c.id
            )
            SELECT id FROM closure
            """,
            ('root',),
        ).fetchall()
        ids = sorted(r[0] for r in rows)
        self.assertEqual(ids, ['child1', 'grandchild1', 'root'])


if __name__ == '__main__':
    unittest.main()
