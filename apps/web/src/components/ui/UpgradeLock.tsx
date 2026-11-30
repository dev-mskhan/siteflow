import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Lock, ArrowUpRight, Sparkles } from 'lucide-react';
import { PLAN_FEATURE_META, PLAN_DISPLAY_NAMES, type PlanGateKey } from '../../lib/planFeatures';
import { useBillingStatus } from '../../hooks/useBillingStatus';

interface UpgradeLockProps {
  feature: PlanGateKey;
  title?: string;
  description?: string;
  compact?: boolean;
}

export const UpgradeLock: React.FC<UpgradeLockProps> = ({
  feature,
  title,
  description,
  compact = false,
}) => {
  const { orgId } = useParams<{ orgId: string }>();
  const { planId, isTrial, isExpired } = useBillingStatus();
  const meta = PLAN_FEATURE_META[feature];

  const heading = title ?? meta.title;
  const copy = description ?? meta.description;
  const currentPlanLabel = PLAN_DISPLAY_NAMES[planId] ?? 'Current plan';
  const targetPlan = meta.requiredPlan;

  if (compact) {
    return (
      <div className="border border-[var(--hairline-2)] bg-[var(--paper)] p-4 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
            <Lock className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-[var(--ink)] truncate">{heading}</p>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] border border-[#fde68a] bg-[#fffbeb] text-[#92400e] px-1.5 py-0.5 shrink-0">
                {meta.requiredPlanLabel}+
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--muted)] line-clamp-2">{copy}</p>
          </div>
        </div>
        <Link
          to={`/org/${orgId}/settings/billing?plan=${targetPlan}`}
          className="shrink-0 inline-flex items-center gap-1.5 bg-[var(--ink)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 transition-opacity"
        >
          Upgrade <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
        </Link>
      </div>
    );
  }

  return (
    <div className="p-6 sm:p-8">
      <div className="mx-auto max-w-xl border border-[var(--hairline-2)] bg-[var(--paper)] p-8 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
          <Lock className="h-5 w-5 text-[var(--muted)]" strokeWidth={1.6} />
        </div>

        <div className="mt-4 inline-flex items-center gap-1.5 border border-[#fde68a] bg-[#fffbeb] px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-[#92400e]">
          <Sparkles className="h-3 w-3" strokeWidth={1.8} />
          Requires {meta.requiredPlanLabel} plan
        </div>

        <h2 className="mt-3 text-lg font-medium tracking-[-0.02em] text-[var(--ink)]">{heading}</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{copy}</p>

        <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--muted)]">
          Current workspace plan:{' '}
          <span className="text-[var(--ink)]">
            {isExpired ? `${currentPlanLabel} (Expired)` : isTrial ? 'Free Trial (Support Chat only)' : currentPlanLabel}
          </span>
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            to={`/org/${orgId}/settings/billing?plan=${targetPlan}`}
            className="inline-flex items-center gap-2 bg-[var(--ink)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 transition-opacity"
          >
            Upgrade to {meta.requiredPlanLabel}
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.8} />
          </Link>
          <Link
            to="/pricing"
            className="inline-flex items-center border border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-2 text-sm text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] transition-colors"
          >
            Compare plans
          </Link>
        </div>
      </div>
    </div>
  );
};
