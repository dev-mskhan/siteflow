import { AlertCircle, TrendingUp, Zap } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useGetCurrentAIUsageQuery } from '@/features/ai/aiUsageApi';
import { useOrgContext } from '@/features/org/useOrgContext';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { PLAN_DISPLAY_NAMES } from '@/lib/planFeatures';

interface AIUsageWidgetProps {
  className?: string;
}

export function AIUsageWidget({ className = '' }: AIUsageWidgetProps) {
  const { org } = useOrgContext();
  const { orgId: paramOrgId } = useParams<{ orgId: string }>();
  const orgId = org?.id ?? paramOrgId ?? '';
  const { planId } = useBillingStatus();

  const {
    data: usage,
    isLoading,
    error,
  } = useGetCurrentAIUsageQuery(
    { organizationId: orgId },
    { skip: !orgId, pollingInterval: 30000 },
  );

  if (isLoading) {
    return (
      <div className={`border border-[var(--hairline-2)] bg-[var(--paper)] p-6 ${className}`}>
        <div className="animate-pulse space-y-4">
          <div className="h-4 w-32 bg-[var(--surface-2)]" />
          <div className="h-2 w-full bg-[var(--surface-2)]" />
          <div className="h-4 w-24 bg-[var(--surface-2)]" />
        </div>
      </div>
    );
  }

  if (error || !usage) {
    return (
      <div className={`border border-[#fecaca] bg-[#fef2f2] p-6 ${className}`}>
        <div className="flex items-center gap-2 text-[#991b1b]">
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="text-sm font-medium">
            AI usage unavailable — check your active plan or trial status.
          </span>
        </div>
      </div>
    );
  }

  const percentUsed = usage.limit > 0 ? (usage.used / usage.limit) * 100 : 0;
  const isNearLimit = percentUsed >= 80;
  const isAtLimit = percentUsed >= 100;

  const getProgressColor = () => {
    if (isAtLimit) return 'bg-[#991b1b]';
    if (isNearLimit) return 'bg-[#92400e]';
    return 'bg-[var(--ink)]';
  };

  return (
    <div className={`border border-[var(--hairline-2)] bg-[var(--paper)] p-6 ${className}`}>
      {/* Header */}
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            AI Token Consumption (This Month)
          </p>
          <p className="mt-2 text-2xl font-medium tracking-[-0.03em] text-[var(--ink)] font-tabular">
            {usage.used.toLocaleString()}
            <span className="ml-1.5 text-sm font-normal text-[var(--muted)]">
              / {usage.limit.toLocaleString()} tokens
            </span>
          </p>
        </div>
        <div className="flex h-9 w-9 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
          <Zap className="h-4 w-4 text-[var(--ink)]" strokeWidth={1.75} />
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mb-4">
        <div className="h-1.5 w-full overflow-hidden bg-[var(--surface-2)]">
          <div
            className={`h-full transition-all duration-300 ${getProgressColor()}`}
            style={{ width: `${Math.min(percentUsed, 100)}%` }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-[var(--muted)]">
          <span>{percentUsed.toFixed(1)}% used</span>
          <span>{usage.remaining.toLocaleString()} remaining</span>
        </div>
      </div>

      {/* Status Messages */}
      {isAtLimit && (
        <div className="mb-4 border border-[#fecaca] bg-[#fef2f2] p-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#991b1b]" strokeWidth={1.75} />
            <div className="text-xs text-[#991b1b]">
              <p className="font-medium">Monthly token limit reached</p>
              <p className="mt-0.5">
                AI requests are paused until reset or plan upgrade.{' '}
                <Link to={`/org/${orgId}/settings/billing`} className="underline font-medium">
                  Upgrade plan →
                </Link>
              </p>
            </div>
          </div>
        </div>
      )}

      {isNearLimit && !isAtLimit && (
        <div className="mb-4 border border-[#fde68a] bg-[#fffbeb] p-3">
          <div className="flex items-start gap-2">
            <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-[#92400e]" strokeWidth={1.75} />
            <div className="text-xs text-[#92400e]">
              <p className="font-medium">Approaching monthly token limit</p>
              <p className="mt-0.5">Consider upgrading to avoid interruption.</p>
            </div>
          </div>
        </div>
      )}

      {/* Plan Info */}
      <div className="flex items-center justify-between border-t border-[var(--hairline-2)] pt-3 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--muted)]">
        <span>Plan: {PLAN_DISPLAY_NAMES[planId]}</span>
        <span>
          Resets{' '}
          {new Date(usage.resetDate).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          })}
        </span>
      </div>
    </div>
  );
}
