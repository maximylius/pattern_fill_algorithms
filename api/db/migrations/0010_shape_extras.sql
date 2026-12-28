-- 0010_shape_extras.sql
-- Everything a shape carries besides its recipe/geometry (style override, background flag, created/updated
-- timestamps, group-colour rule levels, skeleton, hidden / unlocked-group flags, ...) as one JSON bag per
-- shape row, same "one volatile JSON bag" convention as the other tables: the frontend decides its contents,
-- the database only keeps it, so reopening a project restores the shape exactly as it was left.
ALTER TABLE dumb_shapes   ADD COLUMN extras_json TEXT;
ALTER TABLE smart_shapes  ADD COLUMN extras_json TEXT;
ALTER TABLE lattices      ADD COLUMN extras_json TEXT;
ALTER TABLE shape_modules ADD COLUMN extras_json TEXT;
