import inspect
import re as _re
import json as _json
import locale
import dataclasses
from numpy import linspace as _np_linspace
from typing import get_origin, get_args, get_type_hints, Literal, Union
import inspect
from typing import Annotated, Any, Union, List, Tuple, Iterable

from py_patterns.smart_shapes.circle_rays import create_circle_rays
from py_patterns.smart_shapes.circle_sectors import create_circle_sectors
from py_patterns.smart_shapes.circle_segments import create_circle_segments
from py_patterns.smart_shapes.ngon import create_ngon
from py_patterns.lattices.quad_lattice import create_quad_lattice
from py_patterns.lattices.hex_lattice import create_hex_lattice
from py_patterns.lattices.trgl_lattice import create_trgl_lattice
from py_patterns.lattices.cairo_lattice import create_cairo_lattice
from py_patterns.lattices.octa_sq_lattice import create_octa_sq_lattice
from py_patterns.lattices.spiral_quad_lattice import create_spiral_lattice
from py_patterns.lattices.einstein_tile import create_einstein_tile_lattice
from py_patterns.geom_helpers.curve_modifications import make_artistic_curve, make_artistic_curve_param_variants

# Ensure "." is used as decimal separator everywhere
try:
    locale.setlocale(locale.LC_ALL, 'C')
except locale.Error:
    pass


def _json_safe(val):
    """Return val if JSON-serialisable, otherwise its repr() string."""
    if val is inspect.Parameter.empty:
        return None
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
    if annotation is type(None):
        return 'None'
    if get_origin(annotation) is Union:
        # "Union" alone tells the user nothing about what's actually accepted (e.g. a seed field's
        # int | None) — spell out the member types instead, e.g. "int | None".
        return ' | '.join(_type_name(a) for a in get_args(annotation))
    return getattr(annotation, '__name__', str(annotation))


def _parse_docstring_params(func):
    """Extract {param: description} from docstring (numpy or Sphinx/RST style)."""
    doc = func.__doc__ or ''
    result = {}

    for m in _re.finditer(
        r':param\s+(\w+):\s*(.+?)(?=\s*:param\s+|\s*:type\s+|\s*:return|\s*\Z)',
        doc, _re.DOTALL
    ):
        desc = ' '.join(m.group(2).strip().splitlines()).strip()
        result[m.group(1)] = desc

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
            result[pm.group(1)] = desc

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
    result.update(_parse_docstring_params(func))
    return result


def _union_list_element_type(annotation) -> str | None:
    """If annotation is Union[..., list[Y], ...], return the type name of Y (e.g. 'float').
    Returns None when no list arg is present in the Union."""
    if get_origin(annotation) is not Union:
        return None
    for arg in get_args(annotation):
        if arg is list or get_origin(arg) is list:
            inner_args = get_args(arg)
            return _type_name(inner_args[0]) if inner_args else 'float'
    return None


def _plain_list_element_type(annotation) -> str | None:
    """If annotation is list[Y] (or List[Y]) directly (not wrapped in a Union), return the
    type name of Y, e.g. 'float' for list[float]. Returns None for Literal/nested-container
    element types, where a single type name wouldn't be meaningful."""
    if get_origin(annotation) is not list:
        return None
    args = get_args(annotation)
    if not args or get_origin(args[0]) is not None:
        return None
    return _type_name(args[0])


def _element_options(annotation):
    """If annotation is a bare Literal[v1, v2, ...] or list[Literal[v1, v2, ...]], return
    [v1, v2, ...]. Else None."""
    if annotation is inspect.Parameter.empty:
        return None
    origin = get_origin(annotation)
    if origin is Literal:
        return list(get_args(annotation))
    if origin is list:
        args = get_args(annotation)
        if args:
            inner_origin = get_origin(args[0])
            if inner_origin is Literal:
                return list(get_args(args[0]))
    return None


def get_default_params(func):
    descriptions = get_param_descriptions(func)
    result = {}
    for name, param in inspect.signature(func).parameters.items():
        entry = {
            'default': _json_safe(param.default),
            'type': _type_name(param.annotation),
            'description': descriptions.get(name, ''),
        }
        opts = _element_options(param.annotation)
        if opts is not None:
            entry['element_options'] = opts
        result[name] = entry
    return result

def get_nth_arg_key(func, n):
    return list(inspect.signature(func).parameters.keys())[n]


def apply_param_type(val: Any, func: callable, kwarg: str):
    sig = inspect.signature(func)
    param = sig.parameters.get(kwarg)
    
    if not param or param.annotation is inspect.Parameter.empty:
        return val

    def cast_value(value, annotation):
        # Falls annotation ein Tuple ist (von get_args bei Union/Annotated), nimm das erste Element
        if isinstance(annotation, tuple):
            annotation = annotation[0] if annotation else Any

        origin = get_origin(annotation)
        args = get_args(annotation)

        # 1. Annotated auflösen
        if origin is Annotated:
            return cast_value(value, args[0])
                # 2. Union / Optional (z.B. Union[int, float, None])
        
        if origin is Union:
            # Wir filtern None aus (für Optional)
            possible_types = [a for a in args if a is not type(None)]
            
            for t in possible_types:
                try:
                    # Versuche den Cast für diesen spezifischen Typ
                    # Wenn es klappt, geben wir den konvertierten Wert zurück
                    return cast_value(value, t)
                except (ValueError, TypeError):
                    # Wenn dieser Typ nicht passt, probiere den nächsten in der Union
                    continue
            
            # Wenn gar nichts passt (und die Union None erlaubte), 
            # könnte man hier den Originalwert oder None zurückgeben
            return value


        # 3. Literal handling (z.B. Literal['auto', 'mvc'])
        if origin is Literal:
            # Bei Literals konvertieren wir den Wert in den Typ des ersten erlaubten Wertes
            # Wenn Literal['auto'] und value='auto', bleibt es str.
            if args:
                target_type = type(args[0])
                try:
                    casted = target_type(value)
                    if casted in args: return casted
                except:
                    pass
            return value

        # 4. Listen / Sets rekursiv
        if origin in (list, List, set, Iterable):
            item_type = args[0] if args else Any
            if isinstance(value, (list, tuple, set)):
                container = list if origin in (list, List, Iterable) else set
                return container(cast_value(item, item_type) for item in value)
            return value

        # 5. Tuples
        if origin in (tuple, Tuple):
            if not isinstance(value, (list, tuple)): return value
            if len(args) == 2 and args[1] is Ellipsis:
                return tuple(cast_value(item, args[0]) for item in value)
            return tuple(cast_value(v, t) for v, t in zip(value, args))

        # 6. Basis-Typen
        try:
            if annotation is int:
                # round(), not a bare int() truncation -- int(2.9) silently drops to 2 instead of
                # rounding to 3, a systematic downward bias for any eased/transformed value that
                # lands on a non-integer (e.g. a channel's start_val + factor*easing(...) result).
                return int(round(value))
            if annotation in (float, str):
                return annotation(value)
            if annotation is bool:
                if isinstance(value, str):
                    return value.lower() not in ("false", "0", "no", "none", "")
                return bool(value)
        except:
            return value

        return value

    return cast_value(val, param.annotation)


def get_detailed_params(func):
    # inspect.signature(func) (no unwrap) already correctly resolves decorator-injected params
    # (apply_geom_transforms' rotation/scale_x/.../apply_linear_cuts' cuts/cut_angles) via each
    # wrapper's own explicit __signature__ -- inspect.unwrap() was stripping straight past those
    # down to the raw undecorated function, silently hiding every injected param from the frontend
    # for any shape that doesn't happen to declare that name itself (confirmed: circle_rays/
    # circle_sectors lost rotation/scale_x/scale_y/offset_x/y/skew_x/y/buffer/cuts/cut_angles
    # entirely -- ngon only kept cuts/scale_x because it declares those itself, not via the
    # decorator). get_type_hints(unwrapped) has the same problem one level deeper: functools.wraps
    # only copies __annotations__ by reference at decoration time, so a decorator's own
    # `wrapper.__annotations__.update(...)` for its injected params doesn't reliably propagate
    # through a second layer of wraps() on top. param.annotation from the resolved signature is
    # always the real, already-resolved Annotated[...] object for every one of these functions (no
    # string forward-refs are used anywhere in this codebase), so it's used directly instead of
    # cross-referencing get_type_hints by name.
    sig = inspect.signature(func)
    try:
        hints = get_type_hints(func, include_extras=True)
    except Exception:
        hints = {}
    result = {}

    for name, param in sig.parameters.items():
        annotation = param.annotation if param.annotation is not inspect.Parameter.empty else hints.get(name)
        metadata = getattr(annotation, "__metadata__", ())
        inner = annotation.__args__[0] if metadata and hasattr(annotation, "__args__") else annotation

        has_default = param.default is not inspect.Parameter.empty

        # Detect Union[X, list[Y]] → treat as list with element type Y
        union_elem_type = _union_list_element_type(inner)
        default_val = _json_safe(param.default)
        if union_elem_type is not None:
            effective_type = 'list'
            # Wrap scalar default as a single-element list so the frontend
            # initialises in list mode (backend accepts both float and list[float])
            if default_val is not None and not isinstance(default_val, list):
                default_val = [default_val]
        elif get_origin(inner) is Literal:
            # A bare Literal['a', 'b', ...] isn't a "list" param — element_options (below) is what
            # drives the frontend's dropdown, so effective_type just needs to be a real type name
            # (e.g. 'str') instead of the unrecognized 'typing.Literal' _type_name would otherwise
            # produce, which fell through to a plain text input with no dropdown.
            lit_args = get_args(inner)
            effective_type = _type_name(type(lit_args[0])) if lit_args else 'str'
        elif get_origin(inner) is Union:
            # "Union" alone tells the user nothing about what's actually accepted (e.g. a seed
            # field's int | None) — spell out the member types instead of collapsing to the
            # generic Union origin.
            effective_type = _type_name(inner)
        else:
            effective_type = _type_name(get_origin(inner) or inner)

        entry = {
            "default": default_val,
            "has_default": has_default,
            "type": effective_type,
            "description": "",
            "constraints": []
        }
        if union_elem_type is not None:
            entry["element_type"] = union_elem_type
        elif effective_type == 'list':
            plain_elem_type = _plain_list_element_type(inner)
            if plain_elem_type is not None:
                entry["element_type"] = plain_elem_type

        for meta in metadata:
            if isinstance(meta, str):
                entry["description"] = meta
            elif dataclasses.is_dataclass(meta):
                entry["constraints"].append({f.name: getattr(meta, f.name) for f in dataclasses.fields(meta)})
            elif hasattr(meta, "__dict__"):
                entry["constraints"].append(vars(meta))

        opts = _element_options(inner)
        if opts is not None:
            entry["element_options"] = opts

        result[name] = entry
    return result


def get_funcs_from_module(module, names_to_check=[], ignore_names=True, not_starts_with=['_']):
    if ignore_names:
        return [k for k in module.__dict__.keys() if not k in names_to_check and not any([k.startswith(s) for s in not_starts_with])]
    return [k for k in module.__dict__.keys() if k in names_to_check and not any([k.startswith(s) for s in not_starts_with])]


def get_default_params_for_funcs_from_module(module, names_to_check=[], ignore_names=True, not_starts_with=['_']):
    return {
        func_name: get_detailed_params(module.__dict__[func_name])
        for func_name in get_funcs_from_module(module, names_to_check, ignore_names, not_starts_with)
    }


def get_progress_easing_descriptions():
    """Docstring per easing function (trimmed/dedented), keyed by func_name -- lets the frontend
    show what a function actually does (e.g. 'bias_transformer') as a tooltip, since the function
    name alone isn't self-explanatory."""
    import inspect
    import py_patterns.progress_easing as progress_easing
    return {
        func_name: (inspect.getdoc(progress_easing.__dict__[func_name]) or '').strip()
        for func_name in get_funcs_from_module(progress_easing, [], True, ['_'])
        if inspect.isfunction(progress_easing.__dict__[func_name])
    }


def get_default_params_for_funcs_from_progress_easing(kwargs: dict = {}, n_steps: int = 100):
    import py_patterns.progress_easing as progress_easing
    return {
        func_name: param_info
        for func_name, param_info in
        get_default_params_for_funcs_from_module(progress_easing, names_to_check=[], ignore_names=True, not_starts_with=['_']).items()
    }


def get_vals_non_default_params(func_name, module, kwargs: dict = {}, n_steps: int = 100):
    return {
        'values': [module.__dict__[func_name](i, **kwargs) for i in _np_linspace(0, 10, n_steps)],
        'param_info': get_detailed_params(module.__dict__[func_name])
    }


def get_randomizers():
    import api.py_patterns.models.randomizer as randomizer
    RANDOMIZER_NAMES = {'RandomizerUniform', 'RandomizerIntStep', 'RandomizerNormal', 'RandomizerBool', 'RandomizerChoice'}
    return {
        name: [{'name': k, **v} for k, v in get_detailed_params(randomizer.__dict__[name]).items()]
        for name in randomizer.__dict__
        if name in RANDOMIZER_NAMES
    }


_SMART_SHAPE_DISPLAY_NAMES = {
    'create_circle_rays': 'Circle Rays',
    'create_circle_sectors': 'Circle Sectors',
    'create_circle_segments': 'Circle Segments',
    'create_ngon': 'N-Sided Polygon',
    'create_quad_lattice': 'Quadrilateral Lattice',
    'create_hex_lattice': 'Hexagon Lattice',
    'create_trgl_lattice': 'Triangle Lattice',
    'create_cairo_lattice': 'Cairo-Pentagon Lattice',
    'create_octa_sq_lattice': 'Octagon Square Lattice',
    'create_spiral_lattice': 'Spiral Lattice',
    'create_einstein_tile_lattice': 'Hat Tile Lattice (periodic approximation)',
}

_SMART_SHAPE_FUNCS = [
    create_circle_rays, create_circle_sectors, create_circle_segments, create_ngon,
    create_quad_lattice, create_hex_lattice, create_trgl_lattice,
    create_cairo_lattice, create_octa_sq_lattice,
]

_LATTICE_FUNCS = [
    create_quad_lattice, create_hex_lattice, create_cairo_lattice,
    create_octa_sq_lattice, create_trgl_lattice, create_spiral_lattice,
    create_einstein_tile_lattice,
]


def get_smart_shapes():
    return {
        _SMART_SHAPE_DISPLAY_NAMES.get(f.__name__, f.__name__): [{'name': k, **v} for k, v in get_detailed_params(f).items()]
        for f in _SMART_SHAPE_FUNCS
    }


def get_make_wiggly_interface():
    variants_params = get_detailed_params(make_artistic_curve_param_variants)
    element_params = get_detailed_params(make_artistic_curve)
    for name in variants_params:
        if name in element_params:
            variants_params[name]['element_type'] = element_params[name]['type']
    return variants_params


def get_lattice_interface():
    return {
        _SMART_SHAPE_DISPLAY_NAMES.get(f.__name__, f.__name__): [{'name': k, **v} for k, v in get_detailed_params(f).items()]
        for f in _LATTICE_FUNCS
    }


def get_smart_shapes_function_map():
    return {
        'Circle Rays': create_circle_rays,
        'Circle Sectors': create_circle_sectors,
        'Circle Segments': create_circle_segments,
        'N-Sided Polygon': create_ngon,
        'Quadrilateral Lattice': create_quad_lattice,
        'Hexagon Lattice': create_hex_lattice,
        'Triangle Lattice': create_trgl_lattice,
        'Cairo-Pentagon Lattice': create_cairo_lattice,
        'Octagon Square Lattice': create_octa_sq_lattice,
        'Spiral Lattice': create_spiral_lattice,
    }


def get_lattice_function_map():
    by_display = {_SMART_SHAPE_DISPLAY_NAMES[f.__name__]: f for f in _LATTICE_FUNCS}
    by_func_name = {f.__name__: f for f in _LATTICE_FUNCS}
    return {**by_display, **by_func_name}
