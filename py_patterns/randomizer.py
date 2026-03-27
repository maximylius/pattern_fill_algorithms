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
    def __init__(self, fct=lambda args: 1, args=[], seed=None, N=None):
        self.fct = fct
        self.args = args
        self.seed = seed
        self.N = N

    def set_seed(self):
        if self.seed is not None:
            np.random.seed(handle_seed(self.seed))

    def run(self, N:int=None):
        self.set_seed()
        N = N if N is not None else self.N
        if N is None:
            return self.fct(self.args)
        return np.array([self.fct(self.args) for _ in range(N)])
    
class RandomizerRandom(Randomizer):
    def __init__(self, seed:int=None, N:int=None):
        super().__init__(fct=lambda args: np.random.random(), seed=seed, N=N)

class RandomizerUniform(Randomizer):
    def __init__(self, low:float=0.0, high:float=1.0, seed:int=None, N:int=None):
        if N is None:
            super().__init__(fct=lambda args: (np.random.random())*(args[1]-args[0])+args[0], args=[low,high], seed=seed, N=N)
        else:
            super().__init__(fct=lambda args: (np.random.random(args[2]))*(args[1]-args[0])+args[0], args=[low,high,N], seed=seed, N=None)

class RandomizerRandint(Randomizer):
    def __init__(self, low:int=0, high:int=360, seed:int=None, N:int=None):
        if N is None:
            super().__init__(fct=lambda args: np.random.randint(low=low, high=high), args=[low, high], seed=seed, N=N)
        else:
            super().__init__(fct=lambda args: np.random.randint(low=low, high=high, size=N), args=[low, high, N], seed=seed, N=None)

class RandomizerNormal(Randomizer):
    def __init__(self, loc:float=0.0, scale:float=1.0, seed:int=None, N:int=None):
        if N is None:
            super().__init__(fct=lambda args: (np.random.normal(loc=loc,scale=scale)), args=[loc,scale], seed=seed, N=N)
        else:
            super().__init__(fct=lambda args: (np.random.normal(loc=loc,scale=scale, size=N)), args=[loc,scale,N], seed=seed, N=None)

class RandomizerBool(Randomizer):
    def __init__(self, odds:float=0.5, seed:int=None, N:int=None):
        if N is None:
            super().__init__(fct=lambda args: bool(np.random.random() < args[0]), args=[odds], seed=seed, N=N)
        else:
            super().__init__(fct=lambda args: (np.random.random(args[1]) < args[0]).tolist(), args=[odds, N], seed=seed, N=None)


def resolveRandomizer(val):
    """Unwrap a Randomizer or list/tuple whose elements may be Randomizers."""
    if isinstance(val, Randomizer):
        result = val.run()
        # Convert numpy scalars to Python-native types so callers can use
        # the result with standard Python operators (e.g. list multiplication).
        return result.item() if hasattr(result, 'item') else result
    if isinstance(val, (list, tuple)):
        resolved = [v.run() if isinstance(v, Randomizer) else v for v in val]
        return type(val)(resolved)
    return val