-- 0005_layers.sql
-- Answers ROADMAP_DATABASE.md's "File menu" follow-up questions (0, 1, 2, 3, 4):
-- dumb shapes, layers, lattices, and image layers all need to be saved, and
-- shapes should belong to a layer which belongs to a project (not shapes ->
-- project directly, per the user's explicit preference over the 0002 design).
--
-- layers (new root-under-project): one row per shapes-layer or image-layer,
-- kind-specific volatile fields (color/opacity for a shapes layer; svgX/Y/W/H/
-- rotation/image data for an image layer) live in props_json per §0's
-- structural-columns/one-JSON-bag split -- two kinds today, more plausible
-- later (a "3D projection" layer kind was floated elsewhere in this
-- codebase), not worth a wide sparse column set for two kinds' worth of
-- mutually-exclusive fields.
CREATE TABLE layers (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id),
    kind        TEXT NOT NULL,              -- 'shapes' | 'image'
    name        TEXT NOT NULL,
    position    INTEGER NOT NULL DEFAULT 0, -- z-order index within the project
    visible     INTEGER NOT NULL DEFAULT 1, -- boolean (0/1)
    opacity     REAL NOT NULL DEFAULT 1.0,
    props_json  TEXT NOT NULL DEFAULT '{}', -- kind-specific: shapes -> {color}; image ->
                                             -- {svgX,svgY,svgW,svgH,rotation,dataUrl} (dataUrl is
                                             -- inline base64 for now -- ROADMAP_DATABASE.md's
                                             -- "copy into a resource folder" asset-storage decision
                                             -- is a follow-up column swap to a path string, not a
                                             -- schema shape change)
    deleted_at  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_layers_project ON layers (project_id);
CREATE INDEX idx_layers_deleted ON layers (deleted_at);

-- dumb_shapes: freehand/simple shapes have no generation recipe (§1.1) -- geometry (rings) IS
-- the only source of truth, stored as JSON per the same "one volatile JSON bag" convention
-- smart_shapes/shape_modules already use for their own param bags. Answers the still-open
-- "which format to store dumb-shape coordinates in" question from the "new ideas" section:
-- JSON array (ShapeRings' own shape, [{exterior: [[x,y],...], holes: [[[x,y],...],...]}, ...]),
-- same convention as everything else in this schema, not a separate WKT/binary format.
CREATE TABLE dumb_shapes (
    id                  TEXT PRIMARY KEY,
    layer_id            TEXT NOT NULL REFERENCES layers(id),
    label               TEXT,
    rings_json          TEXT NOT NULL,       -- ShapeRings: [{exterior:[[x,y],...], holes:[...]}]
    style_override_json TEXT,                -- ShapeStyleOverride, nullable (see ShapePropsPanel's
                                               -- Style section / the Color Fill tool)
    deleted_at          TEXT,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_dumb_shapes_layer ON dumb_shapes (layer_id);
CREATE INDEX idx_dumb_shapes_deleted ON dumb_shapes (deleted_at);

-- lattices: a Lattice-tab insertion (LatticeElementForm.tsx / useLatticeInsertion.ts) --
-- structurally identical to smart_shapes (generator key + params) but kept as its OWN table
-- rather than folded into smart_shapes, because that's exactly what makes "which insertion
-- source produced this" recoverable without an extra flag column: the SAME underlying lattice
-- generator function is *also* directly selectable as a smart-shape (e.g. "Cairo-Pentagon
-- Lattice" appears in the Smart Shape panel too) -- that path already lands in smart_shapes via
-- the ordinary origin.type==='smart' recipe, producing a single shape instance. A Lattice-tab
-- insertion instead produces the tiled background-reference grid the Lattice tab is for, a
-- different display mode entirely -- which table a row lives in IS the "inserted via Lattice vs
-- Smart Shape" distinction the user asked for, no separate column needed.
--
-- Frontend counterpart (types.ts ShapeOriginData) doesn't have a 'lattice' variant yet --
-- useLatticeInsertion.ts currently inserts with shapeClass:'dumb-shape' and no origin/recipe at
-- all (pure baked geometry, same gap as any other dumb shape). Adding that origin type is
-- separate frontend follow-up work, tracked alongside this migration, not part of it.
CREATE TABLE lattices (
    id          TEXT PRIMARY KEY,
    layer_id    TEXT NOT NULL REFERENCES layers(id),
    label       TEXT,
    func        TEXT NOT NULL,              -- registered lattice generator key (func_interface.py's
                                             -- get_lattice_function_map(), e.g. 'create_hex_lattice')
    args_json   TEXT NOT NULL DEFAULT '{}', -- ncols/nrows/shear/jitter/etc -- same volatile-bag
                                             -- convention as smart_shapes.args_json
    center_only INTEGER NOT NULL DEFAULT 0, -- boolean -- "Insert Center Only" vs the full lattice
    deleted_at  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_lattices_layer ON lattices (layer_id);
CREATE INDEX idx_lattices_deleted ON lattices (deleted_at);

-- smart_shapes/shape_modules move from project-scoped (0002/0004) to layer-scoped, matching the
-- user's explicit preference: "it might be better to save them to the layer and the layer to the
-- project instead." project_id (0002) and project_resources (0004) are left as-is for backward
-- compat and for resources not yet attached to any layer (e.g. saved standalone before a layer
-- concept existed) -- layer_id is simply the more specific home when present. NOT added to
-- pattern_modules: a pattern's build fans out across potentially several OUTPUT layers
-- (output_layer_assignment), so it has no single owning layer the way a leaf shape does.
ALTER TABLE smart_shapes ADD COLUMN layer_id TEXT REFERENCES layers(id);
ALTER TABLE shape_modules ADD COLUMN layer_id TEXT REFERENCES layers(id);

CREATE INDEX idx_smart_shapes_layer ON smart_shapes (layer_id);
CREATE INDEX idx_shape_modules_layer ON shape_modules (layer_id);

-- New Project modal fields (workspace dimensions, base material/thickness) -- laser-cutting-
-- specific metadata that has nowhere to live on the bare id/name projects row from 0002. Same
-- one-JSON-bag-for-volatile-fields convention as everything else (§0) rather than dedicated
-- columns, since these are reference-only fields nothing else joins/queries on.
ALTER TABLE projects ADD COLUMN props_json TEXT NOT NULL DEFAULT '{}';
