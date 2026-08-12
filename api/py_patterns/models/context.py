import copy


class Context:
    def __init__(
        self,
        input_lookup=None,
        prebuild=None,
        inputs=None,  # Umbenannt von input (vermeidet Schatten von built-in input)
        input_groups=None,
        # input_group_prep=None,
        randomizer_id_to_seed=None,
    ):
        self.input_lookup = input_lookup if input_lookup is not None else {}
        self.prebuild = prebuild if prebuild is not None else {}
        self.inputs = inputs if inputs is not None else {}
        self.input_groups = input_groups if input_groups is not None else {}
        # self.input_group_prep = input_group_prep if input_group_prep is not None else {}
        
        self.randomizer_id_to_seed = randomizer_id_to_seed or {}


    # ── Abwärtskompatibilität (Dict-like) ────────────────────────────────────
    def __getitem__(self, key):
        # Erlaubt weiterhin ctx['prebuild']
        return getattr(self, key)

    def __setitem__(self, key, value):
        # Erlaubt weiterhin ctx['prebuild'] = ...
        setattr(self, key, value)

    def get(self, key, default=None):
        return getattr(self, key, default)

    def keys(self):
        # Nur die "Daten"-Attribute zurückgeben
        return ["input_lookup", "prebuild", "inputs", "input_groups"]

    def copy(self) -> 'Context':
        # Nutzt __dict__ für eine flache Kopie der Daten
        new_ctx = Context()
        # Tiefe Kopie der Dicts, falls nötig
        new_ctx.input_lookup = self.input_lookup.copy()
        new_ctx.prebuild = self.prebuild.copy()
        new_ctx.inputs = self.inputs.copy()
        new_ctx.input_groups = self.input_groups.copy()
        new_ctx.randomizer_id_to_seed = self.randomizer_id_to_seed.copy()
        return new_ctx