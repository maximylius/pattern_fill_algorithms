"""Tests for Color Fill's Dynamic mode -- resolving ONE ChannelBinding (or a plain Static hex) to
a single color, no shape/grouping involved. Exercises `channels.py::_resolve_color_binding_spec`
directly (the exact function `/api/resolve-color-binding` in api.py calls -- see that route's own
docstring), same convention `test_group_color_rule.py` already uses to avoid importing the full
Flask `api.api` module (heavy, and its own sys.path setup conflicts with pytest's rewrite-hook
import machinery for this project's package layout -- a live HTTP check against the real route
wiring is covered separately, see react-with-flask ROADMAP/CHANGELOG entries for this feature).

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_resolve_color_binding_endpoint.py -v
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

from api.py_patterns.models.channels import _resolve_color_binding_spec


class TestResolveColorBindingSpec(unittest.TestCase):
    def test_static_hex_passthrough(self):
        self.assertEqual(_resolve_color_binding_spec('#ff00aa', {}), '#ff00aa')

    def test_none_spec_returns_none(self):
        self.assertIsNone(_resolve_color_binding_spec(None, {}))

    def test_manual_color_channel(self):
        binding = {'channelId': 'chan1'}
        channels_by_id = {'chan1': {'id': 'chan1', 'name': 'c', 'kind': 'manual_color', 'value': '#123456'}}
        self.assertEqual(_resolve_color_binding_spec(binding, channels_by_id), '#123456')

    def test_manual_numeric_channel_resolves_via_gradient(self):
        # manual channel value=1.0, default [0,1] easing bounds -> t=1.0 -> gradientTo
        binding = {'channelId': 'chan2', 'gradientFrom': '#000000', 'gradientTo': '#ffffff'}
        channels_by_id = {'chan2': {'id': 'chan2', 'name': 'c', 'kind': 'manual', 'value': 1.0, 'min': 0.0, 'max': 1.0}}
        self.assertEqual(_resolve_color_binding_spec(binding, channels_by_id), '#ffffff')

    def test_manual_numeric_channel_midpoint(self):
        binding = {'channelId': 'chan2b', 'gradientFrom': '#000000', 'gradientTo': '#ffffff'}
        channels_by_id = {'chan2b': {'id': 'chan2b', 'name': 'c', 'kind': 'manual', 'value': 0.5, 'min': 0.0, 'max': 1.0}}
        self.assertEqual(_resolve_color_binding_spec(binding, channels_by_id), '#808080')

    def test_calc_expression_deterministic(self):
        # A plain-literal Calc expression is fully deterministic -- exactly the kind of binding a
        # live Playwright probe of Color Fill's Dynamic mode would configure for a predictable
        # result.
        binding = {'channelId': 'chan3', 'gradientFrom': '#000000', 'gradientTo': '#ffffff'}
        channels_by_id = {'chan3': {
            'id': 'chan3', 'name': 'c', 'kind': 'calc',
            'calculation': {'tokens': [{'type': 'number', 'mode': 'static', 'value': 0.5}]},
        }}
        self.assertEqual(_resolve_color_binding_spec(binding, channels_by_id), '#808080')

    def test_dangling_channel_reference_raises(self):
        binding = {'channelId': 'does-not-exist'}
        with self.assertRaises(Exception):
            _resolve_color_binding_spec(binding, {})


if __name__ == '__main__':
    unittest.main()
