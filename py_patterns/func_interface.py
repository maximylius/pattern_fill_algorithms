import inspect
import re as _re
from numpy import linspace as _np_linspace
import json as _json
import locale

# Ensure "." is used as decimal separator everywhere
try:
    locale.setlocale(locale.LC_ALL, 'C')
except locale.Error:
    pass

def _json_safe(val):
    """Return val if JSON-serialisable, otherwise its repr() string."""
    if val is inspect.Parameter.empty:
        return None
    # Convert tuples to lists for JSON compatibility
    if isinstance(val, tuple):
        val = list(val)
    try:
        _json.dumps(val)
        return val
    except (TypeError, ValueError):
        return repr(val)

def _type_name(annotation):
    """Return a plain string name for a type annotation."""
    if annotation is inspect.Parameter.empty:
        return ''
    return getattr(annotation, '__name__', str(annotation))


def _parse_docstring_params(func):
    """Extract {param: description} from docstring (numpy or Sphinx/RST style)."""
    doc = func.__doc__ or ''
    result = {}

    # Sphinx/RST style: :param name: description (possibly multi-line before next :tag:)
    for m in _re.finditer(
        r':param\s+(\w+):\s*(.+?)(?=\s*:param\s+|\s*:type\s+|\s*:return|\s*\Z)',
        doc, _re.DOTALL
    ):
        desc = ' '.join(m.group(2).strip().splitlines()).strip()
        result[m.group(1)] = desc

    # Numpy style: Parameters\n----------\nname : type\n    description
    np_section = _re.search(
        r'Parameters\s*\n\s*-+\s*\n(.*?)(?:\n\s*\n\s*[A-Z]|\Z)', doc, _re.DOTALL
    )
    if np_section:
        section = np_section.group(1)
        for pm in _re.finditer(
            r'^(\w+)\s*:.*?\n((?:[ \t]+\S.*\n?)*)', section, _re.MULTILINE
        ):
            desc = ' '.join(line.strip() for line in pm.group(2).strip().splitlines())
            desc = desc.replace('``', '"')
            result[pm.group(1)] = desc  # numpy overrides sphinx

    return result


def _parse_inline_comments(func):
    """Extract {param: comment} from inline # comments on parameter definition lines."""
    try:
        source = inspect.getsource(func)
    except (OSError, TypeError):
        return {}
    result = {}
    for line in source.splitlines():
        m = _re.match(r'\s+(\w+)\s*(?::\s*\S+)?\s*=.*?#\s*(.+)$', line)
        if m:
            result[m.group(1)] = m.group(2).strip()
    return result


def get_param_descriptions(func):
    """Return {param_name: description_string} combining inline comments and docstring."""
    result = _parse_inline_comments(func)
    result.update(_parse_docstring_params(func))  # docstring overrides inline comments
    return result


def get_default_params(func):
    descriptions = get_param_descriptions(func)
    return {
        name: {
            'default': _json_safe(param.default),
            'type': _type_name(param.annotation),
            'description': descriptions.get(name, ''),
        }
        for name, param in inspect.signature(func).parameters.items()
    }

def get_funcs_from_module(module, names_to_check=[], ignore_names=True, not_starts_with=['_']):
    if ignore_names:
        return [k for k in module.__dict__.keys() if not k in names_to_check and not any([k.startswith(s) for s in not_starts_with])]
    return [k for k in module.__dict__.keys() if k in names_to_check and not any([k.startswith(s) for s in not_starts_with])]

def get_default_params_for_funcs_from_module(module, names_to_check=[], ignore_names=True, not_starts_with=['_']):
    return {
        func_name: get_default_params(module.__dict__[func_name])
        for func_name in get_funcs_from_module(module, names_to_check, ignore_names, not_starts_with)
    }

def get_default_params_for_funcs_from_progress_easing(kwargs:dict={}, n_steps:int=100):
    import py_patterns.progress_easing as progress_easing
    return {
        func_name: param_info
        for func_name, param_info in
        get_default_params_for_funcs_from_module(progress_easing, names_to_check=[], ignore_names=True, not_starts_with=['_']).items()
    }

def get_vals_non_default_params(func_name, module, kwargs:dict={}, n_steps:int=100):
    return {
        'values': [module.__dict__[func_name](i, **kwargs) for i in _np_linspace(0,10,n_steps)],
        'param_info': get_default_params(module.__dict__[func_name])
    }


def get_randomizers():
    import py_patterns.randomizer as randomizer
    result = {}
    for class_name in randomizer.__dict__.keys():
        if class_name.startswith('Randomizer') and class_name != 'Randomizer':
            params = get_default_params(randomizer.__dict__[class_name])
            result[class_name] = [{'name': k, **v} for k, v in params.items()]
    return result

def get_smart_shapes():
    from py_patterns.smart_shapes.circle_rays import create_circle_rays
    from py_patterns.smart_shapes.circle_sectors import create_circle_sectors
    from py_patterns.smart_shapes.module_hex import create_smart_hex
    from py_patterns.smart_shapes.ngon import create_ngon
    from py_patterns.smart_shapes.std_lattice import create_lattice
    from py_patterns.smart_shapes.hex_lattice import create_hex_lattice
    from py_patterns.smart_shapes.kairo_lattice import create_kairo_lattice
    from py_patterns.smart_shapes.octa_sq_lattice import create_octa_sq_lattice

    # Display name mappings for lattice functions
    display_names = {
        'create_lattice': 'Quadrilateral Lattice',
        'create_hex_lattice': 'Hexagon Lattice',
        'create_kairo_lattice': 'Kairo-Pentagon Lattice',
        'create_octa_sq_lattice': 'Octagon Square Lattice',
    }

    result = {}
    all_funcs = [
        create_circle_rays, create_circle_sectors, create_smart_hex, create_ngon,
        create_lattice, create_hex_lattice, create_kairo_lattice, create_octa_sq_lattice
    ]
    for func in all_funcs:
        params = get_default_params(func)
        # Use custom display name for lattices, function name for others
        name = display_names.get(func.__name__, func.__name__)
        # Return as ordered array to guarantee function-signature order on the client
        result[name] = [{'name': k, **v} for k, v in params.items()]
    return result

def get_make_wiggly_interface():
    from py_patterns.smart_shapes.curve_modifications import make_wiggly
    return get_default_params(make_wiggly)


def get_lattice_interface():
    from py_patterns.smart_shapes.std_lattice import create_lattice, create_lattice_params
    from py_patterns.smart_shapes.hex_lattice import create_hex_lattice, create_hex_lattice_params
    from py_patterns.smart_shapes.kairo_lattice import create_kairo_lattice, create_kairo_lattice_params
    from py_patterns.smart_shapes.octa_sq_lattice import create_octa_sq_lattice, create_octa_sq_lattice_params
    from py_patterns.smart_shapes.trgl_lattice import create_trgl_lattice, create_trgl_lattice_params

    # Display name mappings for lattice functions
    display_names = {
        'create_lattice': 'Quadrilateral Lattice',
        'create_hex_lattice': 'Hexagon Lattice',
        'create_kairo_lattice': 'Kairo-Pentagon Lattice',
        'create_octa_sq_lattice': 'Octagon Square Lattice',
        'create_trgl_lattice': 'Triangle Lattice',
    }

    result = {}
    funcs = [
        create_lattice,
        create_hex_lattice,
        create_kairo_lattice,
        create_octa_sq_lattice,
        create_trgl_lattice,
    ]
    for func in funcs:
        params = get_default_params(func)
        name = display_names.get(func.__name__, func.__name__)
        # Return as ordered array to match get_smart_shapes format
        result[name] = [{'name': k, **v} for k, v in params.items()]
    return result