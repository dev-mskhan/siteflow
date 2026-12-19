/**
 * ProjectOverviewPage — index tab of /org/:orgId/projects/:projectId
 * Shows: key stats, budget summary, team preview, lifecycle actions.
 */
import React, { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Play,
  PauseCircle,
  CheckCircle2,
  XCircle,
  Archive,
  FolderKanban,
  HardHat,
  Receipt,
  ClipboardList,
  ShoppingCart,
  FileText,
  BarChart3,
  Sparkles,
  Calendar,
  Settings,
} from 'lucide-react';
import { cn } from '../../../lib/cn';
import { useActiveProject } from '../../../features/project/useActiveProject';
import { useTransitionProjectMutation } from '../../../features/project/projectApi';
import { useListBudgetsQuery, useGetBudgetSummaryQuery } from '../../../features/project/budgetApi';
import { useListProjectMembersQuery } from '../../../features/project/projectMemberApi';
import { useListTasksQuery } from '../../../features/project/taskApi';
import { useListIssuesQuery } from '../../../features/project/issueApi';
import { useListFieldLogsQuery } from '../../../features/project/fieldLogApi';
import { ProjectRoleBadge } from '../../../components/project/ProjectRoleBadge';
import { useToast } from '../../../components/ui/Toast';
import { toastErrorMessage } from '../../../lib/authErrors';
import type { ProjectTransition } from '../../../features/project/projectTypes';

function formatMoney(val: string, currency: string): string {
  const n = parseFloat(val);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(n);
}

function formatDate(d: string | null): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(d),
  );
}

type TransitionBtn = {
  label: string;
  transition: ProjectTransition;
  icon: React.ElementType;
  danger?: boolean;
};

const TRANSITION_MAP: Record<string, TransitionBtn[]> = {
  DRAFT: [{ label: 'Activate', transition: 'activate', icon: Play }],
  ACTIVE: [
    { label: 'Put on hold', transition: 'hold', icon: PauseCircle },
    { label: 'Mark complete', transition: 'complete', icon: CheckCircle2 },
    { label: 'Cancel', transition: 'cancel', icon: XCircle, danger: true },
  ],
  ON_HOLD: [
    { label: 'Resume', transition: 'resume', icon: Play },
    { label: 'Cancel', transition: 'cancel', icon: XCircle, danger: true },
  ],
  COMPLETED: [{ label: 'Archive', transition: 'archive', icon: Archive }],
  CANCELLED: [{ label: 'Archive', transition: 'archive', icon: Archive }],
  ARCHIVED: [],
};

type OperationGroup = {
  title: string;
  description: string;
  icon: React.ElementType;
  items: { label: string; to: string }[];
};

const OPERATION_GROUPS: OperationGroup[] = [
  {
    title: 'Planning',
    description: 'Schedule, tasks, baselines, and project budget.',
    icon: FolderKanban,
    items: [
      { label: 'Phases', to: 'phases' },
      { label: 'Tasks', to: 'tasks' },
      { label: 'Baselines', to: 'baselines' },
      { label: 'Calendar', to: 'calendar' },
      { label: 'Schedule History', to: 'schedule-history' },
      { label: 'Cost Codes', to: 'cost-codes' },
      { label: 'Budget', to: 'budget' },
    ],
  },
  {
    title: 'Field operations',
    description: 'Site logs, issues, RFIs, safety, and quality.',
    icon: HardHat,
    items: [
      { label: 'Team', to: 'team' },
      { label: 'Field Logs', to: 'field-logs' },
      { label: 'Issues', to: 'issues' },
      { label: 'Subcontractors', to: 'subcontractors' },
      { label: 'Safety', to: 'safety' },
      { label: 'Quality', to: 'quality' },
      { label: 'RFIs', to: 'rfis' },
      { label: 'Submittals', to: 'submittals' },
    ],
  },
  {
    title: 'Commercial',
    description: 'Change orders, SOV, billing, and cost tracking.',
    icon: Receipt,
    items: [
      { label: 'Change Orders', to: 'commercial/change-orders' },
      { label: 'Schedule of Values', to: 'commercial/sov' },
      { label: 'Payment Applications', to: 'commercial/payment-applications' },
      { label: 'Invoices', to: 'commercial/invoices' },
      { label: 'Payments', to: 'commercial/payments' },
      { label: 'Retainage', to: 'commercial/retainage' },
      { label: 'Cost Transactions', to: 'commercial/cost-transactions' },
      { label: 'Commercial Summary', to: 'commercial/commercial-summary' },
      { label: 'Financial Summary', to: 'commercial/financial-summary' },
    ],
  },
  {
    title: 'Pre-construction',
    description: 'Proposals, estimates, BOQ, takeoffs, and pricing.',
    icon: ClipboardList,
    items: [
      { label: 'Proposals', to: 'preconstruction/proposals' },
      { label: 'Estimates', to: 'preconstruction/estimates' },
      { label: 'BOQ', to: 'preconstruction/boq' },
      { label: 'Takeoffs', to: 'preconstruction/takeoffs' },
      { label: 'Pricing', to: 'preconstruction/pricing' },
    ],
  },
  {
    title: 'Procurement',
    description: 'Requisitions, quotes, purchase orders, and inventory.',
    icon: ShoppingCart,
    items: [
      { label: 'Requests', to: 'procurement/requests' },
      { label: 'Quotes', to: 'procurement/quotes' },
      { label: 'Orders', to: 'procurement/orders' },
      { label: 'Approvals', to: 'procurement/approvals' },
      { label: 'Deliveries', to: 'procurement/deliveries' },
      { label: 'Committed', to: 'procurement/committed' },
      { label: 'Inventory', to: 'inventory' },
    ],
  },
  {
    title: 'Records & controls',
    description: 'Documents, compliance, audit trail, and settings.',
    icon: FileText,
    items: [
      { label: 'Documents', to: 'documents' },
      { label: 'Compliance', to: 'compliance' },
      { label: 'Audit Trail', to: 'audit' },
      { label: 'Settings', to: 'settings' },
    ],
  },
  {
    title: 'Reports & AI',
    description: 'Executive dashboards, project reports, and AI assistant.',
    icon: BarChart3,
    items: [
      { label: 'AI Assistant', to: 'ai' },
      { label: 'Health Report', to: 'reports/health' },
      { label: 'Schedule Report', to: 'reports/schedule' },
      { label: 'Cost Report', to: 'reports/cost' },
      { label: 'Procurement Report', to: 'reports/procurement' },
      { label: 'Subcontractor Report', to: 'reports/subcontractor' },
      { label: 'Executive Summary', to: 'reports/executive' },
    ],
  },
];

export const ProjectOverviewPage: React.FC = () => {
  const { orgId, projectId } = useParams<{ orgId: string; projectId: string }>();
  const { activeProject } = useActiveProject();
  const { error: toastErr } = useToast();
  const [confirmTransition, setConfirmTransition] = useState<ProjectTransition | null>(null);

  const { data: budgetData } = useListBudgetsQuery({ orgId: orgId!, projectId: projectId! });
  const budget = budgetData?.budgets[0];
  const { data: summaryData } = useGetBudgetSummaryQuery(
    { orgId: orgId!, projectId: projectId!, budgetId: budget?.id ?? '' },
    { skip: !budget },
  );
  const { data: membersData } = useListProjectMembersQuery({
    orgId: orgId!,
    projectId: projectId!,
  });
  const { data: tasksData } = useListTasksQuery(
    { orgId: orgId!, projectId: projectId!, query: { limit: 1 } },
    { skip: !orgId || !projectId },
  );
  const { data: issuesData } = useListIssuesQuery(
    { orgId: orgId!, projectId: projectId! },
    { skip: !orgId || !projectId },
  );
  const { data: fieldLogsData } = useListFieldLogsQuery(
    { orgId: orgId!, projectId: projectId! },
    { skip: !orgId || !projectId },
  );

  const [transition, { isLoading: transitioning }] = useTransitionProjectMutation();

  if (!activeProject) return null;

  const basePath = `/org/${orgId}/projects/${projectId}`;
  const transitions = TRANSITION_MAP[activeProject.status] ?? [];
  const members = membersData?.members ?? [];
  const taskCount = tasksData?.totalCount;
  const issues = issuesData?.data ?? [];
  const openIssueCount = issuesData
    ? issues.filter((issue) => issue.status !== 'CLOSED' && issue.status !== 'RESOLVED').length
    : undefined;
  const fieldLogCount = fieldLogsData?.data.length;

  const handleTransition = async (t: ProjectTransition) => {
    if (t === 'cancel' || t === 'archive') {
      setConfirmTransition(t);
      return;
    }
    await doTransition(t);
  };

  const doTransition = async (t: ProjectTransition) => {
    setConfirmTransition(null);
    try {
      await transition({ orgId: orgId!, projectId: projectId!, transition: t }).unwrap();
    } catch (err) {
      toastErr('Transition failed', toastErrorMessage(err as never));
    }
  };

  return (
    <div className="p-6 sm:p-8 space-y-8">
      {/* Project details */}
      <div className="border border-[var(--hairline-2)] bg-[var(--paper)]">
        <div className="flex items-center justify-between border-b border-[var(--hairline-2)] px-5 py-3.5">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Project details
          </p>
          <div className="flex items-center gap-4">
            <Link
              to={`${basePath}/ai`}
              className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors flex items-center gap-1"
            >
              <Sparkles className="h-3 w-3" strokeWidth={2} /> AI Assistant
            </Link>
            <Link
              to={`${basePath}/settings`}
              className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors flex items-center gap-1"
            >
              <Settings className="h-3 w-3" strokeWidth={2} /> Edit details
            </Link>
          </div>
        </div>
        <div className="p-5 space-y-5">
          <p className="text-sm leading-relaxed text-[var(--ink)]">
            {activeProject.description?.trim() || 'No project description added.'}
          </p>
          <div className="grid gap-4 border-t border-[var(--hairline-2)] pt-4 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Project number', value: activeProject.projectNumber || '—' },
              {
                label: 'Project type',
                value: activeProject.projectType
                  ? activeProject.projectType.replace(/_/g, ' ')
                  : '—',
              },
              { label: 'Currency', value: activeProject.currency || '—' },
              { label: 'Actual end', value: formatDate(activeProject.actualEndDate) },
              { label: 'Created', value: formatDate(activeProject.createdAt) },
              { label: 'Last updated', value: formatDate(activeProject.updatedAt) },
            ].map(({ label, value }) => (
              <div key={label}>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
                  {label}
                </p>
                <p className="mt-1 text-sm font-medium text-[var(--ink)]">{value}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Key metrics */}
      <div className="grid gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] sm:grid-cols-4">
        {[
          {
            label: 'Contract value',
            value: activeProject.contractValue
              ? formatMoney(activeProject.contractValue, activeProject.currency)
              : '—',
          },
          { label: 'Planned start', value: formatDate(activeProject.plannedStartDate) },
          { label: 'Planned end', value: formatDate(activeProject.plannedEndDate) },
          { label: 'Actual start', value: formatDate(activeProject.actualStartDate) },
        ].map(({ label, value }) => (
          <div key={label} className="bg-[var(--paper)] p-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
              {label}
            </p>
            <p className="mt-2 text-lg font-medium tracking-[-0.03em]">{value}</p>
          </div>
        ))}
      </div>

      {/* Operational snapshot */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Operational snapshot
          </p>
          <Link
            to={`${basePath}/calendar`}
            className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors flex items-center gap-1"
          >
            <Calendar className="h-3 w-3" strokeWidth={2} /> Schedule calendar
          </Link>
        </div>
        <div className="grid gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] sm:grid-cols-4">
          {[
            {
              label: 'Tasks',
              value: taskCount !== undefined ? String(taskCount) : '—',
              hint: 'View schedule & tasks',
              to: `${basePath}/tasks`,
            },
            {
              label: 'Open issues',
              value: openIssueCount !== undefined ? String(openIssueCount) : '—',
              hint: issuesData ? `${issues.length} total logged` : 'Track site issues',
              to: `${basePath}/issues`,
            },
            {
              label: 'Field logs',
              value: fieldLogCount !== undefined ? String(fieldLogCount) : '—',
              hint: 'Daily site reports',
              to: `${basePath}/field-logs`,
            },
            {
              label: 'Team members',
              value: membersData ? String(members.length) : '—',
              hint: 'Manage project roles',
              to: `${basePath}/team`,
            },
          ].map((card) => (
            <Link
              key={card.label}
              to={card.to}
              className="group bg-[var(--paper)] p-5 hover:bg-[var(--surface-2)] transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  {card.label}
                </p>
                <ArrowUpRight
                  className="h-3.5 w-3.5 text-[var(--muted)] group-hover:text-[var(--ink)] transition-colors"
                  strokeWidth={2}
                />
              </div>
              <p className="mt-2 text-lg font-medium tracking-[-0.03em] text-[var(--ink)]">
                {card.value}
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">{card.hint}</p>
            </Link>
          ))}
        </div>
      </div>

      {/* Project operations hub */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Project operations
          </p>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
            Quick access
          </span>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {OPERATION_GROUPS.map((group) => {
            const GroupIcon = group.icon;
            return (
              <div
                key={group.title}
                className="border border-[var(--hairline-2)] bg-[var(--paper)] p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2 text-[var(--ink)]">
                    <GroupIcon className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.8} />
                    <h3 className="text-sm font-medium">{group.title}</h3>
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted)]">{group.description}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {group.items.map((item) => (
                    <Link
                      key={item.to}
                      to={`${basePath}/${item.to}`}
                      className="inline-flex items-center gap-1 border border-[var(--hairline-2)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:border-[var(--ink)] hover:bg-[var(--paper)] transition-colors"
                    >
                      {item.label}
                      <ArrowUpRight className="h-3 w-3 text-[var(--muted)]" strokeWidth={1.8} />
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Budget summary */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Budget
          </p>
          <Link
            to={`/org/${orgId}/projects/${projectId}/budget`}
            className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors flex items-center gap-1"
          >
            View detail <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
          </Link>
        </div>
        {!budget ? (
          <div className="border border-[var(--hairline-2)] bg-[var(--paper)] p-5 text-sm text-[var(--muted)]">
            No budget created yet.{' '}
            <Link
              to={`/org/${orgId}/projects/${projectId}/budget`}
              className="underline underline-offset-4 hover:text-[var(--ink)] transition-colors"
            >
              Create one →
            </Link>
          </div>
        ) : (
          <div className="grid gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] sm:grid-cols-4">
            {[
              { label: 'Status', value: budget.status.replace('_', ' ') },
              {
                label: 'Original',
                value: summaryData
                  ? formatMoney(summaryData.summary.original, budget.currencyCode)
                  : '—',
              },
              {
                label: 'Changes',
                value: summaryData
                  ? formatMoney(summaryData.summary.approvedChanges, budget.currencyCode)
                  : '—',
              },
              {
                label: 'Revised',
                value: summaryData
                  ? formatMoney(summaryData.summary.revised, budget.currencyCode)
                  : '—',
              },
            ].map(({ label, value }) => (
              <div key={label} className="bg-[var(--paper)] p-5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  {label}
                </p>
                <p className="mt-2 text-base font-medium">{value}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Team preview */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Team
          </p>
          <Link
            to={`/org/${orgId}/projects/${projectId}/team`}
            className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors flex items-center gap-1"
          >
            Manage <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
          </Link>
        </div>
        <div className="border border-[var(--hairline-2)] divide-y divide-[var(--hairline-2)]">
          {members.slice(0, 5).map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-[var(--ink)] text-white font-mono text-[10px] font-bold">
                {[m.user.firstName[0], m.user.lastName?.[0]].filter(Boolean).join('').toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-[var(--ink)] truncate">
                  {m.user.firstName} {m.user.lastName}
                </p>
                <p className="font-mono text-[10px] text-[var(--muted)] truncate">{m.user.email}</p>
              </div>
              <ProjectRoleBadge role={m.role} />
            </div>
          ))}
          {members.length === 0 && (
            <div className="px-4 py-6 text-sm text-[var(--muted)] text-center">
              No team members yet.
            </div>
          )}
        </div>
      </div>

      {/* Lifecycle actions */}
      {transitions.length > 0 && (
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)] mb-3">
            Actions
          </p>
          <div className="flex flex-wrap gap-2">
            {transitions.map(({ label, transition: t, icon: Icon, danger }) => (
              <button
                key={t}
                type="button"
                disabled={transitioning}
                onClick={() => handleTransition(t)}
                className={cn(
                  'inline-flex items-center gap-2 min-h-9 px-4 text-sm font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
                  danger
                    ? 'border-[#fecaca] bg-[#fef2f2] text-[#991b1b] hover:bg-[#fee2e2]'
                    : 'border-[var(--hairline-2)] bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--ink)] hover:bg-[var(--surface-2)]',
                )}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Confirm modal for destructive transitions */}
      {confirmTransition && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[var(--ink)]/60 px-4">
          <div className="w-full max-w-sm border border-[var(--hairline-2)] bg-[var(--paper)] p-6 space-y-4">
            <h3 className="text-base font-medium">Confirm {confirmTransition}</h3>
            <p className="text-sm text-[var(--muted)]">
              This action will {confirmTransition === 'cancel' ? 'cancel' : 'archive'} the project.
              {confirmTransition === 'cancel' &&
                ' This cannot be undone without creating a new project.'}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => doTransition(confirmTransition)}
                className="flex-1 min-h-10 bg-[#991b1b] text-white text-sm font-medium hover:opacity-80 transition-opacity"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmTransition(null)}
                className="flex-1 min-h-10 border border-[var(--hairline-2)] text-sm font-medium text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
