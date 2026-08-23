-- 0007_channels.sql
-- ROADMAP.md item 41 (channels): a project-level, shareable value source (Random/Reactive/
-- Optimizing/Manual) that multiple shapes' params can bind to via a ChannelBinding, instead of
-- each shape carrying its own private copy. Project-scoped, NOT layer-scoped like dumb_shapes/
-- lattices (0005) -- channels are explicitly meant to be shareable ACROSS shapes and layers
-- within one project, a deliberate design decision (see ROADMAP.md item #41's entry / git history
-- for the full schema discussion: RandomChannel/ReactiveChannel/OptimizingChannel/ManualChannel).
--
-- One JSON bag (data_json) for the whole kind-specific payload (distribution for random, source
-- for reactive, bounds/objective for optimizing, value/min/max for manual) rather than a wide,
-- mostly-empty column set for 4 mutually-exclusive shapes -- same §0 convention as
-- layers.props_json / dumb_shapes.rings_json.
CREATE TABLE channels (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id),
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL,              -- 'random' | 'reactive' | 'optimizing' | 'manual'
    data_json   TEXT NOT NULL DEFAULT '{}', -- kind-specific payload, see types.ts's AnyChannel
    deleted_at  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_channels_project ON channels (project_id);
CREATE INDEX idx_channels_deleted ON channels (deleted_at);
