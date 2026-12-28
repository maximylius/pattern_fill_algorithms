from numpy import ndarray as _np_ndarray
from functools import wraps
import inspect
from typing import Iterable, get_origin
from typing import Annotated, List, Tuple, Union, Literal, Optional

def cycle_list(l:Union[int,float,list,_np_ndarray], n:int, t:Union[list,_np_ndarray]=list) -> Union[list,_np_ndarray]:
    """
    Extends list l in a cycle pattern until reaching total length n
    """
    if n==0: return t([])
    l = list(l) if isinstance(l, (list, _np_ndarray)) else [l]
    if len(l) == 0: return t([])
    return t((l * (n // len(l) + 1))[:n])

def stretch_list(l, n:int) -> list:
    """
    Extends list l in a cycle pattern until reaching total length n 
    """
    l = (list(l) if isinstance(l, (list, _np_ndarray)) else [l])
    return [
        item for i, item in enumerate(l) for _ in range(n // len(l) + (i < n % len(l)))
    ]

def validate_input(func):
    # 1. CACHING: Get signature and type hints ONCE during decoration
    sig = inspect.signature(func)
    # Filter out parameters that don't have a type hint to save loop cycles later
    typed_params = {
        name: param.annotation 
        for name, param in sig.parameters.items() 
        if param.annotation is not inspect.Parameter.empty
    }

    @wraps(func)
    def wrapper(*args, **kwargs):
        # 2. Map arguments to names
        bound_args = sig.bind(*args, **kwargs)
        bound_args.apply_defaults()
        arguments = bound_args.arguments

        # 3. Fast Validation Loop (only for parameters with hints)
        for name, expected_type in typed_params.items():
            expected_type = get_origin(expected_type) or expected_type  # Handle generics like List[int]
            value = arguments[name]
            
            # Specific Coercion: float(1.0) -> int(1)
            if expected_type is int and isinstance(value, float):
                if value.is_integer():
                    arguments[name] = int(value)
                else:
                    raise ValueError(f"Param '{name}' must be int. Got non-integer float: {value}")
            elif expected_type is float and isinstance(value, int):
                arguments[name] = float(value)
            elif expected_type is tuple and isinstance(value, list):
                arguments[name] = tuple(value)
            # Standard Type Check
            elif not isinstance(value, expected_type):
                raise TypeError(f"Param '{name}' must be {expected_type.__name__}. Got: {type(value).__name__}")

        return func(**arguments)
    return wrapper


def apply_on_params(func_to_apply):
    """
    Decorator that applies 'func_to_apply' to every single 
    input argument of the decorated function.

    A plain numeric `seed` keyword seeds numpy's global stream first, so randomizers that carry no seed of their own
    (resolved by `func_to_apply` before the function body runs) draw from a stream derived from the shape's seed
    instead of whatever state the previous call left behind: same seed, same shape.
    """
    def decorator(func):
        @wraps(func)
        def wrapper(*args, **kwargs):
            shape_seed = kwargs.get('seed')
            if isinstance(shape_seed, (int, float)) and not isinstance(shape_seed, bool):
                import numpy as _np
                _np.random.seed(int(shape_seed) % (2 ** 32))
            elif shape_seed is None and 'seed' in kwargs:
                # No seed set: a truly random one (fresh OS entropy), not a continuation of whatever the previous call left in numpy's global stream
                # (which cycled through just a few outcomes).
                import numpy as _np
                _np.random.seed(None)
            # Apply logic to positional arguments
            new_args = [func_to_apply(arg) for arg in args]
            
            # Apply logic to keyword arguments
            new_kwargs = {k: func_to_apply(v) for k, v in kwargs.items()}
            
            return func(*new_args, **new_kwargs)
        return wrapper
    return decorator


def flatten_input(items, is_leaf=lambda x: not isinstance(x, Iterable) or isinstance(x, (str, bytes))):
    """
    is_leaf: returns True if element shall not be flattened further
    """

    for item in items:
        if is_leaf(item):
            yield item
        else:
            yield from flatten_input(item, is_leaf)

