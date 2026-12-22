import React from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { MessageSquare, Activity, CheckCircle2, BarChart3 } from 'lucide-react';
import { useListApprovalsQuery } from '@/features/ai/aiApi';
import { useBillingStatus } from '@/hooks/useBillingStatus';

export const AIHeaderNav: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const location = useLocation();
  const { isFeatureAvailable } = useBillingStatus();
  const hasApprovals = isFeatureAvailable('ai.bindingApprovals');

  const { data: pendingApprovals } = useListApprovalsQuery(
    { orgId: orgId!, status: 'PENDING', limit: 50 },
    { skip: !orgId || !hasApprovals, pollingInterval: 15000 },
  );
  const pendingCount = pendingApprovals?.length ?? 0;

  const tabs = [
    {
      to: `/org/${orgId}/ai/usage`,
      label: 'Usage & Overview',
      icon: BarChart3,
      active: location.pathname.endsWith('/ai/usage'),
    },
    {
      to: `/org/${orgId}/ai/runs`,
      label: 'Agent Runs',
      icon: Activity,
      active: location.pathname.endsWith('/ai/runs'),
    },
    ...(hasApprovals
      ? [
          {
            to: `/org/${orgId}/ai/approvals`,
            label: 'Approvals',
            icon: CheckCircle2,
            active: location.pathname.endsWith('/ai/approvals'),
            badge: pendingCount > 0 ? pendingCount : undefined,
          },
        ]
      : []),
    {
      to: `/org/${orgId}/ai/chat`,
      label: 'AI Assistant',
      icon: MessageSquare,
      active: location.pathname.endsWith('/ai/chat'),
    },
  ];

  return (
    <div className="mb-6 flex flex-wrap items-center gap-1.5 border-b border-[var(--hairline-2)] pb-4">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <Link
            key={tab.to}
            to={tab.to}
            className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium transition-colors ${
              tab.active
                ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                : 'border-[var(--hairline-2)] bg-[var(--paper)] text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" strokeWidth={1.7} />
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span className="ml-1 bg-[#92400e] px-1.5 py-0.5 font-mono text-[9px] text-white">
                {tab.badge}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
};
