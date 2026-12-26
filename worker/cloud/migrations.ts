/**
 * Versioned D1 migrations for Cloud Intelligence.
 * Runs from ensureSchema() on the first request of each isolate, so production needs no manual command.
 * Every statement is idempotent (IF NOT EXISTS), which makes concurrent isolates safe.
 */
import type { D1Database } from '../db.ts'

export interface Migration {
  version: number
  name: string
  statements: string[]
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'cloud_connections_and_audit',
    statements: [
      `CREATE TABLE IF NOT EXISTS cloud_connections (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        aws_account_id TEXT,
        role_arn TEXT,
        external_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        profiles TEXT NOT NULL,
        regions TEXT NOT NULL DEFAULT '[]',
        available_regions TEXT NOT NULL DEFAULT '[]',
        template_version INTEGER NOT NULL,
        cost_enabled INTEGER NOT NULL DEFAULT 0,
        metrics_enabled INTEGER NOT NULL DEFAULT 0,
        last_validated_at INTEGER,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_connections_user ON cloud_connections (user_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS cloud_connections_user_account ON cloud_connections (user_id, aws_account_id) WHERE aws_account_id IS NOT NULL`,
      `CREATE TABLE IF NOT EXISTS cloud_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        connection_id TEXT,
        action TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail TEXT,
        at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_audit_user ON cloud_audit_log (user_id, at)`,
    ],
  },
  {
    version: 2,
    name: 'cloud_scans_and_inventory',
    statements: [
      `CREATE TABLE IF NOT EXISTS cloud_scans (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        phase TEXT NOT NULL,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        regions TEXT NOT NULL DEFAULT '[]',
        collectors_total INTEGER NOT NULL DEFAULT 0,
        collectors_done INTEGER NOT NULL DEFAULT 0,
        collectors_failed INTEGER NOT NULL DEFAULT 0,
        resource_count INTEGER NOT NULL DEFAULT 0,
        finding_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        requested_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        started_at INTEGER,
        finished_at INTEGER
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_scans_connection ON cloud_scans (connection_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS cloud_scan_stages (
        scan_id TEXT NOT NULL REFERENCES cloud_scans(id) ON DELETE CASCADE,
        region TEXT NOT NULL,
        collector TEXT NOT NULL,
        status TEXT NOT NULL,
        item_count INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        started_at INTEGER NOT NULL,
        finished_at INTEGER NOT NULL,
        PRIMARY KEY (scan_id, region, collector)
      )`,
      `CREATE TABLE IF NOT EXISTS cloud_resources (
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        uid TEXT NOT NULL,
        type TEXT NOT NULL,
        service TEXT NOT NULL,
        region TEXT NOT NULL,
        native_id TEXT NOT NULL,
        arn TEXT,
        name TEXT,
        tags TEXT NOT NULL,
        config TEXT NOT NULL,
        config_hash TEXT NOT NULL,
        source_api TEXT NOT NULL,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        last_scan_id TEXT NOT NULL,
        PRIMARY KEY (connection_id, uid)
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_resources_type ON cloud_resources (connection_id, type)`,
      `CREATE INDEX IF NOT EXISTS cloud_resources_scan ON cloud_resources (connection_id, last_scan_id)`,
      `CREATE TABLE IF NOT EXISTS cloud_relationships (
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        from_uid TEXT NOT NULL,
        to_uid TEXT NOT NULL,
        kind TEXT NOT NULL,
        confidence TEXT NOT NULL,
        evidence TEXT NOT NULL,
        collector TEXT NOT NULL,
        region TEXT NOT NULL,
        scan_id TEXT NOT NULL,
        PRIMARY KEY (connection_id, from_uid, to_uid, kind)
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_relationships_source ON cloud_relationships (connection_id, collector, region)`,
      `CREATE TABLE IF NOT EXISTS cloud_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        scan_id TEXT NOT NULL,
        uid TEXT NOT NULL,
        type TEXT NOT NULL,
        change_kind TEXT NOT NULL,
        categories TEXT NOT NULL,
        before TEXT,
        after TEXT,
        paths TEXT NOT NULL,
        at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_changes_scan ON cloud_changes (connection_id, scan_id)`,
    ],
  },
  {
    version: 3,
    name: 'cloud_findings',
    statements: [
      `CREATE TABLE IF NOT EXISTS cloud_findings (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        rule_id TEXT NOT NULL,
        rule_version INTEGER NOT NULL,
        resource_uid TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        confidence TEXT NOT NULL,
        result TEXT NOT NULL,
        state TEXT NOT NULL,
        evidence TEXT NOT NULL,
        impact TEXT,
        first_detected_at INTEGER NOT NULL,
        last_detected_at INTEGER NOT NULL,
        resolved_at INTEGER,
        last_scan_id TEXT NOT NULL,
        UNIQUE (connection_id, rule_id, resource_uid)
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_findings_state ON cloud_findings (connection_id, state, category)`,
      `CREATE TABLE IF NOT EXISTS cloud_finding_events (
        finding_id TEXT NOT NULL REFERENCES cloud_findings(id) ON DELETE CASCADE,
        scan_id TEXT NOT NULL,
        event TEXT NOT NULL,
        detail TEXT,
        at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_finding_events_finding ON cloud_finding_events (finding_id, at)`,
      `CREATE TABLE IF NOT EXISTS cloud_rule_stats (
        scan_id TEXT NOT NULL REFERENCES cloud_scans(id) ON DELETE CASCADE,
        rule_id TEXT NOT NULL,
        passed INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        needs_review INTEGER NOT NULL DEFAULT 0,
        not_applicable INTEGER NOT NULL DEFAULT 0,
        insufficient_data INTEGER NOT NULL DEFAULT 0,
        unsupported INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scan_id, rule_id)
      )`,
    ],
  },
  {
    version: 4,
    name: 'cloud_costs_metrics_snapshots',
    statements: [
      `CREATE TABLE IF NOT EXISTS cloud_cost_daily (
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        service TEXT NOT NULL,
        region TEXT NOT NULL,
        unblended REAL NOT NULL,
        amortized REAL NOT NULL,
        currency TEXT NOT NULL,
        retrieved_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, day, service, region)
      )`,
      `CREATE TABLE IF NOT EXISTS cloud_cost_meta (
        connection_id TEXT PRIMARY KEY REFERENCES cloud_connections(id) ON DELETE CASCADE,
        forecast TEXT,
        last_collected_at INTEGER NOT NULL,
        requests_used INTEGER NOT NULL,
        status TEXT NOT NULL,
        error_code TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS cloud_metrics (
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        uid TEXT NOT NULL,
        metric TEXT NOT NULL,
        stat TEXT NOT NULL,
        summary TEXT NOT NULL,
        collected_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, uid, metric, stat)
      )`,
      `CREATE TABLE IF NOT EXISTS cloud_snapshots (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES cloud_connections(id) ON DELETE CASCADE,
        scan_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS cloud_snapshots_kind ON cloud_snapshots (connection_id, kind, created_at)`,
    ],
  },
  {
    version: 5,
    name: 'idempotency_and_step_metrics',
    statements: [
      // Remove duplicates that earlier versions could create, then make them impossible.
      `DELETE FROM cloud_changes WHERE id NOT IN (SELECT MIN(id) FROM cloud_changes GROUP BY connection_id, scan_id, uid, change_kind)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS cloud_changes_once ON cloud_changes (connection_id, scan_id, uid, change_kind)`,
      `DELETE FROM cloud_snapshots WHERE rowid NOT IN (SELECT MAX(rowid) FROM cloud_snapshots GROUP BY connection_id, scan_id, kind)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS cloud_snapshots_once ON cloud_snapshots (connection_id, scan_id, kind)`,
      `DELETE FROM cloud_finding_events WHERE rowid NOT IN (SELECT MIN(rowid) FROM cloud_finding_events GROUP BY finding_id, scan_id, event)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS cloud_finding_events_once ON cloud_finding_events (finding_id, scan_id, event)`,
      `CREATE TABLE IF NOT EXISTS cloud_step_metrics (
        scan_id TEXT NOT NULL REFERENCES cloud_scans(id) ON DELETE CASCADE,
        step TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        aws_requests INTEGER NOT NULL,
        d1_queries INTEGER NOT NULL,
        max_param_bytes INTEGER NOT NULL,
        result_bytes INTEGER NOT NULL,
        recorded_at INTEGER NOT NULL,
        PRIMARY KEY (scan_id, step)
      )`,
    ],
  },
  {
    version: 6,
    name: 'request_accounting_and_bounded_reads',
    statements: [
      // Per-step AWS request accounting. Plain columns describe the last execution of the step; executions and the
      // total_* columns accumulate over every execution (Workflow retries and replays), so per-scan totals are exact.
      ...[
        'executions INTEGER NOT NULL DEFAULT 1',
        'operations INTEGER NOT NULL DEFAULT 0',
        'paginated_operations INTEGER NOT NULL DEFAULT 0',
        'sts_operations INTEGER NOT NULL DEFAULT 0',
        'http_attempts INTEGER NOT NULL DEFAULT 0',
        'retries INTEGER NOT NULL DEFAULT 0',
        'throttled INTEGER NOT NULL DEFAULT 0',
        'server_errors INTEGER NOT NULL DEFAULT 0',
        'client_errors INTEGER NOT NULL DEFAULT 0',
        'network_errors INTEGER NOT NULL DEFAULT 0',
        'cancelled_requests INTEGER NOT NULL DEFAULT 0',
        'total_http_attempts INTEGER NOT NULL DEFAULT 0',
        'total_sts_attempts INTEGER NOT NULL DEFAULT 0',
        'rows_read INTEGER',
        'rows_written INTEGER',
        "operation_counts TEXT NOT NULL DEFAULT '{}'",
      ].map((col) => `ALTER TABLE cloud_step_metrics ADD COLUMN ${col}`),
      // Stale open findings are read in id order during analysis; this index keeps each page a range read.
      `CREATE INDEX IF NOT EXISTS cloud_findings_open ON cloud_findings (connection_id, state, id)`,
      // At most one active scan per connection, enforced by the database so two concurrent start requests cannot both
      // pass the application check. Older duplicates (impossible to create from now on) are closed first.
      `UPDATE cloud_scans SET status = 'failed', phase = 'done', error = 'superseded', finished_at = COALESCE(finished_at, created_at)
         WHERE status IN ('queued', 'running') AND id NOT IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY connection_id ORDER BY created_at DESC) AS rn FROM cloud_scans WHERE status IN ('queued', 'running')) WHERE rn = 1)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS cloud_scans_one_active ON cloud_scans (connection_id) WHERE status IN ('queued', 'running')`,
    ],
  },
  {
    version: 7,
    name: 'stage_error_operation',
    // The API call that failed in a stage (for example CloudTrail.DescribeTrails), so a missing permission names itself.
    statements: ['ALTER TABLE cloud_scan_stages ADD COLUMN error_operation TEXT'],
  },
  {
    version: 8,
    name: 'beta_feedback',
    statements: [
      `CREATE TABLE IF NOT EXISTS cloud_feedback (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        connection_id TEXT REFERENCES cloud_connections(id) ON DELETE SET NULL,
        category TEXT NOT NULL,
        rating INTEGER,
        message TEXT NOT NULL,
        page TEXT,
        contact_ok INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS cloud_feedback_created ON cloud_feedback (created_at)',
    ],
  },
  {
    version: 9,
    name: 'lab_sandbox',
    // A lab account is a connection of kind 'sandbox' whose resources are simulated from the JSON state below.
    statements: [
      "ALTER TABLE cloud_connections ADD COLUMN kind TEXT NOT NULL DEFAULT 'aws'",
      `CREATE TABLE IF NOT EXISTS cloud_sandboxes (
        connection_id TEXT PRIMARY KEY REFERENCES cloud_connections(id) ON DELETE CASCADE,
        state TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      "CREATE UNIQUE INDEX IF NOT EXISTS cloud_connections_one_sandbox ON cloud_connections (user_id) WHERE kind = 'sandbox'",
    ],
  },
]

/** Applies pending migrations in order and records them in schema_migrations. */
export async function runMigrations(db: D1Database): Promise<number[]> {
  await db.prepare('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)').run()
  const rows = await db.prepare('SELECT version FROM schema_migrations').all<{ version: number }>()
  const done = new Set(rows.results.map((r) => r.version))
  const applied: number[] = []
  for (const m of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
    if (done.has(m.version)) continue
    await db.batch([...m.statements.map((s) => db.prepare(s)), db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').bind(m.version, m.name, Date.now())])
    applied.push(m.version)
  }
  return applied
}
