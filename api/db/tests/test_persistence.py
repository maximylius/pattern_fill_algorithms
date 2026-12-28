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
    save_smart_shape, get_smart_shape,
    save_shape_module, get_shape_module, save_shape_module_dependencies,
    save_project, get_project, list_projects, delete_project,
    save_preset, get_preset, list_presets, delete_preset,
    link_project_resource, unlink_project_resource,
    get_project_resources, get_resource_projects, sweep_soft_deleted,
    save_layer, get_layer, list_layers, delete_layer,
    save_dumb_shape, get_dumb_shape, list_dumb_shapes,
    save_lattice, get_lattice, list_lattices,
    save_channel,
    get_project_snapshot, save_project_snapshot,
    save_autosave, get_autosave_info, get_autosave_snapshot, delete_autosave,
    save_library_item, get_library_item, list_library_items, delete_library_item,
)


class TestMigrations(unittest.TestCase):
    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix='.sqlite')
        os.close(fd)
        os.remove(self.db_path)  # sqlite3 will (re)create it fresh

    def tearDown(self):
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def test_run_migrations_applies_all(self):
        conn = get_connection(self.db_path)
        applied = run_migrations(conn)
        self.assertIn(1, applied)
        self.assertIn(2, applied)
        self.assertIn(3, applied)
        self.assertIn(4, applied)
        self.assertIn(5, applied)
        self.assertIn(6, applied)
        self.assertEqual(applied_versions(conn), {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12})

        tables = {
            r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        for expected in ('schema_migrations', 'smart_shapes', 'shape_modules',
                          'pattern_modules', 'dependencies', 'projects', 'presets',
                          'project_resources', 'layers', 'dumb_shapes', 'lattices'):
            self.assertIn(expected, tables)
        conn.close()

    def test_run_migrations_is_idempotent(self):
        conn = get_connection(self.db_path)
        first = run_migrations(conn)
        second = run_migrations(conn)
        self.assertEqual(first, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
        self.assertEqual(second, [])  # nothing new to apply
        conn.close()

    def test_migrations_run_inside_transaction_per_file(self):
        # Sanity: schema_migrations row count matches number of migration files
        conn = get_connection(self.db_path)
        run_migrations(conn)
        count = conn.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0]
        self.assertEqual(count, len([f for f in os.listdir(os.path.join(os.path.dirname(__file__), '..', 'migrations')) if f.endswith('.sql')]))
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
        # Sanity check that ROADMAP_DATABASE.md §0's "WITH RECURSIVE over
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


class TestSmartShapePersistence(unittest.TestCase):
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
        args = {'n': 6, 'radius': 650, 'edge_wiggle': {'amplitude': [0.05], 'seed': [None]}}
        save_smart_shape(
            self.conn, shape_id='ss-1', func='create_ngon', label='My Ngon',
            path='0', seed=7, args=args,
        )
        loaded = get_smart_shape(self.conn, 'ss-1')
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded['id'], 'ss-1')
        self.assertEqual(loaded['func'], 'create_ngon')
        self.assertEqual(loaded['label'], 'My Ngon')
        self.assertEqual(loaded['path'], '0')
        self.assertEqual(loaded['seed'], 7)
        self.assertEqual(loaded['args'], args)

    def test_get_missing_smart_shape_returns_none(self):
        self.assertIsNone(get_smart_shape(self.conn, 'does-not-exist'))

    def test_update_replaces_row(self):
        save_smart_shape(self.conn, shape_id='ss-2', func='create_ngon', args={'n': 3})
        save_smart_shape(self.conn, shape_id='ss-2', func='create_ngon', args={'n': 8})
        loaded = get_smart_shape(self.conn, 'ss-2')
        self.assertEqual(loaded['args'], {'n': 8})
        count = self.conn.execute('SELECT COUNT(*) FROM smart_shapes WHERE id=?', ('ss-2',)).fetchone()[0]
        self.assertEqual(count, 1)


class TestShapeModulePersistence(unittest.TestCase):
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
        shape_ref = {'type': 'smart_shape', 'id': 'ss-1'}
        skeleton_ref = {'type': 'shape_module', 'id': 'sm-parent'}
        save_shape_module(
            self.conn, module_id='sm-1', label='My Module', operation='buffer',
            path='0.0', seed=5, args=[10], kwargs={'join_style': 'round'},
            shape_ref=shape_ref, skeleton_ref=skeleton_ref,
        )
        loaded = get_shape_module(self.conn, 'sm-1')
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded['id'], 'sm-1')
        self.assertEqual(loaded['label'], 'My Module')
        self.assertEqual(loaded['operation'], 'buffer')
        self.assertEqual(loaded['path'], '0.0')
        self.assertEqual(loaded['seed'], 5)
        self.assertEqual(loaded['args'], [10])
        self.assertEqual(loaded['kwargs'], {'join_style': 'round'})
        self.assertEqual(loaded['shape_ref'], shape_ref)
        self.assertEqual(loaded['skeleton_ref'], skeleton_ref)

    def test_defaults_when_omitted(self):
        save_shape_module(self.conn, module_id='sm-2')
        loaded = get_shape_module(self.conn, 'sm-2')
        self.assertEqual(loaded['operation'], 'simplify')
        self.assertEqual(loaded['args'], [])
        self.assertEqual(loaded['kwargs'], {})
        self.assertIsNone(loaded['shape_ref'])
        self.assertIsNone(loaded['skeleton_ref'])

    def test_get_missing_shape_module_returns_none(self):
        self.assertIsNone(get_shape_module(self.conn, 'does-not-exist'))

    def test_update_replaces_row(self):
        save_shape_module(self.conn, module_id='sm-3', label='v1', operation='rotate')
        save_shape_module(self.conn, module_id='sm-3', label='v2', operation='scale')
        loaded = get_shape_module(self.conn, 'sm-3')
        self.assertEqual(loaded['label'], 'v2')
        self.assertEqual(loaded['operation'], 'scale')
        count = self.conn.execute('SELECT COUNT(*) FROM shape_modules WHERE id=?', ('sm-3',)).fetchone()[0]
        self.assertEqual(count, 1)

    def test_dependencies_saved_and_replaced(self):
        save_shape_module(self.conn, module_id='sm-4')
        save_shape_module_dependencies(self.conn, 'sm-4', [
            {'id': 'ss-1', 'type': 'shape'},
            {'id': 'sm-parent', 'type': 'skeleton'},
            {'id': 'ss-1', 'type': 'shape'},  # duplicate, should dedupe
        ])
        deps = get_dependencies(self.conn, 'sm-4')
        dep_pairs = sorted((d['dependency_id'], d['dependency_type']) for d in deps)
        self.assertEqual(dep_pairs, [
            ('sm-parent', 'shape_module.skeleton'),
            ('ss-1', 'shape_module.shape'),
        ])

        # Re-saving replaces old edges rather than accumulating them
        save_shape_module_dependencies(self.conn, 'sm-4', [{'id': 'ss-2', 'type': 'shape'}])
        deps = get_dependencies(self.conn, 'sm-4')
        self.assertEqual([(d['dependency_id'], d['dependency_type']) for d in deps],
                          [('ss-2', 'shape_module.shape')])

    def test_dependencies_do_not_clobber_other_modules(self):
        save_shape_module(self.conn, module_id='sm-5')
        save_shape_module(self.conn, module_id='sm-6')
        save_shape_module_dependencies(self.conn, 'sm-5', [{'id': 'ss-1', 'type': 'shape'}])
        save_shape_module_dependencies(self.conn, 'sm-6', [{'id': 'ss-2', 'type': 'shape'}])
        self.assertEqual([d['dependency_id'] for d in get_dependencies(self.conn, 'sm-5')], ['ss-1'])
        self.assertEqual([d['dependency_id'] for d in get_dependencies(self.conn, 'sm-6')], ['ss-2'])


class TestProjectPersistence(unittest.TestCase):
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
        save_project(self.conn, project_id='proj-1', name='My Project')
        loaded = get_project(self.conn, 'proj-1')
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded['id'], 'proj-1')
        self.assertEqual(loaded['name'], 'My Project')

    def test_get_missing_project_returns_none(self):
        self.assertIsNone(get_project(self.conn, 'does-not-exist'))

    def test_update_replaces_row(self):
        save_project(self.conn, project_id='proj-2', name='v1')
        save_project(self.conn, project_id='proj-2', name='v2')
        loaded = get_project(self.conn, 'proj-2')
        self.assertEqual(loaded['name'], 'v2')
        count = self.conn.execute('SELECT COUNT(*) FROM projects WHERE id=?', ('proj-2',)).fetchone()[0]
        self.assertEqual(count, 1)

    def test_list_projects(self):
        save_project(self.conn, project_id='proj-a', name='A')
        save_project(self.conn, project_id='proj-b', name='B')
        ids = {p['id'] for p in list_projects(self.conn)}
        self.assertEqual(ids, {'proj-a', 'proj-b'})

    def test_delete_project(self):
        save_project(self.conn, project_id='proj-3', name='Doomed')
        self.assertTrue(delete_project(self.conn, 'proj-3'))
        self.assertIsNone(get_project(self.conn, 'proj-3'))
        self.assertFalse(delete_project(self.conn, 'proj-3'))  # already gone

    def test_delete_project_with_grouped_shape_and_channel(self):
        # Regression test: deleting a project that has a layer-scoped smart_shape carrying
        # group_color_rule data (0008_smart_shape_group_colors.sql) AND a project-scoped channel
        # (0007_channels.sql, commonly bound to by a group_color_rule) used to raise "FOREIGN KEY
        # constraint failed" -- delete_project() cleaned up layers/resources but never deleted the
        # project's own `channels` rows, and channels.project_id is NOT NULL REFERENCES
        # projects(id) with no ON DELETE CASCADE.
        save_project(self.conn, project_id='proj-fk', name='Grouped')
        save_layer(self.conn, layer_id='layer-fk', project_id='proj-fk', kind='shapes', name='L1')
        save_smart_shape(
            self.conn, shape_id='ss-fk', func='circle_rays', args={},
            project_id='proj-fk', layer_id='layer-fk',
            group_color_rule={'groupBy': ['ring'], 'perKeyBindings': {}, 'defaultBinding': '#ff0000'},
        )
        save_channel(
            self.conn, channel_id='chan-fk', project_id='proj-fk', name='chan1', kind='manual',
            data={'value': 1, 'min': 0, 'max': 2},
        )
        self.assertTrue(delete_project(self.conn, 'proj-fk'))
        self.assertIsNone(get_project(self.conn, 'proj-fk'))
        self.assertIsNone(get_smart_shape(self.conn, 'ss-fk'))
        remaining_channels = self.conn.execute(
            'SELECT COUNT(*) FROM channels WHERE project_id = ?', ('proj-fk',)
        ).fetchone()[0]
        self.assertEqual(remaining_channels, 0)

    def test_smart_shape_scoped_to_project(self):
        save_project(self.conn, project_id='proj-4', name='Scoped')
        save_smart_shape(self.conn, shape_id='ss-scoped', func='create_ngon', args={'n': 5},
                          project_id='proj-4')
        loaded = get_smart_shape(self.conn, 'ss-scoped')
        self.assertEqual(loaded['project_id'], 'proj-4')

    def test_smart_shape_project_id_defaults_none(self):
        # Existing callers that don't pass project_id keep working unchanged.
        save_smart_shape(self.conn, shape_id='ss-unscoped', func='create_ngon', args={'n': 5})
        loaded = get_smart_shape(self.conn, 'ss-unscoped')
        self.assertIsNone(loaded['project_id'])

    def test_shape_module_and_pattern_module_scoped_to_project(self):
        save_project(self.conn, project_id='proj-5', name='Scoped2')
        save_shape_module(self.conn, module_id='sm-scoped', project_id='proj-5')
        save_pattern_module(
            self.conn, pattern_id='pm-scoped', face_elements={}, face_element_repetition=[],
            output_layer_assignment={}, project_id='proj-5',
        )
        self.assertEqual(get_shape_module(self.conn, 'sm-scoped')['project_id'], 'proj-5')
        self.assertEqual(get_pattern_module(self.conn, 'pm-scoped')['project_id'], 'proj-5')


class TestProjectResourcesCascade(unittest.TestCase):
    """0004_project_resources.sql: many-to-many project<->resource linking,
    delete_project()'s "only delete resources not shared with another
    project" cascade, and sweep_soft_deleted()'s purge-after-N-days."""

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

    def test_link_project_resource_round_trip(self):
        save_project(self.conn, project_id='p1', name='P1')
        save_smart_shape(self.conn, shape_id='ss-1', func='create_ngon', args={}, project_id='p1')
        resources = get_project_resources(self.conn, 'p1')
        self.assertEqual(resources, [{'resource_type': 'smart_shape', 'resource_id': 'ss-1'}])
        self.assertEqual(get_resource_projects(self.conn, resource_type='smart_shape', resource_id='ss-1'), ['p1'])

    def test_resource_shared_by_two_projects_survives_one_deletion(self):
        save_project(self.conn, project_id='p1', name='P1')
        save_project(self.conn, project_id='p2', name='P2')
        save_smart_shape(self.conn, shape_id='ss-shared', func='create_ngon', args={}, project_id='p1')
        link_project_resource(self.conn, project_id='p2', resource_type='smart_shape', resource_id='ss-shared')

        delete_project(self.conn, 'p1')

        # Still a real, non-deleted row -- p2 still references it.
        loaded = get_smart_shape(self.conn, 'ss-shared')
        self.assertIsNotNone(loaded)
        self.assertIsNone(loaded['deleted_at'])
        self.assertEqual(get_resource_projects(self.conn, resource_type='smart_shape', resource_id='ss-shared'), ['p2'])

    def test_resource_soft_deleted_when_its_last_project_is_deleted(self):
        save_project(self.conn, project_id='p1', name='P1')
        save_smart_shape(self.conn, shape_id='ss-lonely', func='create_ngon', args={}, project_id='p1')

        delete_project(self.conn, 'p1')

        loaded = get_smart_shape(self.conn, 'ss-lonely')
        self.assertIsNotNone(loaded)  # soft-deleted, not hard-deleted
        self.assertIsNotNone(loaded['deleted_at'])
        self.assertEqual(get_resource_projects(self.conn, resource_type='smart_shape', resource_id='ss-lonely'), [])

    def test_relinking_a_soft_deleted_resource_recovers_it(self):
        save_project(self.conn, project_id='p1', name='P1')
        save_project(self.conn, project_id='p2', name='P2')
        save_smart_shape(self.conn, shape_id='ss-recover', func='create_ngon', args={}, project_id='p1')
        delete_project(self.conn, 'p1')
        self.assertIsNotNone(get_smart_shape(self.conn, 'ss-recover')['deleted_at'])

        link_project_resource(self.conn, project_id='p2', resource_type='smart_shape', resource_id='ss-recover')
        self.assertIsNone(get_smart_shape(self.conn, 'ss-recover')['deleted_at'])

    def test_unlink_project_resource_does_not_soft_delete(self):
        # Lower-level primitive: unlinking one resource at a time should NOT
        # trigger the delete_project()-only GC cascade.
        save_project(self.conn, project_id='p1', name='P1')
        save_smart_shape(self.conn, shape_id='ss-x', func='create_ngon', args={}, project_id='p1')
        unlink_project_resource(self.conn, project_id='p1', resource_type='smart_shape', resource_id='ss-x')
        self.assertIsNone(get_smart_shape(self.conn, 'ss-x')['deleted_at'])
        self.assertEqual(get_resource_projects(self.conn, resource_type='smart_shape', resource_id='ss-x'), [])

    def test_sweep_purges_only_old_enough_soft_deleted_rows(self):
        save_project(self.conn, project_id='p1', name='P1')
        save_smart_shape(self.conn, shape_id='ss-old', func='create_ngon', args={}, project_id='p1')
        save_smart_shape(self.conn, shape_id='ss-recent', func='create_ngon', args={}, project_id='p1')
        delete_project(self.conn, 'p1')
        # Backdate ss-old's deleted_at well past the sweep cutoff; leave ss-recent as "just now".
        self.conn.execute(
            "UPDATE smart_shapes SET deleted_at = datetime('now', '-30 days') WHERE id = 'ss-old'"
        )
        self.conn.commit()

        purged = sweep_soft_deleted(self.conn, days=7)

        self.assertEqual(purged['smart_shape'], 1)
        self.assertIsNone(get_smart_shape(self.conn, 'ss-old'))
        self.assertIsNotNone(get_smart_shape(self.conn, 'ss-recent'))  # too recent, survives

    def test_sweep_cleans_up_project_resources_and_dependencies(self):
        save_project(self.conn, project_id='p1', name='P1')
        save_smart_shape(self.conn, shape_id='ss-dep', func='create_ngon', args={}, project_id='p1')
        save_shape_module(self.conn, module_id='mod-dep', project_id='p1')
        save_shape_module_dependencies(self.conn, 'mod-dep', [{'id': 'ss-dep', 'type': 'shape'}])
        delete_project(self.conn, 'p1')
        self.conn.execute("UPDATE smart_shapes SET deleted_at = datetime('now', '-30 days')")
        self.conn.execute("UPDATE shape_modules SET deleted_at = datetime('now', '-30 days')")
        self.conn.commit()

        sweep_soft_deleted(self.conn, days=7)

        self.assertEqual(get_dependencies(self.conn, 'mod-dep'), [])
        self.assertEqual(get_project_resources(self.conn, 'p1'), [])


class TestPresetPersistence(unittest.TestCase):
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
        args = {'n': 6, 'radius': 500}
        modes = {'n': 'static', 'radius': 'randomizer'}
        save_preset(
            self.conn, preset_id='pr-1', name='My Hexagon', shape_name='create_ngon',
            args=args, modes=modes,
        )
        loaded = get_preset(self.conn, 'pr-1')
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded['id'], 'pr-1')
        self.assertEqual(loaded['name'], 'My Hexagon')
        self.assertEqual(loaded['shape_name'], 'create_ngon')
        self.assertEqual(loaded['args'], args)
        self.assertEqual(loaded['modes'], modes)
        self.assertIsNone(loaded['project_id'])

    def test_modes_optional(self):
        save_preset(self.conn, preset_id='pr-2', name='No Modes', shape_name='create_ngon', args={'n': 3})
        loaded = get_preset(self.conn, 'pr-2')
        self.assertIsNone(loaded['modes'])

    def test_get_missing_preset_returns_none(self):
        self.assertIsNone(get_preset(self.conn, 'does-not-exist'))

    def test_update_replaces_row(self):
        save_preset(self.conn, preset_id='pr-3', name='v1', shape_name='create_ngon', args={'n': 3})
        save_preset(self.conn, preset_id='pr-3', name='v2', shape_name='create_ngon', args={'n': 8})
        loaded = get_preset(self.conn, 'pr-3')
        self.assertEqual(loaded['name'], 'v2')
        self.assertEqual(loaded['args'], {'n': 8})
        count = self.conn.execute('SELECT COUNT(*) FROM presets WHERE id=?', ('pr-3',)).fetchone()[0]
        self.assertEqual(count, 1)

    def test_list_presets_filters_by_shape_name(self):
        save_preset(self.conn, preset_id='pr-4', name='Ngon A', shape_name='create_ngon', args={})
        save_preset(self.conn, preset_id='pr-5', name='Ngon B', shape_name='create_ngon', args={})
        save_preset(self.conn, preset_id='pr-6', name='Ray A', shape_name='create_circle_rays', args={})
        ngon_presets = list_presets(self.conn, shape_name='create_ngon')
        self.assertEqual({p['id'] for p in ngon_presets}, {'pr-4', 'pr-5'})
        all_presets = list_presets(self.conn)
        self.assertEqual(len(all_presets), 3)

    def test_list_presets_filters_by_project(self):
        save_project(self.conn, project_id='proj-p', name='P')
        save_preset(self.conn, preset_id='pr-7', name='Scoped', shape_name='create_ngon', args={}, project_id='proj-p')
        save_preset(self.conn, preset_id='pr-8', name='Unscoped', shape_name='create_ngon', args={})
        scoped = list_presets(self.conn, project_id='proj-p')
        self.assertEqual([p['id'] for p in scoped], ['pr-7'])

    def test_delete_preset(self):
        save_preset(self.conn, preset_id='pr-9', name='Doomed', shape_name='create_ngon', args={})
        self.assertTrue(delete_preset(self.conn, 'pr-9'))
        self.assertIsNone(get_preset(self.conn, 'pr-9'))
        self.assertFalse(delete_preset(self.conn, 'pr-9'))  # already gone


class TestLayersAndCanvasPersistence(unittest.TestCase):
    """0005_layers.sql: layers, dumb_shapes, lattices, layer-scoped
    smart_shapes/shape_modules, and get_project_snapshot()'s whole-project
    read -- the "everything on canvas" persistence the user asked for."""

    def setUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix='.sqlite')
        os.close(fd)
        os.remove(self.db_path)
        self.conn = get_connection(self.db_path)
        run_migrations(self.conn)
        save_project(self.conn, project_id='proj-canvas', name='Canvas Project')

    def tearDown(self):
        self.conn.close()
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def test_save_and_reload_shapes_layer(self):
        save_layer(self.conn, layer_id='layer-1', project_id='proj-canvas', kind='shapes',
                   name='Shapes Layer 1', position=0, visible=True, opacity=0.8,
                   props={'color': '10 20 30'})
        loaded = get_layer(self.conn, 'layer-1')
        self.assertEqual(loaded['kind'], 'shapes')
        self.assertEqual(loaded['name'], 'Shapes Layer 1')
        self.assertTrue(loaded['visible'])
        self.assertEqual(loaded['opacity'], 0.8)
        self.assertEqual(loaded['props'], {'color': '10 20 30'})

    def test_save_and_reload_image_layer(self):
        save_layer(self.conn, layer_id='layer-img', project_id='proj-canvas', kind='image',
                   name='Image Layer 1', position=1,
                   props={'svgX': 0, 'svgY': 0, 'svgW': 100, 'svgH': 50, 'rotation': 15, 'dataUrl': 'data:image/png;base64,xyz'})
        loaded = get_layer(self.conn, 'layer-img')
        self.assertEqual(loaded['kind'], 'image')
        self.assertEqual(loaded['props']['svgW'], 100)
        self.assertEqual(loaded['props']['rotation'], 15)

    def test_list_layers_ordered_by_position(self):
        save_layer(self.conn, layer_id='l-b', project_id='proj-canvas', kind='shapes', name='B', position=1)
        save_layer(self.conn, layer_id='l-a', project_id='proj-canvas', kind='shapes', name='A', position=0)
        ids = [l['id'] for l in list_layers(self.conn, 'proj-canvas')]
        self.assertEqual(ids, ['l-a', 'l-b'])

    def test_save_and_reload_dumb_shape(self):
        save_layer(self.conn, layer_id='layer-ds', project_id='proj-canvas', kind='shapes', name='L')
        rings = [{'exterior': [[0, 0], [10, 0], [10, 10], [0, 10]], 'holes': []}]
        save_dumb_shape(self.conn, shape_id='ds-1', layer_id='layer-ds', rings=rings,
                         label='Rectangle 1', style_override={'color': '#ff0000'})
        loaded = get_dumb_shape(self.conn, 'ds-1')
        self.assertEqual(loaded['rings'], rings)
        self.assertEqual(loaded['label'], 'Rectangle 1')
        self.assertEqual(loaded['style_override'], {'color': '#ff0000'})

    def test_list_dumb_shapes_scoped_to_layer(self):
        save_layer(self.conn, layer_id='layer-x', project_id='proj-canvas', kind='shapes', name='X')
        save_layer(self.conn, layer_id='layer-y', project_id='proj-canvas', kind='shapes', name='Y')
        save_dumb_shape(self.conn, shape_id='ds-x', layer_id='layer-x', rings=[])
        save_dumb_shape(self.conn, shape_id='ds-y', layer_id='layer-y', rings=[])
        self.assertEqual([d['id'] for d in list_dumb_shapes(self.conn, 'layer-x')], ['ds-x'])

    def test_save_and_reload_lattice(self):
        save_layer(self.conn, layer_id='layer-lat', project_id='proj-canvas', kind='shapes', name='L')
        save_lattice(self.conn, lattice_id='lat-1', layer_id='layer-lat', func='create_hex_lattice',
                     args={'ncols': 10, 'nrows': 10}, label='Hexagon Lattice', center_only=False)
        loaded = get_lattice(self.conn, 'lat-1')
        self.assertEqual(loaded['func'], 'create_hex_lattice')
        self.assertEqual(loaded['args']['ncols'], 10)
        self.assertFalse(loaded['center_only'])

    def test_smart_shape_and_shape_module_scoped_to_layer(self):
        save_layer(self.conn, layer_id='layer-ss', project_id='proj-canvas', kind='shapes', name='L')
        save_smart_shape(self.conn, shape_id='ss-layered', func='create_ngon', args={'n': 5},
                          project_id='proj-canvas', layer_id='layer-ss')
        save_shape_module(self.conn, module_id='sm-layered', project_id='proj-canvas', layer_id='layer-ss')
        self.assertEqual(get_smart_shape(self.conn, 'ss-layered')['layer_id'], 'layer-ss')
        self.assertEqual(get_shape_module(self.conn, 'sm-layered')['layer_id'], 'layer-ss')

    def test_shape_module_chain_recipe_round_trip(self):
        # 0006_shape_module_recipe.sql: chain_node is the fully self-contained recursive
        # ChainNodeData; leaf_shapes resolves every id it references by id (geom for a dumb leaf,
        # origin for a smart-shape leaf) -- exactly the /api/chain/execute request shape.
        save_layer(self.conn, layer_id='layer-mod', project_id='proj-canvas', kind='shapes', name='L')
        chain_node = {
            'id': 'chain-1',
            'shapes': ['leaf-dumb-1'],
            'ops': [{
                'id': 'op-1', 'operation': 'union', 'params': {},
                'secondaryInput': {'id': 'chain-2', 'shapes': ['leaf-smart-1'], 'ops': []},
                'collapsed': False,
            }],
        }
        leaf_shapes = {
            'leaf-dumb-1': {'geom': [[[0, 0], [1, 0], [1, 1]]]},
            'leaf-smart-1': {'origin': {'type': 'smart', 'shapeName': 'create_ngon', 'args': {'n': 5}}},
        }
        save_shape_module(
            self.conn, module_id='mod-recipe', layer_id='layer-mod', operation='union',
            chain_node=chain_node, leaf_shapes=leaf_shapes,
        )
        loaded = get_shape_module(self.conn, 'mod-recipe')
        self.assertEqual(loaded['chain_node'], chain_node)
        self.assertEqual(loaded['leaf_shapes'], leaf_shapes)

    def test_shape_module_without_recipe_still_round_trips_none(self):
        save_shape_module(self.conn, module_id='mod-norecipe')
        loaded = get_shape_module(self.conn, 'mod-norecipe')
        self.assertIsNone(loaded['chain_node'])
        self.assertIsNone(loaded['leaf_shapes'])

    def test_delete_layer_soft_deletes_its_contents(self):
        save_layer(self.conn, layer_id='layer-del', project_id='proj-canvas', kind='shapes', name='L')
        save_dumb_shape(self.conn, shape_id='ds-del', layer_id='layer-del', rings=[])
        save_lattice(self.conn, lattice_id='lat-del', layer_id='layer-del', func='create_hex_lattice', args={})
        save_smart_shape(self.conn, shape_id='ss-del', func='create_ngon', args={}, layer_id='layer-del')

        self.assertTrue(delete_layer(self.conn, 'layer-del'))

        # Soft-deleted, not hard-deleted -- get_layer (like get_smart_shape etc. elsewhere in
        # this file) still returns the row directly by id, same "recoverable until the sweep
        # actually purges it" convention as project_resources; only the LIST views exclude it.
        self.assertIsNotNone(get_layer(self.conn, 'layer-del')['deleted_at'])
        self.assertEqual(list_dumb_shapes(self.conn, 'layer-del'), [])
        self.assertEqual(list_lattices(self.conn, 'layer-del'), [])
        # Rows still exist (soft delete), just excluded from the "live" list/get views.
        raw = self.conn.execute('SELECT deleted_at FROM dumb_shapes WHERE id = ?', ('ds-del',)).fetchone()
        self.assertIsNotNone(raw['deleted_at'])

    def test_get_project_snapshot_full_round_trip(self):
        save_layer(self.conn, layer_id='snap-layer', project_id='proj-canvas', kind='shapes',
                   name='Shapes Layer', position=0)
        save_dumb_shape(self.conn, shape_id='snap-ds', layer_id='snap-layer',
                         rings=[{'exterior': [[0, 0], [1, 0], [1, 1]], 'holes': []}])
        save_lattice(self.conn, lattice_id='snap-lat', layer_id='snap-layer',
                     func='create_hex_lattice', args={'ncols': 5})
        save_smart_shape(self.conn, shape_id='snap-ss', func='create_ngon', args={'n': 6},
                          layer_id='snap-layer')
        save_shape_module(self.conn, module_id='snap-sm', layer_id='snap-layer')

        snapshot = get_project_snapshot(self.conn, 'proj-canvas')

        self.assertEqual(snapshot['project']['id'], 'proj-canvas')
        self.assertEqual(len(snapshot['layers']), 1)
        layer = snapshot['layers'][0]
        self.assertEqual(layer['id'], 'snap-layer')
        self.assertEqual([d['id'] for d in layer['dumb_shapes']], ['snap-ds'])
        self.assertEqual([l['id'] for l in layer['lattices']], ['snap-lat'])
        self.assertEqual([s['id'] for s in layer['smart_shapes']], ['snap-ss'])
        self.assertEqual([m['id'] for m in layer['shape_modules']], ['snap-sm'])

    def test_get_project_snapshot_excludes_deleted_layer(self):
        save_layer(self.conn, layer_id='will-delete', project_id='proj-canvas', kind='shapes', name='Gone')
        delete_layer(self.conn, 'will-delete')
        snapshot = get_project_snapshot(self.conn, 'proj-canvas')
        self.assertEqual(snapshot['layers'], [])

    def test_save_project_snapshot_full_round_trip(self):
        payload = {
            'project_id': 'proj-canvas',
            'name': 'Canvas Project (renamed)',
            'props': {'workspaceWidthMm': 300, 'workspaceHeightMm': 200},
            'layers': [
                {
                    'layer_id': 'save-layer-1', 'kind': 'shapes', 'name': 'Shapes Layer 1',
                    'position': 0, 'visible': True, 'opacity': 1.0,
                    'dumb_shapes': [
                        {'shape_id': 'save-ds-1', 'rings': [{'exterior': [[0, 0], [5, 0], [5, 5]], 'holes': []}], 'label': 'Tri'},
                    ],
                    'lattices': [
                        {'lattice_id': 'save-lat-1', 'func': 'create_hex_lattice', 'args': {'ncols': 4}, 'label': 'Hex'},
                    ],
                    'smart_shapes': [
                        {'shape_id': 'save-ss-1', 'func': 'create_ngon', 'args': {'n': 8}, 'label': 'Octagon'},
                    ],
                    'shape_modules': [
                        {
                            'module_id': 'save-mod-1', 'operation': 'buffer', 'label': 'Buffered',
                            'chain_node': {'id': 'c1', 'shapes': ['save-ss-1'], 'ops': []},
                            'leaf_shapes': {'save-ss-1': {'origin': {'type': 'smart', 'shapeName': 'create_ngon', 'args': {'n': 8}}}},
                        },
                    ],
                },
                {
                    'layer_id': 'save-layer-2', 'kind': 'image', 'name': 'Image Layer 1',
                    'position': 1, 'props': {'svgW': 200, 'svgH': 150, 'dataUrl': 'data:image/png;base64,abc'},
                },
            ],
        }

        save_project_snapshot(self.conn, payload)
        snapshot = get_project_snapshot(self.conn, 'proj-canvas')

        self.assertEqual(snapshot['project']['name'], 'Canvas Project (renamed)')
        self.assertEqual(snapshot['project']['props']['workspaceWidthMm'], 300)
        self.assertEqual(len(snapshot['layers']), 2)

        shapes_layer = next(l for l in snapshot['layers'] if l['id'] == 'save-layer-1')
        self.assertEqual(shapes_layer['dumb_shapes'][0]['label'], 'Tri')
        self.assertEqual(shapes_layer['lattices'][0]['func'], 'create_hex_lattice')
        self.assertEqual(shapes_layer['smart_shapes'][0]['func'], 'create_ngon')
        self.assertEqual(shapes_layer['shape_modules'][0]['chain_node']['shapes'], ['save-ss-1'])
        self.assertEqual(shapes_layer['shape_modules'][0]['leaf_shapes']['save-ss-1']['origin']['shapeName'], 'create_ngon')

        image_layer = next(l for l in snapshot['layers'] if l['id'] == 'save-layer-2')
        self.assertEqual(image_layer['kind'], 'image')
        self.assertEqual(image_layer['props']['svgW'], 200)

    def test_save_project_snapshot_round_trips_shape_extras_and_project_props(self):
        """Everything besides recipe/geometry (style, flags, timestamps, ...) and the project-level state survive a reopen."""
        extras = {'styleOverride': {'edgecolor': 'transparent', 'opacity': 0.5}, 'isBackground': True,
                  'createdAt': '2026-10-04T10:00:00.000Z', 'hidden': True}
        payload = {
            'project_id': 'proj-extras', 'name': 'Extras',
            'props': {'view': {'zoom': 2.5, 'cx': 10, 'cy': -20}, 'activeLayerId': 'ex-layer', 'scene3d': {'objects': []}},
            'layers': [{
                'layer_id': 'ex-layer', 'kind': 'shapes', 'name': 'L', 'position': 0,
                'dumb_shapes': [{'shape_id': 'ex-ds', 'rings': [{'exterior': [[0, 0], [5, 0], [5, 5]], 'holes': []}], 'extras': extras}],
                'lattices': [{'lattice_id': 'ex-lat', 'func': 'create_hex_lattice', 'args': {}, 'extras': extras}],
                'smart_shapes': [{'shape_id': 'ex-ss', 'func': 'create_ngon', 'args': {'n': 5}, 'extras': extras}],
                'shape_modules': [{'module_id': 'ex-mod', 'chain_node': {'shapes': ['ex-ss'], 'ops': []}, 'extras': extras}],
            }],
        }
        save_project_snapshot(self.conn, payload)
        snap = get_project_snapshot(self.conn, 'proj-extras')
        layer = snap['layers'][0]
        for key in ('dumb_shapes', 'lattices', 'smart_shapes', 'shape_modules'):
            self.assertEqual(layer[key][0]['extras'], extras, key)
        self.assertEqual(snap['project']['props']['view']['zoom'], 2.5)
        self.assertEqual(snap['project']['props']['activeLayerId'], 'ex-layer')

    def test_autosave_is_separate_from_the_manual_version_and_dies_with_a_manual_save(self):
        manual = {'project_id': 'proj-auto', 'name': 'Manual', 'props': {'v': 1},
                  'layers': [{'layer_id': 'au-l', 'kind': 'shapes', 'name': 'L', 'position': 0,
                              'dumb_shapes': [{'shape_id': 'au-d', 'rings': [{'exterior': [[0, 0], [1, 0], [1, 1]], 'holes': []}], 'label': 'manual'}]}]}
        save_project_snapshot(self.conn, manual)
        self.assertIsNone(get_autosave_info(self.conn, 'proj-auto'))
        auto = {**manual, 'name': 'Auto', 'props': {'v': 2},
                'layers': [{**manual['layers'][0], 'dumb_shapes': [{'shape_id': 'au-d', 'rings': [{'exterior': [[0, 0], [2, 0], [2, 2]], 'holes': []}], 'label': 'auto'}]}]}
        saved_at = save_autosave(self.conn, 'proj-auto', auto)
        self.assertEqual(get_autosave_info(self.conn, 'proj-auto')['saved_at'], saved_at)
        # the autosave reads back in the shape of an Open, and the manual version is untouched
        snap = get_autosave_snapshot(self.conn, 'proj-auto')
        self.assertEqual(snap['layers'][0]['id'], 'au-l')
        self.assertEqual(snap['layers'][0]['dumb_shapes'][0]['label'], 'auto')
        self.assertEqual(snap['project']['props']['v'], 2)
        self.assertEqual(get_project_snapshot(self.conn, 'proj-auto')['layers'][0]['dumb_shapes'][0]['label'], 'manual')
        # a manual save deletes the autosave
        save_project_snapshot(self.conn, manual)
        self.assertIsNone(get_autosave_info(self.conn, 'proj-auto'))
        self.assertIsNone(get_autosave_snapshot(self.conn, 'proj-auto'))
        self.assertFalse(delete_autosave(self.conn, 'proj-auto'))

    def test_save_project_snapshot_is_idempotent_update(self):
        payload = {
            'project_id': 'proj-canvas', 'name': 'V1',
            'layers': [{'layer_id': 'idem-layer', 'kind': 'shapes', 'name': 'L', 'position': 0,
                        'dumb_shapes': [{'shape_id': 'idem-ds', 'rings': []}]}],
        }
        save_project_snapshot(self.conn, payload)
        payload['name'] = 'V2'
        payload['layers'][0]['dumb_shapes'][0]['label'] = 'Now labeled'
        save_project_snapshot(self.conn, payload)

        snapshot = get_project_snapshot(self.conn, 'proj-canvas')
        self.assertEqual(snapshot['project']['name'], 'V2')
        self.assertEqual(len(snapshot['layers']), 1)  # not duplicated
        self.assertEqual(snapshot['layers'][0]['dumb_shapes'][0]['label'], 'Now labeled')

    def test_save_project_snapshot_shapes_survive_a_layer_id_change_across_saves(self):
        """ROADMAP bug: "open a project with lots of shapes, draw an additional line, close and
        reopen -- only the newly drawn line survives." Root cause: the frontend's
        openProjectFromBackend minted a FRESH layer id on every reopen instead of reusing the
        persisted one, so a save made right after a reopen sent only that fresh id as "kept" --
        save_project_snapshot's stale-layer reconciliation (correctly, on its own terms) then
        soft-deleted the ORIGINAL layer and its shapes. A second, compounding bug meant those rows
        stayed soft-deleted forever even once re-saved under the new layer id: every save_* upsert
        (save_dumb_shape/save_smart_shape/save_lattice/save_shape_module/save_layer) updates
        `layer_id` on an ON CONFLICT(id) DO UPDATE but never reset `deleted_at`, so a shape that
        got soft-deleted by the stale-layer cleanup and then legitimately re-saved under a new
        layer_id in the SAME snapshot call stayed invisible to every future load. This test
        reproduces exactly that two-step sequence at the persistence layer (independent of the
        frontend's own layer-id-reuse fix) to guard the backend half specifically."""
        first_save = {
            'project_id': 'proj-reopen', 'name': 'Reopen Test',
            'layers': [{
                'layer_id': 'layer-original', 'kind': 'shapes', 'name': 'Shapes Layer 1', 'position': 0,
                'dumb_shapes': [
                    {'shape_id': 'ds-a', 'rings': [{'exterior': [[0, 0], [1, 0], [1, 1]], 'holes': []}]},
                    {'shape_id': 'ds-b', 'rings': [{'exterior': [[2, 0], [3, 0], [3, 1]], 'holes': []}]},
                    {'shape_id': 'ds-c', 'rings': [{'exterior': [[4, 0], [5, 0], [5, 1]], 'holes': []}]},
                ],
            }],
        }
        save_project_snapshot(self.conn, first_save)

        # Simulate a reopen (new layer id, same 3 shape ids, all still there) + drawing one more
        # shape, then saving again -- exactly the sequence that used to lose the first 3.
        second_save = {
            'project_id': 'proj-reopen', 'name': 'Reopen Test',
            'layers': [{
                'layer_id': 'layer-after-reopen', 'kind': 'shapes', 'name': 'Shapes Layer 1', 'position': 0,
                'dumb_shapes': [
                    {'shape_id': 'ds-a', 'rings': [{'exterior': [[0, 0], [1, 0], [1, 1]], 'holes': []}]},
                    {'shape_id': 'ds-b', 'rings': [{'exterior': [[2, 0], [3, 0], [3, 1]], 'holes': []}]},
                    {'shape_id': 'ds-c', 'rings': [{'exterior': [[4, 0], [5, 0], [5, 1]], 'holes': []}]},
                    {'shape_id': 'ds-new', 'rings': [{'exterior': [[6, 0], [7, 0], [7, 1]], 'holes': []}]},
                ],
            }],
        }
        save_project_snapshot(self.conn, second_save)

        snapshot = get_project_snapshot(self.conn, 'proj-reopen')
        self.assertEqual(len(snapshot['layers']), 1)
        shape_ids = {d['shape_id'] for d in snapshot['layers'][0]['dumb_shapes']}
        self.assertEqual(shape_ids, {'ds-a', 'ds-b', 'ds-c', 'ds-new'})



class TestLibraryItems(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix='.sqlite', delete=False)
        self.tmp.close()
        self.conn = get_connection(self.tmp.name)
        run_migrations(self.conn)

    def tearDown(self):
        self.conn.close()
        os.unlink(self.tmp.name)

    def test_save_get_roundtrip_and_replace(self):
        save_library_item(self.conn, item_id='a', kind='shape', name='Stripes', payload={'generator': 'Striped Polygon', 'args': {'n': 5}})
        item = get_library_item(self.conn, 'a')
        self.assertEqual(item['name'], 'Stripes')
        self.assertEqual(item['payload']['args']['n'], 5)
        save_library_item(self.conn, item_id='a', kind='shape', name='Stripes 2', payload={'x': 1})
        self.assertEqual(get_library_item(self.conn, 'a')['name'], 'Stripes 2')
        self.assertEqual(len(list_library_items(self.conn)), 1)

    def test_list_filters_by_kind(self):
        save_library_item(self.conn, item_id='s', kind='shape', name='S', payload={})
        save_library_item(self.conn, item_id='p', kind='pattern', name='P', payload={'channels': {}})
        self.assertEqual([i['id'] for i in list_library_items(self.conn, kind='pattern')], ['p'])
        self.assertEqual(len(list_library_items(self.conn)), 2)

    def test_delete(self):
        save_library_item(self.conn, item_id='a', kind='shape', name='A', payload={})
        self.assertTrue(delete_library_item(self.conn, 'a'))
        self.assertFalse(delete_library_item(self.conn, 'a'))
        self.assertIsNone(get_library_item(self.conn, 'a'))

    def test_unknown_kind_rejected(self):
        with self.assertRaises(Exception):
            save_library_item(self.conn, item_id='a', kind='nope', name='A', payload={})

if __name__ == '__main__':
    unittest.main()
