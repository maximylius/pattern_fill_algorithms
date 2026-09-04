"""Tests for Phase 5 (per-polygon color/optimization architecture): `resolve_group_color_rule` in
models/channels.py -- resolving a GroupColorRule (default + per-key ChannelBinding-or-literal
bindings) against a shape's `group_keys` into one hex color per entry.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_group_color_rule.py -v
"""
import os
import sys
import unittest

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from api.py_patterns.models.channels import resolve_group_color_rule, resolve_hierarchical_color_rule


class TestHierarchicalColorRule(unittest.TestCase):
    """Cascading "Whole shape / Ring / Element / Polygon" rule -- each level sparse, most-specific
    non-empty level wins per polygon."""

    def setUp(self):
        self.group_by = ['ring', 'element']
        self.group_keys = [
            (0, 0), (0, 1), (0, 2),
            (1, 0), (1, 1), (1, 2),
        ]

    def test_whole_shape_only(self):
        rule_levels = {"": {"defaultBinding": "#ff0000"}}
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {})
        self.assertTrue(all(v == "#ff0000" for v in result.values()))

    def test_ring_overrides_whole_shape_for_its_own_polygons_only(self):
        rule_levels = {
            "": {"defaultBinding": "#ff0000"},
            "ring": {"perKeyBindings": {"[1]": "#00ff00"}},
        }
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {})
        for k in [(1, 0), (1, 1), (1, 2)]:
            self.assertEqual(result[k], "#00ff00")
        for k in [(0, 0), (0, 1), (0, 2)]:
            self.assertEqual(result[k], "#ff0000")

    def test_polygon_level_overrides_ring_level_for_one_polygon(self):
        rule_levels = {
            "": {"defaultBinding": "#ff0000"},
            "ring": {"perKeyBindings": {"[1]": "#00ff00"}},
            "ring,element": {"perKeyBindings": {"[1,2]": "#0000ff"}},
        }
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {})
        self.assertEqual(result[(1, 2)], "#0000ff")       # most specific: Polygon entry wins
        self.assertEqual(result[(1, 0)], "#00ff00")       # falls to Ring
        self.assertEqual(result[(0, 0)], "#ff0000")       # falls to Whole shape

    def test_ring_and_element_are_siblings_ring_wins_tiebreak(self):
        # Both same specificity (one axis each) and both apply to (0,0) -- 'ring' comes first in
        # group_by, so it's the deterministic tiebreak winner per _axis_subsets_by_specificity.
        rule_levels = {
            "ring": {"perKeyBindings": {"[0]": "#ring-color"}},
            "element": {"perKeyBindings": {"[0]": "#element-color"}},
        }
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {})
        self.assertEqual(result[(0, 0)], "#ring-color")

    def test_element_level_alone_does_not_leak_into_ring_only_query(self):
        # A ring-level lookup must never match an element-level entry -- they're incomparable,
        # not ancestor/descendant.
        rule_levels = {"element": {"perKeyBindings": {"[0]": "#element-color"}}}
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {})
        # (1, 0) has element index 0 -- should still pick up the element-level entry...
        self.assertEqual(result[(1, 0)], "#element-color")
        # ...but (0, 1) has a different element index and no level applies -- falls to gray.
        self.assertEqual(result[(0, 1)], "#808080")

    def test_no_matching_level_falls_back_to_previous_then_gray(self):
        rule_levels = {}
        previous = {(0, 0): "#123456"}
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {}, previous=previous)
        self.assertEqual(result[(0, 0)], "#123456")
        self.assertEqual(result[(0, 1)], "#808080")

    def test_empty_perkeybindings_still_falls_through_to_coarser_default(self):
        rule_levels = {
            "ring,element": {"perKeyBindings": {}},
            "": {"defaultBinding": "#ff0000"},
        }
        result = resolve_hierarchical_color_rule(rule_levels, self.group_by, self.group_keys, {})
        self.assertTrue(all(v == "#ff0000" for v in result.values()))


class TestResolveGroupColorRule(unittest.TestCase):
    def setUp(self):
        self.group_by = ['ring', 'element']
        self.group_keys = [
            (0, 0), (0, 1), (0, 2),
            (1, 0), (1, 1), (1, 2),
        ]

    def test_all_default_static(self):
        rule = {"defaultBinding": "#ff0000"}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertTrue(all(v == "#ff0000" for v in result.values()))
        self.assertEqual(len(result), 6)

    def test_per_key_override_static(self):
        rule = {
            "defaultBinding": "#ff0000",
            "perKeyBindings": {"[0,1]": "#00ff00"},
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(result[(0, 1)], "#00ff00")
        self.assertEqual(result[(0, 0)], "#ff0000")
        self.assertEqual(result[(1, 2)], "#ff0000")

    def test_per_key_via_manual_color_channel(self):
        channels_by_id = {
            'chan1': {'kind': 'manual_color', 'id': 'chan1', 'name': 'Blue', 'value': '#0000ff'},
        }
        rule = {
            "defaultBinding": "#ff0000",
            "perKeyBindings": {
                "[1,0]": {'channelId': 'chan1', 'start_val': 0.0, 'factor': 1.0, 'easing_fun': 'none'},
            },
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, channels_by_id)
        self.assertEqual(result[(1, 0)], "#0000ff")
        self.assertEqual(result[(0, 0)], "#ff0000")

    def test_projected_groupby_subset(self):
        # Color rule keyed only by 'ring' -- every element in that ring shares the color.
        rule = {
            "groupBy": ["ring"],
            "defaultBinding": "#ff0000",
            "perKeyBindings": {"[1]": "#00ff00"},
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        for k in [(1, 0), (1, 1), (1, 2)]:
            self.assertEqual(result[k], "#00ff00")
        for k in [(0, 0), (0, 1), (0, 2)]:
            self.assertEqual(result[k], "#ff0000")

    def test_non_static_channel_resolves_via_gradient_not_hue_wheel(self):
        # A Calc channel resolving to exactly the easing_kwargs upperbound should land on
        # gradientTo; resolving to lowerbound should land on gradientFrom.
        channels_by_id = {
            'calc_hi': {'kind': 'calc', 'id': 'calc_hi', 'name': 'Hi',
                        'calculation': {'tokens': [{'type': 'operand', 'mode': 'static', 'value': 1.0}]}},
            'calc_lo': {'kind': 'calc', 'id': 'calc_lo', 'name': 'Lo',
                        'calculation': {'tokens': [{'type': 'operand', 'mode': 'static', 'value': 0.0}]}},
        }
        rule_hi = {
            "defaultBinding": {
                'channelId': 'calc_hi', 'start_val': 0.0, 'factor': 1.0, 'easing_fun': 'none',
                'easing_kwargs': {'lowerbound': 0.0, 'upperbound': 1.0},
                'gradientFrom': '#000000', 'gradientTo': '#ff0000',
            },
        }
        result = resolve_group_color_rule(rule_hi, self.group_by, self.group_keys, channels_by_id)
        self.assertEqual(next(iter(result.values())), '#ff0000')

        rule_lo = {
            "defaultBinding": {
                'channelId': 'calc_lo', 'start_val': 0.0, 'factor': 1.0, 'easing_fun': 'none',
                'easing_kwargs': {'lowerbound': 0.0, 'upperbound': 1.0},
                'gradientFrom': '#000000', 'gradientTo': '#ff0000',
            },
        }
        result = resolve_group_color_rule(rule_lo, self.group_by, self.group_keys, {**channels_by_id})
        self.assertEqual(next(iter(result.values())), '#000000')

    def test_dangling_channel_falls_back_to_previous(self):
        rule = {
            "defaultBinding": "#ff0000",
            "perKeyBindings": {
                "[0,0]": {'channelId': 'does-not-exist', 'start_val': 0.0, 'factor': 1.0, 'easing_fun': 'none'},
            },
        }
        previous = {(0, 0): "#123456"}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {}, previous=previous)
        self.assertEqual(result[(0, 0)], "#123456")

    def test_dangling_channel_no_previous_falls_back_to_gray(self):
        rule = {
            "defaultBinding": "#ff0000",
            "perKeyBindings": {
                "[0,0]": {'channelId': 'does-not-exist', 'start_val': 0.0, 'factor': 1.0, 'easing_fun': 'none'},
            },
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(result[(0, 0)], "#808080")

    def test_per_key_json_key_matches_js_json_stringify_format(self):
        # Regression: jkey lookups must use compact separators (no space after comma) to match
        # JS's JSON.stringify([0, 1]) -> "[0,1]" -- Python's json.dumps default ("[0, 1]", WITH a
        # space) previously never matched a per-key override authored through the real UI, which
        # builds its keys via JS JSON.stringify. Passing the key in the JS-compact format here must
        # actually hit the override, not silently fall back to defaultBinding.
        rule = {
            "defaultBinding": "#ff0000",
            "perKeyBindings": {"[0,1]": "#00ff00"},  # no space -- exactly what JSON.stringify emits
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(result[(0, 1)], "#00ff00")

    def test_group_key_no_longer_present_is_simply_absent(self):
        # If a caller passes a group_keys list that shrank since a rule/previous snapshot was
        # made, resolve_group_color_rule just doesn't emit an entry for the missing key -- no
        # crash, no stale ghost entry.
        rule = {"defaultBinding": "#ff0000"}
        smaller_keys = self.group_keys[:3]
        result = resolve_group_color_rule(rule, self.group_by, smaller_keys, {})
        self.assertEqual(len(result), 3)
        self.assertNotIn((1, 0), result)


class TestExactAssignmentMode(unittest.TestCase):
    def setUp(self):
        self.group_by = ['ring']
        self.group_keys = [(0,), (1,), (2,)]

    def test_n_equals_m_matches_brute_force(self):
        # N=M=3: with real targetColors given, Hungarian should pick the exact-match permutation
        # (each key's target color IS one of the candidates), matching brute-force optimal cost 0.
        candidates = ["#ff0000", "#00ff00", "#0000ff"]
        # Shuffle target assignment relative to candidate order to make the test non-trivial.
        targets = {"[0]": "#0000ff", "[1]": "#ff0000", "[2]": "#00ff00"}
        rule = {
            "mode": "exact_assignment",
            "candidateColors": candidates,
            "targetColors": targets,
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(result[(0,)], "#0000ff")
        self.assertEqual(result[(1,)], "#ff0000")
        self.assertEqual(result[(2,)], "#00ff00")
        # Exact assignment -- every candidate used exactly once.
        self.assertEqual(sorted(result.values()), sorted(candidates))

    def test_n_greater_than_m_cycles_candidates(self):
        # N=5 keys, M=2 candidates -- candidateColors gets cycled (cycle_list) up to N=5 before
        # assignment, so every key still gets SOME candidate color, no crash.
        group_keys = [(0,), (1,), (2,), (3,), (4,)]
        candidates = ["#ff0000", "#00ff00"]
        rule = {"mode": "exact_assignment", "candidateColors": candidates}
        result = resolve_group_color_rule(rule, self.group_by, group_keys, {})
        self.assertEqual(len(result), 5)
        for v in result.values():
            self.assertIn(v, candidates)

    def test_no_candidate_colors_falls_back_to_previous_or_gray(self):
        rule = {"mode": "exact_assignment", "candidateColors": []}
        previous = {(0,): "#123456"}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {}, previous=previous)
        self.assertEqual(result[(0,)], "#123456")
        self.assertEqual(result[(1,)], "#808080")

    def test_placeholder_cost_without_targets_still_assigns_distinctly(self):
        # No targetColors given (today's real-world case: no image signal reaches this function) --
        # placeholder index-distance cost should still produce a valid, distinct-where-possible
        # assignment for N == M.
        candidates = ["#ff0000", "#00ff00", "#0000ff"]
        rule = {"mode": "exact_assignment", "candidateColors": candidates}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(sorted(result.values()), sorted(candidates))


class TestImplicitSingleGroup(unittest.TestCase):
    """An UNGROUPED shape (no real structural grouping) is given the implicit single-group
    representation `group_by=['shape'], group_keys=[[0]]` -- one slot covering the whole shape --
    so it flows through this SAME function with zero special-casing (see api.py's
    `/api/load-interface/smart-shapes/generate` and the new `/api/resolve-group-color-rule` route,
    both of which fall back to exactly this shape when a shape has no real `grouping`)."""

    def setUp(self):
        self.group_by = ['shape']
        self.group_keys = [(0,)]

    def test_default_mode_static(self):
        rule = {"defaultBinding": "#123456"}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(result, {(0,): "#123456"})

    def test_default_mode_falls_back_to_previous_on_dangling_channel(self):
        rule = {"defaultBinding": {"__channelBinding__": True, "channelId": "does-not-exist"}}
        previous = {(0,): "#abcdef"}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {}, previous=previous)
        self.assertEqual(result, {(0,): "#abcdef"})

    def test_exact_assignment_mode_single_slot_picks_a_candidate(self):
        candidates = ["#ff0000", "#00ff00", "#0000ff"]
        rule = {"mode": "exact_assignment", "candidateColors": candidates}
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(len(result), 1)
        self.assertIn(result[(0,)], candidates)

    def test_exact_assignment_mode_with_target_color_picks_nearest(self):
        # A single slot with a real target color should pick whichever candidate is closest in LAB
        # space -- here the target IS one of the candidates exactly, so that one must win.
        candidates = ["#ff0000", "#00ff00", "#0000ff"]
        rule = {
            "mode": "exact_assignment",
            "candidateColors": candidates,
            "targetColors": {"[0]": "#00ff00"},
        }
        result = resolve_group_color_rule(rule, self.group_by, self.group_keys, {})
        self.assertEqual(result[(0,)], "#00ff00")


if __name__ == '__main__':
    unittest.main()
