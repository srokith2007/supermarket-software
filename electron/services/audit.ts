
import { getDb } from '../db/connection';

export function writeAuditLog(
  action: string,
  entity: string,
  entityId?: string | number | null,
  meta?: Record<string, unknown>
): void {
  const db = getDb();

  db.prepare(`
    INSERT INTO audit_logs (
      action,
      entity,
      entity_id,
      meta_json,
      created_at
    )
    VALUES (?, ?, ?, ?, ?)
  `).run(
    action,
    entity,
    entityId !== undefined && entityId !== null ? String(entityId) : null,
    meta ? JSON.stringify(meta) : null,
    new Date().toISOString()
  );
}
