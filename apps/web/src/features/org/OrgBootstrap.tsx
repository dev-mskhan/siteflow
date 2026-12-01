import React, { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useGetMyOrgContextQuery } from './orgApi';
import { useAppDispatch, useAppSelector } from '../../app/store';
import { orgContextLoaded, orgInitializedEmpty, orgLoadingStarted } from './orgSlice';

interface OrgBootstrapProps {
  children: React.ReactNode;
}

// ── Real bootstrap — fires /me API call, populates orgSlice ───────────────────
const OrgBootstrapReal: React.FC<OrgBootstrapProps> = ({ children }) => {
  const { orgId } = useParams<{ orgId: string }>();
  const dispatch = useAppDispatch();
  const currentUserId = useAppSelector((s) => s.auth.user?.id);
  const { isOrgInitialized, activeOrg } = useAppSelector((s) => s.org);

  // Detect org switch — reset when :orgId changes
  useEffect(() => {
    if (orgId && activeOrg?.id !== orgId) {
      dispatch(orgLoadingStarted());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  const {
    data: meData,
    isLoading,
    isFetching,
    isError,
  } = useGetMyOrgContextQuery(orgId!, { skip: !orgId || isOrgInitialized });

  useEffect(() => {
    if (!orgId || !currentUserId) return;
    if (isLoading || isFetching) return;

    if (isError || !meData || meData.membership.status === 'REMOVED') {
      dispatch(orgInitializedEmpty());
      return;
    }

    dispatch(
      orgContextLoaded({
        org: meData.organization,
        membership: meData.membership,
        permissions: meData.permissions,
        entitlements: meData.entitlements,
      }),
    );
  }, [
    orgId,
    currentUserId,
    isLoading,
    isFetching,
    isError,
    meData,
    dispatch,
  ]);

  if (!isOrgInitialized || isLoading || isFetching) {
    return (
      <div className="flex flex-1 items-center justify-center min-h-[calc(100dvh-64px)]">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--muted)]" strokeWidth={1.5} />
      </div>
    );
  }

  return <>{children}</>;
};

// ── Bypass bootstrap — store already seeded, render children immediately ──────
// No API calls, no effects, no spinner. Used when VITE_DEV_BYPASS=true.
const OrgBootstrapBypass: React.FC<OrgBootstrapProps> = ({ children }) => <>{children}</>;

// ── Exported component — picks the right implementation at module init time ───
const BYPASS = import.meta.env.VITE_DEV_BYPASS === 'true';

export const OrgBootstrap: React.FC<OrgBootstrapProps> = BYPASS
  ? OrgBootstrapBypass
  : OrgBootstrapReal;
