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
from py_patterns.smart_shapes.smart_shape_helpers import apply_geom_transforms
from py_patterns.models.randomizer import resolveRandomizer
from py_patterns.param_preparation import apply_on_params
from py_patterns.smart_shapes.ngon import create_ngon
from py_patterns.smart_shapes.arrow import create_arrow
from py_patterns.smart_shapes.chevron import create_chevron
from py_patterns.smart_shapes.circle_cluster import create_circle_cluster
from py_patterns.smart_shapes.vein_network import create_vein_network
from py_patterns.smart_shapes.voronoi_pattern import create_voronoi_pattern
from py_patterns.smart_shapes import vein_network as _vein_module
from py_patterns.smart_shapes.curves import (
    create_heart, create_teardrop, create_egg, create_superellipse, create_lemniscate, create_limacon,
    create_hypocycloid, create_epicycloid, create_rose, create_superformula, create_spiral,
)
from py_patterns.smart_shapes.star import create_star
from py_patterns.smart_shapes.gear import create_gear
from py_patterns.smart_shapes.tunnel import create_tunnel
from py_patterns.smart_shapes.striped import create_striped_ngon
from py_patterns.lattices.quad_lattice import create_quad_lattice
from py_patterns.lattices.hex_lattice import create_hex_lattice
from py_patterns.lattices.trgl_lattice import create_trgl_lattice
from py_patterns.lattices.cairo_lattice import create_cairo_lattice
from py_patterns.lattices.octa_sq_lattice import create_octa_sq_lattice
from py_patterns.lattices.spiral_quad_lattice import create_spiral_lattice
from py_patterns.lattices.voronoi_lattice import create_voronoi_lattice
from py_patterns.lattices import voronoi_lattice as _voronoi_module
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


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def _create_circle_segments_compat(
    radius: Annotated[float, "Absolute external radius"] = 650.0,
    rings: Annotated[Any, "Radial steps (0.0 to 1.0)"] = [],
    cuts: Annotated[Any, "Linear cut positions (0.0 to 1.0)"] = [],
    cut_angles: Annotated[Any, "Rotation angle for each linear cut"] = [0.0],
    cut_axis: Annotated[float, "Global rotation around the calculated center"] = 0.0,
    n_segments: Annotated[int, "Resolution of arcs/circles"] = 360,
    concentric_offset_x: Annotated[float, "Funnel offset x (factor of radius)"] = 0.5,
    concentric_offset_y: Annotated[float, "Funnel offset y (factor of radius)"] = 0.5,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    clip: Annotated[bool, "Clip the result to the true circle of radius"] = True,
    ring_wiggle: Annotated[dict, "Parameters for wiggly concentric rings"] = {},
    cut_wiggle: Annotated[dict, "Parameters for wiggly linear cuts"] = {},
    avoid_touch: Annotated[bool, "Prevents overlapping during wiggle/taming"] = True,
    meld: Annotated[bool, "Whether to merge overlapping geometries into one"] = True,
    seed: Annotated[Any, "Random seed for reproducibility"] = None,
    plot: Annotated[bool, "If True, renders a preview plot immediately"] = False,
    return_groups: Annotated[bool, "Deprecated / no-op"] = False,
):
    """Backward-compat shim for old persisted shapes saved with shape_name='Circle Segments'
    (real rows confirmed in api/db/app.sqlite's smart_shapes table -- 3 at the time
    circle_segments.py was deleted, all carrying `rotation`/`scale_x`/`scale_y`/`skew_x`/`skew_y`/
    `buffer`/`*_origin` args from the OLD create_circle_segments' own `@apply_geom_transforms`
    decorator, which is why this function is decorated with the SAME two decorators
    (`@apply_on_params(resolveRandomizer)`, `@apply_geom_transforms`) the old create_circle_segments
    used -- without them, those persisted args would hit this shim as unexpected kwargs and
    crash instead of transforming the geometry as they always did). create_circle_sectors(n=1,
    ...) is a strict superset of the deleted create_circle_segments (its own rings plus the shared
    apply_linear_cuts decorator's cuts/cut_angles/cut_axis/cut_wiggle -- the same logic
    circle_segments used to hand-roll itself -- plus edge_wiggle circle_segments never had), so
    this rewrites an old-format call into that instead of 404ing.

    Deliberately declares circle_segments' OWN original parameter names/order/defaults (rather
    than `**kwargs` or `functools.wraps(create_circle_sectors)`) so this stays a drop-in
    replacement for exactly the old signature: `smart_shape.py`'s `build()` resolves each old
    persisted arg by name via `self.args.items()`, but also calls `get_nth_arg_key(func, i)` to
    label any positional Randomizer/Reactive input by the i-th PARAMETER NAME of `func`'s own
    signature -- if this shim's signature were circle_sectors' (which starts with `n`, `radius`,
    ...) instead of circle_segments' (`radius`, `rings`, ...), any old shape with a
    positionally-indexed reactive/randomizer input would silently get mislabeled/misrouted.
    Both circle_segments' own `n_segments` param and circle_sectors' now-renamed `n_segments`
    param share the same name, so this is now a plain passthrough. Sector-only params circle_segments never had
    (n, every_nth/keep_nth/regularity/vanishing_point_x/y/center_sector/edge_wiggle) are left at
    circle_sectors' own defaults -- moot anyway once n is forced to 1.
    """
    return create_circle_sectors(
        n=1,
        radius=radius,
        rings=rings,
        cuts=cuts,
        cut_angles=cut_angles,
        cut_axis=cut_axis,
        n_segments=n_segments,
        concentric_offset_x=concentric_offset_x,
        concentric_offset_y=concentric_offset_y,
        anchor_x=anchor_x,
        anchor_y=anchor_y,
        clip=clip,
        ring_wiggle=ring_wiggle,
        cut_wiggle=cut_wiggle,
        avoid_touch=avoid_touch,
        meld=meld,
        seed=seed,
        plot=plot,
        return_groups=return_groups,
    )


_SMART_SHAPE_DISPLAY_NAMES = {
    'create_circle_rays': 'Circle Rays',
    'create_circle_sectors': 'Circle Sectors',
    'create_ngon': 'N-Sided Polygon',
    'create_quad_lattice': 'Quadrilateral Lattice',
    'create_hex_lattice': 'Hexagon Lattice',
    'create_trgl_lattice': 'Triangle Lattice',
    'create_cairo_lattice': 'Cairo-Pentagon Lattice',
    'create_octa_sq_lattice': 'Octagon Square Lattice',
    'create_spiral_lattice': 'Spiral Lattice',
    'create_voronoi_lattice': 'Voronoi Lattice',
    'create_einstein_tile_lattice': 'Hat Tile Lattice (periodic approximation)',
    'create_arrow': 'Arrow',
    'create_chevron': 'Chevron',
    'create_circle_cluster': 'Circle Cluster',
    'create_heart': 'Heart',
    'create_teardrop': 'Teardrop',
    'create_egg': 'Egg',
    'create_superellipse': 'Superellipse',
    'create_lemniscate': 'Lemniscate',
    'create_limacon': 'Limacon',
    'create_hypocycloid': 'Hypocycloid',
    'create_epicycloid': 'Epicycloid',
    'create_rose': 'Rose',
    'create_superformula': 'Superformula',
    'create_spiral': 'Spiral',
    'create_star': 'Star',
    'create_gear': 'Gear',
    'create_tunnel': 'Tunnel',
    'create_striped_ngon': 'Striped Polygon',
    'create_vein_network': 'Vein Network',
    'create_voronoi_pattern': 'Voronoi Pattern',
}

_SMART_SHAPE_FUNCS = [
    create_circle_rays, create_circle_sectors, create_ngon,
    create_arrow, create_chevron, create_circle_cluster, create_heart, create_teardrop, create_egg, create_superellipse, create_lemniscate,
    create_limacon, create_hypocycloid, create_epicycloid, create_rose, create_superformula, create_spiral, create_star, create_gear, create_tunnel,
    create_striped_ngon, create_vein_network,
    create_quad_lattice, create_hex_lattice, create_trgl_lattice,
    create_cairo_lattice, create_octa_sq_lattice, create_voronoi_pattern,
]

_LATTICE_FUNCS = [
    create_quad_lattice, create_hex_lattice, create_cairo_lattice,
    create_octa_sq_lattice, create_trgl_lattice, create_spiral_lattice, create_voronoi_lattice,
    # ROADMAP ("remove the Hat Tile Lattice from the dropdown for now as its still under
    # development"): removed from this list (which drives `get_lattice_interface()`, the
    # frontend's lattice dropdown) rather than deleting the generator/import/display-name entry
    # above -- re-adding it later is a one-line change once it's ready.
    # create_einstein_tile_lattice,
]


def _resolve_image_layer(layer_id):
    """The Voronoi lattice reads the image layer it is told to follow from the current request (see routes/_shared.py's input layer registry)."""
    from api.routes._shared import get_input_layer
    return get_input_layer(layer_id)


_voronoi_module.IMAGE_RESOLVER = _resolve_image_layer


def _warn_request(code, message, **extra):
    from api.routes._shared import add_request_warning
    add_request_warning(code, message, **extra)


_voronoi_module.WARN = _warn_request
_vein_module.IMAGE_RESOLVER = _resolve_image_layer
_vein_module.WARN = _warn_request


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
    # A saved pattern from the library, as a shape (not listed by get_smart_shapes: the Insert Shape panel offers it under Browse > Patterns).
    from api.routes.saved_pattern_shape import create_saved_pattern
    return {
        'Saved Pattern': create_saved_pattern,
        'Circle Rays': create_circle_rays,
        'Circle Sectors': create_circle_sectors,
        # Compat shim: old persisted shapes named 'Circle Segments' still resolve (see
        # _create_circle_segments_compat above) instead of 404ing -- real rows exist in
        # api/db/app.sqlite. Not listed in _SMART_SHAPE_FUNCS/_SMART_SHAPE_DISPLAY_NAMES, so it
        # no longer appears as a choosable shape in get_smart_shapes()'s picker listing.
        'Circle Segments': _create_circle_segments_compat,
        'N-Sided Polygon': create_ngon,
        'Arrow': create_arrow,
        'Chevron': create_chevron,
        'Circle Cluster': create_circle_cluster,
        'Heart': create_heart,
        'Teardrop': create_teardrop,
        'Egg': create_egg,
        'Superellipse': create_superellipse,
        'Lemniscate': create_lemniscate,
        'Limacon': create_limacon,
        'Hypocycloid': create_hypocycloid,
        'Epicycloid': create_epicycloid,
        'Rose': create_rose,
        'Superformula': create_superformula,
        'Spiral': create_spiral,
        'Star': create_star,
        'Gear': create_gear,
        'Tunnel': create_tunnel,
        'Striped Polygon': create_striped_ngon,
        'Vein Network': create_vein_network,
        'Voronoi Pattern': create_voronoi_pattern,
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
