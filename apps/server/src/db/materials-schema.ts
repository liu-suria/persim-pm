import type { DatabaseSync } from 'node:sqlite';

export function ensureMaterialsTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS material_sources (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      owner TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, origin TEXT NOT NULL, period TEXT NOT NULL,
      intake_id TEXT, visibility TEXT NOT NULL, requirement_id TEXT REFERENCES requirements(id) ON DELETE CASCADE,
      allow_ai INTEGER NOT NULL DEFAULT 0, allow_agent INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS material_source_project ON material_sources(project_id,owner);
    CREATE INDEX IF NOT EXISTS material_source_requirement ON material_sources(requirement_id);
    CREATE TABLE IF NOT EXISTS material_versions (
      id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES material_sources(id) ON DELETE CASCADE,
      number INTEGER NOT NULL, format TEXT NOT NULL, file_name TEXT NOT NULL, digest TEXT NOT NULL,
      raw TEXT NOT NULL, parse_error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, analysis TEXT NOT NULL DEFAULT 'idle', message TEXT NOT NULL DEFAULT '',
      analysis_key TEXT, analysis_token TEXT, started_at TEXT, UNIQUE(source_id,number)
    );
    CREATE TABLE IF NOT EXISTS material_findings (
      id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES material_versions(id) ON DELETE CASCADE,
      statement TEXT NOT NULL, locator TEXT NOT NULL, quote TEXT NOT NULL, scope TEXT NOT NULL,
      method TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', reviewed_by TEXT NOT NULL DEFAULT '', reviewed_at TEXT,
      UNIQUE(version_id,statement,locator,quote,scope)
    );
    CREATE TABLE IF NOT EXISTS material_strategy_reviews (
      finding_id TEXT PRIMARY KEY REFERENCES material_findings(id) ON DELETE CASCADE,
      classification TEXT NOT NULL CHECK(classification IN ('proposal','decision')), decision_maker TEXT, effective_on TEXT
    );
    CREATE TABLE IF NOT EXISTS material_meeting_items (
      finding_id TEXT PRIMARY KEY REFERENCES material_findings(id) ON DELETE CASCADE,
      suggestion TEXT CHECK(suggestion IN ('proposal','decision','action')),
      is_action INTEGER NOT NULL DEFAULT 0 CHECK(is_action IN (0,1)),
      order_id TEXT UNIQUE REFERENCES work_orders(id) ON DELETE SET NULL,
      CHECK(order_id IS NULL OR is_action=1)
    );
    CREATE TABLE IF NOT EXISTS material_pins (
      id INTEGER PRIMARY KEY, finding_id TEXT NOT NULL REFERENCES material_findings(id) ON DELETE CASCADE,
      requirement_id TEXT REFERENCES requirements(id) ON DELETE CASCADE,
      order_id TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
      CHECK ((requirement_id IS NULL) != (order_id IS NULL)), UNIQUE(finding_id,requirement_id), UNIQUE(finding_id,order_id)
    );
    CREATE INDEX IF NOT EXISTS material_pin_order ON material_pins(order_id);
    CREATE INDEX IF NOT EXISTS material_pin_requirement ON material_pins(requirement_id);
  `);
}
