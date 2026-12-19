// apps/server/src/modules/audit/audit.repository.ts
import { eq, and, desc } from 'drizzle-orm';
import { getDb } from '../../lib/db/index.js';
import { generateId } from '../../lib/id.js';
import { auditLogs, users, type AuditLog, type NewAuditLog } from '@siteflow/database/schema';
import { createLogger } from '@siteflow/observability/server';

export interface AuditLogWithActor {
  log: AuditLog;
  actorFirstName: string | null;
  actorLastName: string | null;
  actorEmail: string | null;
}

const logger = createLogger({ name: 'audit-repository' });

export class AuditRepository {
  private get db() {
    return getDb();
  }

  /**
   * Writes an audit entry. Can be passed an optional transaction (`tx`).
   */
  async create(data: Omit<NewAuditLog, 'id'>, tx?: any): Promise<AuditLog> {
    logger.debug({ action: data.action, orgId: data.organizationId }, 'Writing audit log entry');
    const client = tx ?? this.db;
    const result = await client.insert(auditLogs).values({ id: generateId(), ...data }).returning();
    return result[0]!;
  }

  async findByOrganizationId(
    orgId: string,
    limit = 50,
    offset = 0,
  ): Promise<AuditLogWithActor[]> {
    const rows = await this.db
      .select({
        log: auditLogs,
        actorFirstName: users.firstName,
        actorLastName: users.lastName,
        actorEmail: users.email,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .where(eq(auditLogs.organizationId, orgId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .offset(offset);
    return rows;
  }

  async findByOrgAndAction(orgId: string, action: string): Promise<AuditLog[]> {
    return this.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.organizationId, orgId), eq(auditLogs.action, action)))
      .orderBy(desc(auditLogs.createdAt));
  }
}
