"""Tests for a real bug found while chasing a live "bind_to_cell + Reactive Brightness crashes
Create Pattern with 'list index out of range'" report: a Reactive-kind ChannelBinding (the
"New/Use/Copy a channel" modal's own wire shape -- the only way a Reactive value is actually
authored through the current UI) was never handled anywhere in `PatternModule`'s reactive-input
hierarchy/resolution machinery, which was written against bare `ReactiveInput` only. Two separate
crash points, both fixed in `models/pattern_module.py`:
  - `_input_group_fingerprint`: `AttributeError: 'ChannelBinding' object has no attribute 'rel'`
  - `_resolve_input_group`'s geometric-fact loop: same underlying gap, one level deeper.
Plus a `SmartShape.cell`/`bind_to_cell` gap (models/smart_shape.py) -- a "module" that's really
just a bare, no-op wrapper around one smart shape (e.g. only a `bind_to_cell` chain op) resolves
to a plain SmartShape, and PatternModule unconditionally reads/writes `.cell` on every face
element, assuming ShapeModule's interface.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_channel_binding_in_pattern.py -v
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

from api.py_patterns.models.pattern_module import PatternModule
from api.py_patterns.models.inputs import ReactiveInput
from api.py_patterns.models.smart_shape import SmartShape
from api.py_patterns.models.channels import ChannelBinding, ReactiveChannel, OptimizingChannel


class TestSmartShapeCellInterface(unittest.TestCase):
    def test_smart_shape_has_cell_attribute(self):
        ss = SmartShape('N-Sided Polygon', {})
        self.assertIsNone(ss.cell)

    def test_smart_shape_bind_to_cell(self):
        ss = SmartShape('N-Sided Polygon', {})
        result = ss.bind_to_cell('fake-cell-geom')
        self.assertEqual(ss.cell, 'fake-cell-geom')
        self.assertIs(result, ss)  # chainable, matches ShapeModule.bind_to_cell


class TestInputGroupFingerprint(unittest.TestCase):
    def setUp(self):
        self.pm = PatternModule.__new__(PatternModule)

    def test_bare_reactive_input_fingerprint_unchanged(self):
        ri = ReactiveInput(rel='pixel', subtype='unit', layer_id='main_image', geo_ref='cell')
        fp = self.pm._input_group_fingerprint(ri)
        self.assertEqual(fp[0], 'pixel')
        self.assertEqual(fp[3], 'unit')

    def test_reactive_channel_binding_delegates_to_source(self):
        source = ReactiveInput(rel='pixel', subtype='unit', layer_id='main_image', geo_ref='cell')
        channel = ReactiveChannel(id='ch1', name='React1', source=source)
        binding = ChannelBinding(channel)
        fp = self.pm._input_group_fingerprint(binding)
        self.assertEqual(fp[0], 'pixel')
        self.assertEqual(fp[3], 'unit')

    def test_optimizing_channel_binding_gets_own_singleton_fingerprint(self):
        channel = OptimizingChannel(id='ch2', name='Opt1', bounds=(0.0, 1.0), max_iter=10,
                                     mode='minimize', objective_expr='area')
        binding = ChannelBinding(channel)
        fp = self.pm._input_group_fingerprint(binding)
        self.assertEqual(fp, ('__channel__', 'ch2'))


class TestResolveInputGroupHandlesReactiveChannelBinding(unittest.TestCase):
    def test_reactive_channel_binding_unwraps_to_its_source_geometric_fields(self):
        pm = PatternModule.__new__(PatternModule)
        pm.input_layers = {}
        pm._cells_flat = []
        source = ReactiveInput(rel='coords', subtype='x', geo_ref='cell', anchor=(0, 0), default=0.7)
        channel = ReactiveChannel(id='ch3', name='React2', source=source)
        binding = ChannelBinding(channel)  # no explicit default override on the binding itself
        # Empty `keys` -- just confirms no AttributeError is raised reaching/past the unwrap step.
        result = pm._resolve_input_group(binding, [], context=None)
        self.assertEqual(result, {})


if __name__ == '__main__':
    unittest.main()
