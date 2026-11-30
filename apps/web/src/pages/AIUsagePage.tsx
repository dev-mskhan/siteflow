import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowUpRight, Info } from 'lucide-react';
import { AIUsageWidget } from '@/components/ai/AIUsageWidget';
import { AIUsageChart } from '@/components/ai/AIUsageChart';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { PLAN_DISPLAY_NAMES } from '@/lib/planFeatures';

type TimeRange = 7 | 30 | 90;

export function AIUsagePage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [timeRange, setTimeRange] = useState<TimeRange>(30);
  const { planId, limits } = useBillingStatus();

  return (
    <div className="p-6 sm:p-8 max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[var(--hairline-2)] pb-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
            AI & Agents
          </p>
          <h1 className="mt-2 text-2xl font-medium tracking-[-0.03em] text-[var(--ink)]">
            AI Usage & Quotas
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Monitor monthly token consumption, per-run caps, and concurrency for the{' '}
            <span className="text-[var(--ink)] font-medium">{PLAN_DISPLAY_NAMES[planId]}</span> plan.
          </p>
        </div>
        <Link
          to={`/org/${orgId}/settings/billing`}
          className="shrink-0 inline-flex items-center gap-1.5 border border-[var(--hairline-2)] bg-[var(--paper)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)] transition-colors"
        >
          Manage plan <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.8} />
        </Link>
      </div>

      {/* Plan AI Caps Strip */}
      {limits && (
        <div className="grid grid-cols-2 gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] sm:grid-cols-4">
          <div className="bg-[var(--paper)] p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
              Agent access
            </p>
            <p className="mt-1.5 text-sm font-medium text-[var(--ink)]">
              {limits.ai.specialistAgents ? '5 Specialist Agents' : 'Support Chat Only'}
            </p>
          </div>
          <div className="bg-[var(--paper)] p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
              Model tier cap
            </p>
            <p className="mt-1.5 text-sm font-medium uppercase text-[var(--ink)]">
              {limits.ai.maxModelTier}
            </p>
          </div>
          <div className="bg-[var(--paper)] p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
              Max tokens / run
            </p>
            <p className="mt-1.5 text-sm font-medium text-[var(--ink)] font-tabular">
              {limits.ai.runLimits.maxTokensPerRun.toLocaleString()}
            </p>
          </div>
          <div className="bg-[var(--paper)] p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
              Concurrency
            </p>
            <p className="mt-1.5 text-sm font-medium text-[var(--ink)] font-tabular">
              {limits.ai.maxConcurrentRuns} active run{limits.ai.maxConcurrentRuns !== 1 ? 's' : ''}
            </p>
          </div>
        </div>
      )}

      {/* Info Banner */}
      <div className="border border-[var(--hairline-2)] bg-[var(--paper)] p-4 flex items-start gap-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
        <p className="text-xs leading-relaxed text-[var(--muted)]">
          AI requests are metered against your organization&apos;s monthly token pool. When the limit
          is reached, new runs pause cleanly until your next billing cycle or an immediate plan upgrade.
        </p>
      </div>

      {/* Usage Widget */}
      <AIUsageWidget />

      {/* Chart Section */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Usage history
          </p>

          <div className="flex border border-[var(--hairline-2)] bg-[var(--paper)]">
            {([7, 30, 90] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setTimeRange(days)}
                className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${
                  timeRange === days
                    ? 'bg-[var(--ink)] text-white'
                    : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'
                }`}
              >
                {days}d
              </button>
            ))}
          </div>
        </div>

        <AIUsageChart days={timeRange} />
      </div>
    </div>
  );
}
