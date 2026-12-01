// apps/server/src/modules/rbac/rbac.repository.ts
import { eq, and } from 'drizzle-orm';
import { getDb } from '../../lib/db/index.js';
import { generateId } from '../../lib/id.js';
import {
  organizationMemberships,
  organizations,
  roles,
  rolePermissions,
  permissions,
  type Membership,
} from '@siteflow/database/schema';
import { SYSTEM_PERMISSIONS, DEFAULT_ORG_ROLES } from './permissions.seed.js';
import { rbacCacheService } from './rbac.cache.service.js';
import { createLogger } from '@siteflow/observability/server';

const logger = createLogger({ name: 'rbac-repository' });

export class RbacRepository {
  private get db() {
    return getDb();
  }

  async findActiveMembershipWithOrgStatus(
    orgId: string,
    userId: string,
  ): Promise<{ membership: Membership; orgStatus: string } | undefined> {
    const result = await this.db
      .select({
        membership: organizationMemberships,
        orgStatus: organizations.status,
      })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.status, 'ACTIVE'),
        ),
      )
      .limit(1);

    if (!result[0]) return undefined;
    return {
      membership: result[0].membership,
      orgStatus: result[0].orgStatus,
    };
  }

  async findActiveMembership(
    orgId: string,
    userId: string,
  ): Promise<Membership | undefined> {
    const res = await this.findActiveMembershipWithOrgStatus(orgId, userId);
    return res?.membership;
  }

  async getPermissionsForRole(roleId: string): Promise<string[]> {
    // Check Redis cache first — role permissions change extremely rarely
    const cached = await rbacCacheService.getRolePermissions(roleId);
    if (cached !== null) {
      logger.debug({ roleId }, 'RBAC role permissions cache hit');
      return cached;
    }

    const rows = await this.db
      .select({ key: permissions.key })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(rolePermissions.roleId, roleId));

    const perms = rows.map((r) => r.key);

    // Cache the result — fail-open if Redis is unavailable
    await rbacCacheService.setRolePermissions(roleId, perms);

    return perms;
  }

  async getPermissionsForMembership(membershipId: string): Promise<string[]> {
    const membership = await this.db
      .select({ roleId: organizationMemberships.roleId })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.id, membershipId))
      .limit(1);

    if (!membership[0]) return [];

    return this.getPermissionsForRole(membership[0].roleId);
  }

  /**
   * Idempotently ensures all canonical SYSTEM_PERMISSIONS and DEFAULT_ORG_ROLES
   * mappings exist for an organization (backfilling newly added system permissions
   * onto existing organizations without touching custom permissions).
   * Returns true if any new permissions or role mappings were inserted.
   */
  async syncOrgSystemPermissions(orgId: string): Promise<boolean> {
    const existingPerms = await this.db
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions);

    const permIdByKey = new Map<string, string>(existingPerms.map((p) => [p.key, p.id]));
    let changed = false;

    const missingKeys = SYSTEM_PERMISSIONS.filter((k) => !permIdByKey.has(k));
    if (missingKeys.length > 0) {
      for (const key of missingKeys) {
        await this.db
          .insert(permissions)
          .values({
            id: generateId(),
            key,
            description: `System permission: ${key}`,
          })
          .onConflictDoNothing({ target: permissions.key });
      }
      const refreshedPerms = await this.db
        .select({ id: permissions.id, key: permissions.key })
        .from(permissions);
      for (const p of refreshedPerms) {
        permIdByKey.set(p.key, p.id);
      }
      changed = true;
    }

    const orgRoles = await this.db
      .select({ id: roles.id, name: roles.name, isSystem: roles.isSystem })
      .from(roles)
      .where(eq(roles.organizationId, orgId));

    for (const role of orgRoles) {
      if (!role.isSystem) continue;
      const expectedKeys = DEFAULT_ORG_ROLES[role.name];
      if (!expectedKeys || expectedKeys.length === 0) continue;

      const existingRolePerms = await this.db
        .select({ permissionId: rolePermissions.permissionId })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, role.id));
      const existingSet = new Set(existingRolePerms.map((rp) => rp.permissionId));

      const missingMappings: string[] = [];
      for (const key of expectedKeys) {
        const permId = permIdByKey.get(key);
        if (permId && !existingSet.has(permId)) {
          missingMappings.push(permId);
        }
      }

      if (missingMappings.length > 0) {
        await this.db
          .insert(rolePermissions)
          .values(missingMappings.map((permissionId) => ({ roleId: role.id, permissionId })))
          .onConflictDoNothing();
        await rbacCacheService.invalidateRolePermissions(role.id);
        changed = true;
      }
    }

    if (changed) {
      await rbacCacheService.invalidateOrg(orgId);
    }
    return changed;
  }
}
