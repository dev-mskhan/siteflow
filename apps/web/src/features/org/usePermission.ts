import { useAppSelector } from '../../app/store';
import { useOrgContext } from './useOrgContext';
import type { PermissionKey } from '../../lib/permissions';

/**
 * Returns true if the current user has the given permission — either via
 * org-level RBAC permissions OR via resolved project-level capabilities
 * when inside an active project.
 */
export function usePermission(key: PermissionKey): boolean {
  const { permissions: orgPermissions } = useOrgContext();
  const projectPermissions = useAppSelector((s) => s.project.projectPermissions);
  return (
    orgPermissions.includes(key) ||
    projectPermissions.includes(key as string)
  );
}

/** Returns true if the current user has ALL of the given permissions. */
export function usePermissions(keys: PermissionKey[]): boolean {
  const { permissions: orgPermissions } = useOrgContext();
  const projectPermissions = useAppSelector((s) => s.project.projectPermissions);
  return keys.every(
    (k) =>
      orgPermissions.includes(k) ||
      projectPermissions.includes(k as string),
  );
}
