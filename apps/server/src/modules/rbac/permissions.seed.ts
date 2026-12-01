// apps/server/src/modules/rbac/permissions.seed.ts

/**
 * Canonical permission keys. This is the authoritative list.
 * New permissions must be added here to be usable anywhere in the system.
 *
 * PERMISSION DESIGN DECISION (Phase 1):
 * Profile routes use organization:read / organization:update.
 * Settings & document-sequences routes use settings:read / settings:update.
 *
 * Rationale: In Phase 1, profile data is part of the org identity — reading/updating
 * the profile is semantically equivalent to reading/updating the org itself.
 * Dedicated profile:read / profile:update permissions would add granularity but no
 * practical security benefit at this stage since the same roles need both.
 *
 * If future requirements need a role that can see org info but NOT edit the profile
 * (e.g. a "Viewer" role), add profile:read / profile:update at that point.
 *
 * Cache invalidation: RBAC permissions are cached in Redis per (orgId, userId) with
 * a 10-minute TTL (rbac.cache.service.ts). Role/permission changes are invalidated
 * synchronously after the transaction commits (membership.service.ts calls
 * rbacCacheService.invalidate). Org-wide cache invalidation available via
 * rbacCacheService.invalidateOrg(orgId) when a role's permissions are changed.
 */
export const SYSTEM_PERMISSIONS = [
  'organization:read',
  'organization:update',
  'member:read',
  'member:invite',
  'member:update',
  'member:remove',
  'invitation:cancel',
  'settings:read',
  'settings:update',
  'audit:read',
  'project:create',
  'project:read',
  'project:update',
  'project:delete',
  'project:admin',
  'project:read:any',
  'project:write:any',
  'task:create',
  'task:update',
  'task:update:own',
  'document:read',
  'document:upload',
  'payment:approve',
  'change_order:approve',
  'billing:read',
  'billing:manage',
  'supplier:read',
  'supplier:create',
  'supplier:update',
  'material:read',
  'material:create',
  'material:update',
  'subcontractor:read',
  'subcontractor:create',
  'subcontractor:update',
  // AI module
  'ai.runs.create',
  'ai.runs.read',
  'ai.runs.cancel',
  'ai.approvals.decide',
  'ai.memory.read',
  'ai.memory.manage',
  'ai.usage.read',
  'okf:read',
  'okf:approve',
  'project.invoice.create',
] as const;

export type PermissionKey = (typeof SYSTEM_PERMISSIONS)[number];

/**
 * PROVISIONAL: role-to-permission mapping used when seeding default roles on
 * org creation. The spec defines role names but not the complete matrix.
 * Treat this as a working draft — adjust before any role-gating goes to production.
 *
 * Platform Admin is excluded — it is a supra-org concept (Phase 2+).
 */
export const DEFAULT_ORG_ROLES: Record<string, PermissionKey[]> = {
  'Organization Admin': [
    'organization:read',
    'organization:update',
    'member:read',
    'member:invite',
    'member:update',
    'member:remove',
    'invitation:cancel',
    'settings:read',
    'settings:update',
    'audit:read',
    'project:create',
    'project:read',
    'project:update',
    'project:delete',
    'project:admin',
    'project:read:any',
    'project:write:any',
    'task:create',
    'task:update',
    'document:read',
    'document:upload',
    'payment:approve',
    'change_order:approve',
    'billing:read',
    'billing:manage',
    'supplier:read',
    'supplier:create',
    'supplier:update',
    'material:read',
    'material:create',
    'material:update',
    'ai.runs.create',
    'ai.runs.read',
    'ai.runs.cancel',
    'ai.approvals.decide',
    'ai.memory.read',
    'ai.memory.manage',
    'ai.usage.read',
    'okf:read',
    'okf:approve',
    'project.invoice.create',
    'subcontractor:read',
    'subcontractor:create',
    'subcontractor:update',
  ],
  'Project Manager': [
    'organization:read',
    'member:read',
    'project:create',
    'project:read',
    'project:update',
    'task:create',
    'task:update',
    'document:read',
    'document:upload',
    'supplier:read',
    'supplier:create',
    'supplier:update',
    'material:read',
    'material:create',
    'material:update',
    'ai.runs.create',
    'ai.runs.read',
    'ai.runs.cancel',
    'ai.memory.read',
    'okf:read',
    'project.invoice.create',
    'subcontractor:read',
    'subcontractor:create',
    'subcontractor:update',
  ],
  Finance: [
    'organization:read',
    'member:read',
    'project:read',
    'task:update:own',
    'document:read',
    'payment:approve',
    'billing:read',
    'ai.runs.create',
    'ai.runs.read',
    'ai.runs.cancel',
    'ai.approvals.decide',
    'ai.memory.read',
    'ai.usage.read',
    'okf:read',
    'project.invoice.create',
    'subcontractor:read',
  ],
  Procurement: [
    'organization:read',
    'member:read',
    'project:read',
    'document:read',
    'document:upload',
    'change_order:approve',
    'supplier:read',
    'supplier:create',
    'supplier:update',
    'material:read',
    'material:create',
    'material:update',
    'okf:read',
    'subcontractor:read',
    'subcontractor:create',
    'subcontractor:update',
  ],
  'Site Supervisor': [
    'organization:read',
    'member:read',
    'project:read',
    'task:create',
    'task:update',
    'document:read',
    'document:upload',
    'supplier:read',
    'material:read',
  ],
  Subcontractor: [
    'organization:read',
    'project:read',
    'task:update:own',
    'document:read',
  ],
  Client: ['organization:read', 'project:read', 'document:read'],
};
