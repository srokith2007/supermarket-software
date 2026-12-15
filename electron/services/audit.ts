
import { getDb } from '../db/connection';
import { actor } from './auth/actor';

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
      created_at,
      user_id
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    action,
    entity,
    entityId !== undefined && entityId !== null ? String(entityId) : null,
    meta ? JSON.stringify(meta) : null,
    new Date().toISOString(),
    actor.id
  );
}
