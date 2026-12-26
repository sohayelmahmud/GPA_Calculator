-- Saved materials (like saved papers, 0015) + optional details
-- text on a material. Runtime ensure in materials.ts creates the
-- table / adds the column too, so deploy order never breaks the
-- page; this migration is the durable record. Apply it before or
-- with the deploy that first runs the runtime ensure: SQLite has
-- no ADD COLUMN IF NOT EXISTS, so if the runtime ALTER lands
-- first this migration's ALTER would fail as a duplicate column.
ALTER TABLE course_materials ADD COLUMN details TEXT;

-- Personal rows, same shape as user_saved_papers: account
-- deletion removes them, deleting a material removes its rows,
-- and the material itself is never bound to an account.
CREATE TABLE IF NOT EXISTS user_saved_materials (
    user_id TEXT NOT NULL,
    material_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, material_id)
);
CREATE INDEX IF NOT EXISTS idx_user_saved_materials_material
    ON user_saved_materials (material_id);
