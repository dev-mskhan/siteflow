/**
 * RequirePermission — route-level guard that renders a clean access-denied view
 * when the active org membership lacks the required permission.
 */
import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { usePermission } from '../../features/org/usePermission';
import { useOrgContext } from '../../features/org/useOrgContext';
import type { PermissionKey } from '../../lib/permissions';

interface RequirePermissionProps {
  require: PermissionKey;
  children: React.ReactNode;
}

export const RequirePermission: React.FC<RequirePermissionProps> = ({
  require: permission,
  children,
}) => {
  const { orgId } = useParams<{ orgId: string }>();
  const { isOrgInitialized } = useOrgContext();
  const allowed = usePermission(permission);

  if (!isOrgInitialized) {
    return null;
  }

  if (!allowed) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 min-h-[calc(100dvh-120px)]">
        <div className="max-w-md border border-[var(--hairline-2)] bg-[var(--paper)] p-6 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
            <Lock className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.5} />
          </div>
          <h2 className="text-base font-medium tracking-[-0.02em] text-[var(--ink)]">
            Access restricted
          </h2>
          <p className="mt-1.5 text-sm text-[var(--muted)]">
            Your current role does not have permission to view this section.
          </p>
          {orgId && (
            <Link
              to={`/org/${orgId}/dashboard`}
              className="mt-4 inline-flex items-center border border-[var(--hairline-2)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
            >
              Back to dashboard
            </Link>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
