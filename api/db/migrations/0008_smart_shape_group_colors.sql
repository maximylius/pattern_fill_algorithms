-- 0008_smart_shape_group_colors.sql
-- Phase 5 (per-polygon color/optimization architecture): a smart_shapes row built with
-- meld=false (grouping-capable) can carry a GroupColorRule (types.ts) plus its last-resolved
-- per-group-key color snapshot. Both ride as their own JSON bags -- same §0 convention as
-- args_json/data_json elsewhere -- rather than a wide column set, since neither has a fixed
-- shape (perKeyBindings is keyed by whatever distinct group keys this particular shape has).
-- NULL (the default) means "no color rule set" -- the common case, and every pre-existing
-- smart_shapes row.
ALTER TABLE smart_shapes ADD COLUMN group_color_rule_json TEXT;
ALTER TABLE smart_shapes ADD COLUMN resolved_colors_json TEXT;
