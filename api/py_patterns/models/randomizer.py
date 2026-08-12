import numpy as np



def handle_seed(seed):
    if type(seed)==set and len(seed)==1:
        seed = {'val':list(seed)[0]}
    if type(seed)==dict:
        val = seed['val']
        if 'bump' not in seed:
            rng = np.random.default_rng(val)
            seed['bump'] = lambda val: rng.integers(low=0,high=2**30)-val
        seed['val'] += 1 if not 'bump' in seed else seed['bump'] if isinstance(seed['bump'],(int,float,np.number)) else seed['bump'](val)
        return val
    elif type(seed)==list:
        seed.append(seed.pop(0))
        return seed[-1]
    return seed

def controlled_random_seed(seed:int):
    np.random.seed(seed)


class Randomizer:
    def __init__(self, fct=lambda args: 1, args:list=[], seed:int=None, size:int=None):
        self.fct = fct
        self.args = args
        self.seed = seed
        self.size = size

    def set_seed(self):
        if self.seed is not None:
            np.random.seed(handle_seed(self.seed))

    def run(self, size: int = None, context=None):
        if self.seed is None and context is not None and hasattr(context, 'get_or_create_seed'):
            effective_seed = context.get_or_create_seed(id(self))
            np.random.seed(effective_seed)
        else:
            self.set_seed()
        size = size if size is not None else self.size
        return self.fct(*self.args)
    
    def subclass_creator(
            self
    ):
        
        pass

    
class RandomizerRandom(Randomizer):
    def __init__(self, seed:int=None, size:int=None):
        super().__init__(fct=lambda: np.random.random(size=size), seed=seed, size=size)

class RandomizerUniform(Randomizer):
    def __init__(self, low:float=0.0, high:float=1.0, seed:int=None, size:int=None):
        super().__init__(fct=lambda: (np.random.random(size=size))*(high-low)+low, seed=seed)

class RandomizerRandint(Randomizer):
    def __init__(self, low:int=10, high:int=36, seed:int=None, size:int=None):
        super().__init__(fct=lambda: np.random.randint(low=low, high=high, size=size), seed=seed, size=size)

class RandomizerIntStep(Randomizer):
    def __init__(self, low:int=10, high:int=36, step:int=2, seed:int=None, size:int=None):
        super().__init__(fct=lambda: low + np.random.randint(0, (high - low) // step + 1, size=size) * step, seed=seed, size=size)

class RandomizerNormal(Randomizer):
    def __init__(self, loc:float=0.0, scale:float=1.0, seed:int=None, size:int=None):
        super().__init__(fct=lambda: (np.random.normal(loc=loc,scale=scale, size=size)), seed=seed, size=size)

class RandomizerBool(Randomizer):
    def __init__(self, odds:float=0.5, seed:int=None, size:int=None):
        super().__init__(fct=lambda: (np.random.random(size=size) < odds).tolist(), seed=seed)

class RandomizerChoice(Randomizer):
    def __init__(self, choices:list[any]=[], seed:int=None, size:int=None):
        super().__init__(fct=lambda: np.random.choice(a=choices, size=size), seed=seed)


def resolveRandomizer(val, context=None):
    """Unwrap a Randomizer or list/tuple whose elements may be Randomizers (recursive)."""
    import numpy as _np
    if isinstance(val, Randomizer):
        result = val.run(context=context)
        if isinstance(result, _np.ndarray):
            return result.item() if result.size == 1 else result.tolist()
        return result.item() if hasattr(result, 'item') else result
    if isinstance(val, (list, tuple)):
        resolved = [resolveRandomizer(v, context=context) for v in val]
        return type(val)(resolved)
    if isinstance(val, dict):
        return {k: resolveRandomizer(v, context=context) for k, v in val.items()}
    return val