import React from 'react';
import { useBillingStatus } from '../../hooks/useBillingStatus';
import type { PlanGateKey } from '../../lib/planFeatures';
import { UpgradeLock } from '../ui/UpgradeLock';

interface PlanGateProps {
  require: PlanGateKey;
  children: React.ReactNode;
  fallback?: React.ReactNode;
  title?: string;
  description?: string;
  compact?: boolean;
}

/**
 * PlanGate — gates UI routes and panels by the organization's active subscription/trial plan.
 * Renders an informative in-place UpgradeLock card (or custom fallback) when blocked.
 */
export const PlanGate: React.FC<PlanGateProps> = ({
  require: key,
  children,
  fallback,
  title,
  description,
  compact = false,
}) => {
  const { isLoading, isFeatureAvailable } = useBillingStatus();

  if (isLoading) {
    return (
      <div className="p-6 sm:p-8">
        <div className="h-28 animate-pulse border border-[var(--hairline-2)] bg-[var(--surface-2)]" />
      </div>
    );
  }

  if (!isFeatureAvailable(key)) {
    return (
      <>
        {fallback !== undefined ? (
          fallback
        ) : (
          <UpgradeLock
            feature={key}
            title={title}
            description={description}
            compact={compact}
          />
        )}
      </>
    );
  }

  return <>{children}</>;
};
