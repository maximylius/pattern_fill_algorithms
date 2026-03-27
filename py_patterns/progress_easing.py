from math import (
    pi as _math_pi, sin as _math_sin, cos as _math_cos,
    exp as _math_exp, floor as _math_floor
)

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