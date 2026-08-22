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
        # Parallel to input_lookup, keyed the same way ((cell_index, path, input_index)):
        # (lowerbound, upperbound) for the RAW value stored at that key, e.g. (0, nrows-1) for
        # a row_index. Populated by PatternModule._resolve_input_group() alongside input_lookup
        # (the same place that already has the lattice/coords context needed to know the real
        # range). ReactiveInput.realize() reads this to normalize the raw value into [0,1]
        # before handing it to an easing function -- see progress_easing.normalize_progress().
        # A missing entry means "no known range, assume already [0,1]" (identity normalization),
        # which is also the correct behavior for subtypes that already report a [0,1] value
        # (pixel/unit, pixel/rgb-via-layer, shape/self area-fraction subtypes).
        self.input_ranges = {}
        self.prebuild = prebuild if prebuild is not None else {}
        self.inputs = inputs if inputs is not None else {}
        self.input_groups = input_groups if input_groups is not None else {}
        # self.input_group_prep = input_group_prep if input_group_prep is not None else {}
        
        self.randomizer_id_to_seed = randomizer_id_to_seed or {}
        # Which lattice cell (flat index n) is currently being built, when a shared face-element
        # instance/context is being reused across many cells (PatternModule.build()). None outside
        # a per-cell pattern build. resolve_all_inputs()/ShapeModule.build() key input_lookup by
        # (current_cell_index, path, input_index) instead of just (path, input_index) so cells
        # sharing a template don't collide on the same key and read back whichever cell's reactive
        # value was computed/written last -- the root cause of "reactive values always resolve to
        # default" across a pattern (roadmap 0.8).
        self.current_cell_index = None

        # The `.seed` of whichever SmartShape/SelectShape is currently resolving its OWN
        # `args`/`selector` in .build() — set immediately before that shape calls
        # _resolve_value()/Calculation.evaluate() on its own args (SmartShape.build(),
        # SelectShape.build()) and restored to the previous value right after, so a Calc
        # token of type 'variable'/value 'seed' nested inside that shape's own params can
        # read "this shape's own random seed" back out via Calculation.resolve_variable().
        # None outside of resolving a shape's own args (e.g. before any shape build starts).
        self.current_shape_seed = None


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
        new_ctx.input_ranges = self.input_ranges.copy()
        new_ctx.prebuild = self.prebuild.copy()
        new_ctx.inputs = self.inputs.copy()
        new_ctx.input_groups = self.input_groups.copy()
        new_ctx.randomizer_id_to_seed = self.randomizer_id_to_seed.copy()
        new_ctx.current_cell_index = self.current_cell_index
        new_ctx.current_shape_seed = self.current_shape_seed
        return new_ctx