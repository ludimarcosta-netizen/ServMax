import { run, uid, now } from './db';
import type { AuthUser } from './http';

export function audit(user: AuthUser | undefined, action: string, entity: string, entityId: string | null, summary = ''): void {
  run(
    'INSERT INTO audit_log(id, user_id, user_name, action, entity, entity_id, summary, created_at) VALUES (?,?,?,?,?,?,?,?)',
    uid(), user?.id ?? null, user?.name ?? 'sistema', action, entity, entityId, summary.slice(0, 300), now(),
  );
}
