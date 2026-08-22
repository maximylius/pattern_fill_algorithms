from math import (
    pi as _math_pi, sin as _math_sin, cos as _math_cos,
    exp as _math_exp, floor as _math_floor
)
import numpy as np
from .param_preparation import cycle_list
from numpy import cumsum as _np_cumsum, sum as _np_sum, array as _np_array
from annotated_types import Gt, Ge, Interval, Len
from typing import Annotated, List, Tuple, Union, Literal


def normalize_progress(value: float, lowerbound: float = 0.0, upperbound: float = 1.0) -> float:
    """Linearly map a raw reactive value from its known [lowerbound, upperbound] range into
    [0, 1] so it's safe to feed into any of the PROGRESS_EASING_FUNCTIONS below as `progress`
    (every one of them assumes progress is already normalized -- `progress ** 2`,
    `math.floor(progress * steps)`, etc. all produce nonsensical output otherwise for a raw
    value like row_index=17 out of 20 rows).

    Clamped to [0, 1] -- raw values are expected to fall within [lowerbound, upperbound] by
    construction (e.g. row_index in [0, nrows-1]), but clamping guards against edge cases
    (anchor offsets pushing slightly outside, float rounding) feeding a negative or >1 progress
    into functions like step_transformer (math.floor on a negative progress*steps) or elastic/
    bell (well-defined but surprising outside [0,1]).

    lowerbound == upperbound (e.g. a single-row lattice, nrows=1) would otherwise divide by
    zero -- returns 0.0 in that degenerate case (there's no meaningful "position" to report).
    """
    if upperbound == lowerbound:
        return 0.0
    t = (value - lowerbound) / (upperbound - lowerbound)
    return max(0.0, min(1.0, t))

def linear_transformer(progress:float, lowerbound:float=0, upperbound:float=1):
    """Lineare Transformation (Lerp)"""
    return progress * (upperbound - lowerbound) + lowerbound

def ease_in_quad(progress:float, lowerbound:float=0, upperbound:float=1):
    """Startet langsam, beschleunigt (Parabel)"""
    factor = progress ** 2
    return factor * (upperbound - lowerbound) + lowerbound

def ease_out_quad(progress:float, lowerbound:float=0, upperbound:float=1):
    """Startet schnell, bremst am Ende ab"""
    factor = 1 - (1 - progress) * (1 - progress)
    return factor * (upperbound - lowerbound) + lowerbound

def ease_in_out_sine(progress:float, lowerbound:float=0, upperbound:float=1):
    """Sanfter Start und sanftes Ende (S-Kurve)"""
    factor = -(_math_cos(_math_pi * progress) - 1) / 2
    return factor * (upperbound - lowerbound) + lowerbound

def exponential_transformer(progress:float, lowerbound:float=0, upperbound:float=1):
    """Extremer Anstieg am Ende (gut für Zoom/Wachstum)"""
    if progress == 0:
        factor = 0
    else:
        factor = 2 ** (10 * progress - 10)
    return factor * (upperbound - lowerbound) + lowerbound

def step_transformer(progress:float, lowerbound:float=0, upperbound:float=1, steps:int=5):
    """Verwandelt den flüssigen Input in feste Stufen (Treppe)"""
    factor = _math_floor(progress * steps) / (steps - 1) if steps > 1 else 0
    # Begrenzung auf max 1.0, falls progress genau 1.0 ist
    factor = min(factor, 1.0)
    return factor * (upperbound - lowerbound) + lowerbound

def power_transformer(progress:float, lowerbound:float=0, upperbound:float=1, exponent:float=2.0):
    """
    Einstellbare Krümmung: 
    exponent < 1: Schnellstart (Ease-Out)
    exponent > 1: Spätstart (Ease-In)
    exponent = 1: Linear
    """
    factor = progress ** exponent
    return factor * (upperbound - lowerbound) + lowerbound

def bias_transformer(progress:float, lowerbound:float=0, upperbound:float=1, bias:float=0.5):
    """
    Verschiebt den 'Schwerpunkt' (Skewness) der Kurve.
    bias 0.1: Sehr früher Anstieg
    bias 0.9: Sehr später Anstieg
    """
    # Formel nach Schlick's Bias-Funktion
    factor = progress / ((1 / bias - 2) * (1 - progress) + 1)
    return factor * (upperbound - lowerbound) + lowerbound

def elastic_transformer(progress:float, lowerbound:float=0, upperbound:float=1, intensity:float=0.3):
    """
    Erzeugt einen 'Gummiband'-Effekt (überschwingen am Ende).
    intensity: Wie stark das Nachfedern ist.
    """
    if progress == 0 or progress == 1:
        factor = progress
    else:
        p = intensity
        factor = (2**(-10 * progress) * _math_sin((progress - p/4) * (2 * _math_pi) / p) + 1)
    return factor * (upperbound - lowerbound) + lowerbound

def bell_transformer(progress:float, lowerbound:float=0, upperbound:float=1, spread:float=0.2):
    """
    Glockenkurve (Gauß): Wert ist bei 50% am höchsten, bei 0% und 100% am niedrigsten.
    spread: Breite der Glocke.
    """
    center = 0.5
    factor = _math_exp(-((progress - center)**2) / (2 * spread**2))
    return factor * (upperbound - lowerbound) + lowerbound

def relative_cumsum(
    vals: List[Annotated[float, Gt(0), "Values that are cumulative added >0"]] = [1., 1.],
    weights: List[Annotated[float, Gt(0), "Weights that shall be applied rolling >0"]] = [1., 1.],
) -> np.ndarray:
    """Calculates relative cumulative sum and applies cycled weights."""
    v = np.asarray(vals)
    w = np.asarray(weights)
    
    # Erzeugt den gewichteten Cycle effizient mit NumPy
    cycled_weights = np.resize(w, v.shape)
    
    return (np.cumsum(v) / np.sum(v)) * cycled_weights

def apply_rolling_weights(
    vals: List[Annotated[float, "Values to weighted"]] = [1., 1.],
    weights: List[Annotated[float, Gt(0), "Weights that shall be applied rolling >0"]] = [1., 1.],
) -> np.ndarray:
    """Applies a rolling weight cycle to the input values."""
    v = np.asarray(vals)
    w = np.asarray(weights)
    
    # np.resize wiederholt das Array automatisch bis zur Zielgröße
    cycled_weights = np.resize(w, v.shape)
    
    return v * cycled_weights

PROGRESS_EASING_FUNCTIONS = {
    'linear': linear_transformer,  
    'ease_in_quad': ease_in_quad,
    'ease_out_quad': ease_out_quad,
    'ease_in_out_sine': ease_in_out_sine,
    'exponential': exponential_transformer,
    'step': step_transformer,
    'power': power_transformer,
    'bias': bias_transformer,
    'elastic': elastic_transformer,
    'bell': bell_transformer,
}