"""Tests for Phase 3 (structural grouping): grouped meld=False output from circle_sectors /
circle_rays (circle_sectors(n=1, ...) also covers what circle_segments used to, before that
shape was deleted as a redundant special case -- see TestCircleSegmentsGrouping below), the new
`select_group` chain op, and the multi-shape-input default switching from an implicit union to
`group` (unmelded MultiPolygon).

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_structural_grouping.py -v
or directly:
    api/patterns/Scripts/python.exe api/py_patterns/tests/test_structural_grouping.py
"""
import math
import os
import sys
import unittest

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from shapely.geometry import MultiPolygon, Polygon

from api.py_patterns.smart_shapes.circle_sectors import create_circle_sectors
from api.py_patterns.smart_shapes.circle_rays import create_circle_rays
from api.py_patterns.smart_shapes.smart_shape_helpers import GroupedGeom
from api.py_patterns.models.shape_operations import ext_select_group, resolve_group_selection, SHAPE_OPERATIONS
from api.api import _chain_node_to_module_data


class TestCircleSectorsGrouping(unittest.TestCase):
    def test_grouped_output_index_aligned(self):
        n = 8
        result = create_circle_sectors(n=n, radius=100, rings=[0.5], every_nth=[], meld=False, return_groups=True)
        self.assertIsInstance(result, GroupedGeom)
        self.assertEqual(result.group_by, ['ring', 'element'])
        self.assertEqual(len(result.group_keys), len(result.geom.geoms))
        # rings=[0.5] -> pts=[1.0, 0.5, 0.0] -> a single solid band (index 0, from 1.0 to 0.5)
        # x n sectors.
        ring_indices = {k[0] for k in result.group_keys}
        element_indices = {k[1] for k in result.group_keys}
        self.assertEqual(ring_indices, {0})
        self.assertEqual(element_indices, set(range(n)))

        # A hand-checked element index should map to the geometrically-correct polygon: element 0
        # is centered on angle 0 (center_sector defaults True), so its centroid should sit at
        # roughly angle 0 (pointing toward +y in this shape's coordinate convention).
        for idx, key in enumerate(result.group_keys):
            if key == (0, 0):
                cx, cy = result.geom.geoms[idx].centroid.x, result.geom.geoms[idx].centroid.y
                angle = math.degrees(math.atan2(cx, cy))
                self.assertLess(abs(angle), 360 / n)
                break
        else:
            self.fail("no polygon found for key (0, 0)")

    def test_return_groups_flag_is_now_a_noop(self):
        # Design correction (post-Phase-4): `return_groups` no longer gates whether grouping
        # exists -- a GroupedGeom always comes back regardless of this flag's value.
        result_true = create_circle_sectors(n=6, radius=100, meld=False, return_groups=True)
        result_false = create_circle_sectors(n=6, radius=100, meld=False, return_groups=False)
        self.assertIsInstance(result_true, GroupedGeom)
        self.assertIsInstance(result_false, GroupedGeom)

    def test_meld_true_still_produces_grouped_geom(self):
        # Design correction (post-Phase-4): meld=True no longer suppresses grouping -- it only
        # controls whether touching/overlapping parts get fused.
        result = create_circle_sectors(n=6, radius=100, meld=True, return_groups=True)
        self.assertIsInstance(result, GroupedGeom)

    def test_disjoint_parts_identical_regardless_of_meld(self):
        # Genuinely disjoint sectors -- every_nth=[2] (default keep_nth=False) discards every
        # other sector, so surviving sectors always have a removed (gap) sector between them and
        # never share a boundary edge with each other -- the only place any two of them "touch"
        # at all is the shared center apex vertex (a single point), which must NOT count as a
        # fuse-worthy seam (see assemble_grouped's `_shares_seam`). meld=True must therefore
        # produce the exact same parts, order, and singleton keys as meld=False.
        kwargs = dict(n=8, radius=100, rings=[0.5], every_nth=[2], meld=True)
        melded = create_circle_sectors(**kwargs)
        unmelded = create_circle_sectors(**{**kwargs, 'meld': False})
        self.assertEqual(len(melded.group_keys), len(unmelded.group_keys))
        self.assertEqual(list(melded.group_keys), list(unmelded.group_keys))
        self.assertEqual(len(melded.geom.geoms), len(unmelded.geom.geoms))
        for a, b in zip(melded.geom.geoms, unmelded.geom.geoms):
            self.assertTrue(a.equals(b))
        # No key should be compound (tuple-of-tuples) when nothing touched.
        for k in melded.group_keys:
            self.assertTrue(all(not isinstance(part, tuple) for part in k))

    def test_touching_rings_fuse_under_compound_key_when_melded(self):
        # rings=[] with a single solid band from 1.0 to 0.0 and only ONE sector (n=1, full circle)
        # -- there's exactly one part, so use two adjacent radial rings instead: rings=[0.5]
        # gives one solid ring per sector already tested above for disjoint case. To get
        # genuinely-touching parts, use every_nth=[] (no gaps) so all sectors are solid and
        # share edges with their neighbors -- meld=True should fuse the touching sectors within
        # the same ring into fewer, larger parts with compound keys; meld=False keeps every
        # sector separate.
        unmelded = create_circle_sectors(n=8, radius=100, rings=[0.5], every_nth=[], meld=False)
        melded = create_circle_sectors(n=8, radius=100, rings=[0.5], every_nth=[], meld=True)
        self.assertEqual(len(unmelded.group_keys), 8)
        # All 8 adjacent same-ring sectors touch each other in a full ring -> one connected
        # component -> melded output collapses to fewer (typically 1) parts under a compound key.
        self.assertLess(len(melded.geom.geoms), len(unmelded.geom.geoms))
        self.assertTrue(any(
            len(k) > 0 and all(isinstance(part, tuple) for part in k)
            for k in melded.group_keys
        ))


class TestCircleRaysGrouping(unittest.TestCase):
    def test_grouped_output_index_aligned(self):
        n = 6
        result = create_circle_rays(n=n, radius=100, width=[15.0], rings=[0.5], meld=False, return_groups=True)
        self.assertIsInstance(result, GroupedGeom)
        self.assertEqual(result.group_by, ['ring', 'element'])
        self.assertEqual(len(result.group_keys), len(result.geom.geoms))
        element_indices = {k[1] for k in result.group_keys}
        self.assertTrue(element_indices.issubset(set(range(n))))


class TestCircleSegmentsGrouping(unittest.TestCase):
    """circle_segments.py was deleted -- functionally redundant with create_circle_sectors(n=1,
    ...) (a single sector spanning the full 360 degrees, making circle_sectors' sector-specific
    params moot and leaving it a strict superset of what circle_segments used to provide: its own
    rings plus the shared apply_linear_cuts decorator's cuts/cut_angles/cut_axis/cut_wiggle).
    These tests now exercise that equivalent call directly. Note circle_sectors' own group_by is
    ALWAYS ['ring', 'element'] (never ['ring'] alone or ['ring', 'cut'] the way the old
    circle_segments used to report) -- apply_linear_cuts does not add a 'cut' axis to group_by,
    it just splits/duplicates existing ring/element keys across whatever pieces a cut divides
    them into (see apply_linear_cuts' docstring in smart_shape_helpers.py). Verified empirically
    against the real circle_sectors(n=1, ...) output rather than assumed."""

    def test_grouped_output_single_axis_no_cuts(self):
        result = create_circle_sectors(n=1, radius=100, rings=[0.5], meld=False, return_groups=True)
        self.assertIsInstance(result, GroupedGeom)
        self.assertEqual(result.group_by, ['ring', 'element'])
        self.assertEqual(len(result.group_keys), len(result.geom.geoms))
        # n=1 -> a single sector/element, so the only real structural axis in play is 'ring'.
        ring_indices = {k[0] for k in result.group_keys}
        element_indices = {k[1] for k in result.group_keys}
        self.assertEqual(ring_indices, {0})
        self.assertEqual(element_indices, {0})

    def test_grouped_output_ring_and_cut_axes(self):
        # Two active cut stripes (four boundaries) so the single ring is actually split into
        # more than one piece -- preserves the original test's intent (grouping stays coherent
        # once cuts are involved) even though circle_sectors doesn't add a distinct 'cut' axis.
        result = create_circle_sectors(
            n=1, radius=100, rings=[0.5], cuts=[1.0, 0.75, 0.25, 0.0], meld=False, return_groups=True
        )
        self.assertIsInstance(result, GroupedGeom)
        self.assertEqual(result.group_by, ['ring', 'element'])
        self.assertEqual(len(result.group_keys), len(result.geom.geoms))
        self.assertGreater(len(result.geom.geoms), 1)
        ring_indices = {k[0] for k in result.group_keys}
        self.assertEqual(ring_indices, {0})


class TestSelectGroup(unittest.TestCase):
    def setUp(self):
        # 5 distinguishable unit squares laid out along the x-axis at 0,1,2,3,4.
        self.parts = [Polygon([(i, 0), (i + 1, 0), (i + 1, 1), (i, 1)]) for i in range(5)]
        self.mp = MultiPolygon(self.parts)

    def test_single_index(self):
        result = ext_select_group(self.mp, indices=2)
        self.assertTrue(result.equals(self.parts[2]))

    def test_negative_wrap_index(self):
        result = ext_select_group(self.mp, indices=-1)
        self.assertTrue(result.equals(self.parts[4]))

    def test_list_of_indices(self):
        result = ext_select_group(self.mp, indices=[0, 2, 4])
        self.assertIsInstance(result, MultiPolygon)
        self.assertEqual(len(result.geoms), 3)
        # Order preserved as in the original.
        for got, expected in zip(result.geoms, [self.parts[0], self.parts[2], self.parts[4]]):
            self.assertTrue(got.equals(expected))

    def test_range_stride_spec(self):
        result = ext_select_group(self.mp, indices=[{"from": 0, "to": 5, "step": 2}])
        self.assertIsInstance(result, MultiPolygon)
        self.assertEqual(len(result.geoms), 3)
        for got, expected in zip(result.geoms, [self.parts[0], self.parts[2], self.parts[4]]):
            self.assertTrue(got.equals(expected))

    def test_invert(self):
        result = ext_select_group(self.mp, indices=[0, 1], invert=True)
        self.assertIsInstance(result, MultiPolygon)
        self.assertEqual(len(result.geoms), 3)
        for got, expected in zip(result.geoms, [self.parts[2], self.parts[3], self.parts[4]]):
            self.assertTrue(got.equals(expected))

    def test_literal_plus_stride_combo(self):
        # "every nth AND mth" expressed as a literal index unioned with a strided range.
        result = ext_select_group(self.mp, indices=[1, {"from": 2, "to": 5, "step": 2}])
        self.assertIsInstance(result, MultiPolygon)
        # {1} | {2, 4} = {1, 2, 4}
        self.assertEqual(len(result.geoms), 3)
        for got, expected in zip(result.geoms, [self.parts[1], self.parts[2], self.parts[4]]):
            self.assertTrue(got.equals(expected))

    def test_registered_in_shape_operations(self):
        self.assertIs(SHAPE_OPERATIONS['select_group'], ext_select_group)


class TestResolveGroupSelectionCompoundKeys(unittest.TestCase):
    """Design correction (post-Phase-4): resolve_group_selection must match a semantic selection
    against BOTH plain singleton keys and compound/fused keys (tuple-of-tuples) produced when
    meld=True fuses touching parts -- selecting "ring 0" should find a part that's the fusion of
    ring0+ring1, not just a pure ring0 part."""

    def test_matches_singleton_keys(self):
        group_by = ['ring', 'element']
        group_keys = [(0, 0), (0, 1), (1, 0), (1, 1)]
        result = resolve_group_selection(group_keys, group_by, {'groupBy': ['ring'], 'keys': [[0]]})
        self.assertEqual(result, [0, 1])

    def test_matches_compound_key_via_any_constituent(self):
        group_by = ['ring', 'element']
        # index 1 is a fused part: originally ring0/element1 fused with ring1/element1.
        group_keys = [(0, 0), ((0, 1), (1, 1)), (1, 0)]
        result = resolve_group_selection(group_keys, group_by, {'groupBy': ['ring'], 'keys': [[0]]})
        self.assertIn(1, result)  # fused part matches because one constituent is ring 0
        self.assertEqual(result, [0, 1])

        result_ring1 = resolve_group_selection(group_keys, group_by, {'groupBy': ['ring'], 'keys': [[1]]})
        self.assertIn(1, result_ring1)  # same fused part also matches ring 1
        self.assertEqual(result_ring1, [1, 2])

    def test_full_compound_key_selection_still_works(self):
        group_by = ['ring', 'element']
        group_keys = [(0, 0), (0, 1)]
        result = resolve_group_selection(group_keys, group_by, {'keys': [[0, 1]]})
        self.assertEqual(result, [1])


class TestMultiShapeDefaultIsGroup(unittest.TestCase):
    def test_two_shapes_fold_into_group_not_union(self):
        node = {'shapes': ['a', 'b'], 'ops': []}
        module_data = _chain_node_to_module_data(node)
        self.assertEqual(module_data['operation'], 'group')
        self.assertEqual(module_data['shape'], 'a')
        self.assertEqual(module_data['args'], ['b'])

    def test_three_shapes_fold_left_associatively_via_group(self):
        node = {'shapes': ['a', 'b', 'c'], 'ops': []}
        module_data = _chain_node_to_module_data(node)
        self.assertEqual(module_data['operation'], 'group')
        self.assertEqual(module_data['args'], ['c'])
        self.assertEqual(module_data['shape']['operation'], 'group')
        self.assertEqual(module_data['shape']['args'], ['b'])

    def test_group_op_produces_unmelded_multipolygon_for_disjoint_shapes(self):
        s1 = Polygon([(0, 0), (1, 0), (1, 1), (0, 1)])
        s2 = Polygon([(5, 0), (6, 0), (6, 1), (5, 1)])
        group_fn = SHAPE_OPERATIONS['group']
        result = group_fn(s1, s2)
        self.assertIsInstance(result, MultiPolygon)
        self.assertEqual(len(result.geoms), 2)

    def test_group_op_keeps_overlapping_shapes_separate_unlike_union(self):
        s1 = Polygon([(0, 0), (2, 0), (2, 2), (0, 2)])
        s2 = Polygon([(1, 1), (3, 1), (3, 3), (1, 3)])
        group_fn = SHAPE_OPERATIONS['group']
        grouped = group_fn(s1, s2)
        self.assertIsInstance(grouped, MultiPolygon)
        self.assertEqual(len(grouped.geoms), 2)  # unmelded: both overlapping parts kept separate

        union_fn = SHAPE_OPERATIONS['union']
        unioned = union_fn(s1, s2)
        self.assertIsInstance(unioned, Polygon)  # union merges the overlap into one polygon


if __name__ == '__main__':
    unittest.main()
