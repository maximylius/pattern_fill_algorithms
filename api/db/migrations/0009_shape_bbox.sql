-- 0009_shape_bbox.sql
-- ROADMAP (direct ask: "store for each shape what its bounds are s.t. it does not have to be
-- recomputed everytime" + explicit follow-up: "store it to the database aswell"). The frontend
-- already caches a shape's bbox in-memory per session (`shapeGeometry.ts`'s `bboxCache`,
-- `WeakMap<SvgShape, {rings, bbox}>`) -- this migration adds the same value as a real, persisted
-- column so it survives a reload too, on every table that stores an actual placed shape
-- (dumb_shapes/smart_shapes/shape_modules -- mirrors the layer_id migration's own scoping in
-- 0005_layers.sql). NOT added to `lattices`: a lattice-tab row is a tiled background-reference
-- grid, not a single placed shape with one bbox (see 0005_layers.sql's own note on why lattices
-- stay a separate concept from smart_shapes).
--
-- Stored as a plain JSON object ({"minX":.., "maxX":.., "minY":.., "maxY":..}), same "one JSON bag
-- per volatile value" convention as rings_json/args_json elsewhere in this schema -- nullable since
-- older rows (saved before this migration) won't have one; `get_dumb_shape`/`get_smart_shape`/
-- `get_shape_module` return None for it rather than recomputing anything server-side (the frontend
-- always recomputes locally on load when a row has no stored bbox, same one-shot O(n) fallback the
-- in-memory cache already relied on before this migration existed).
ALTER TABLE dumb_shapes ADD COLUMN bbox_json TEXT;
ALTER TABLE smart_shapes ADD COLUMN bbox_json TEXT;
ALTER TABLE shape_modules ADD COLUMN bbox_json TEXT;
