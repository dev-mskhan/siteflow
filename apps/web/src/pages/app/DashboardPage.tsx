import React from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Users,
  Settings,
  ArrowUpRight,
  Clock,
  FolderKanban,
  UserPlus,
  FileText,
  Activity,
  CreditCard,
  Sparkles,
  Lock,
  HelpCircle,
  TrendingDown,
  Truck,
  ShieldCheck,
  Calculator,
  FileCheck2,
  BarChart3,
  Building2,
  CheckCircle2,
  AlertTriangle,
  MapPin,
  Briefcase,
} from 'lucide-react';
import { PermissionGate } from '../../components/guards/PermissionGate';
import { AskAIButton } from '../../components/ai/AskAIButton';
import { useOrgContext } from '../../features/org/useOrgContext';
import { useListMembersQuery } from '../../features/org/memberApi';
import { useListInvitationsQuery } from '../../features/org/invitationApi';
import { useListAuditLogsQuery, formatAuditAction, formatAuditDetails } from '../../features/org/auditApi';
import { useGetProfileQuery } from '../../features/org/profileApi';
import { useListProjectsQuery } from '../../features/project/projectApi';
import { useGetCurrentAIUsageQuery } from '../../features/ai/aiUsageApi';
import { usePermission } from '../../features/org/usePermission';
import { useBillingStatus } from '../../hooks/useBillingStatus';
import { PLAN_DISPLAY_NAMES, type PlanGateKey } from '../../lib/planFeatures';
import { cn } from '../../lib/cn';

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function roleBadgeClass(role: string): string {
  if (role === 'Organization Admin') return 'border-[#bfdbfe] bg-[#eff6ff] text-[#1e40af]';
  if (role === 'Project Manager') return 'border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]';
  if (role === 'Finance') return 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]';
  return 'border-[var(--hairline-2)] bg-[var(--surface-2)] text-[var(--muted)]';
}

const SPECIALIST_AGENT_CARDS = [
  { id: 'cost-financial', name: 'Cost & Finance', icon: TrendingDown, desc: 'Budgets, cash flow & variance' },
  { id: 'procurement', name: 'Procurement', icon: Truck, desc: 'POs, quotes & deliveries' },
  { id: 'compliance', name: 'Safety & Compliance', icon: ShieldCheck, desc: 'Inspections, permits & HSE' },
  { id: 'estimating-boq', name: 'Estimating & BOQ', icon: Calculator, desc: 'Takeoffs, BOQ & cost codes' },
  { id: 'reports', name: 'Reports', icon: FileCheck2, desc: 'Executive & health insights' },
] as const;

interface QuickAction {
  to: string;
  label: string;
  desc: string;
  icon: React.ElementType;
  tone: string;
  permission?: string;
  planFeature?: PlanGateKey;
  planLabel?: string;
}

export const DashboardPage: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const { org, membership } = useOrgContext();

  const canReadMembers = usePermission('member:read');
  const canReadAudit = usePermission('audit:read');
  const canReadProjects = usePermission('project:read');
  const canReadOrg = usePermission('organization:read');
  const canUpdateOrg = usePermission('organization:update');
  const canReadAiUsage = usePermission('ai.usage.read');
  const canManageBilling = usePermission('billing:manage');

  const {
    billingState,
    planId,
    limits,
    isLoading: billingLoading,
    canReadBilling,
    isTrial,
    isExpired,
    isPastDue,
    trialDaysLeft,
    graceDaysLeft,
    isFeatureAvailable,
  } = useBillingStatus();

  const { data: profileData, isLoading: profileLoading } = useGetProfileQuery(orgId!, {
    skip: !orgId || !canReadOrg,
  });
  const { data: projectsData, isLoading: projectsLoading } = useListProjectsQuery(
    { orgId: orgId! },
    { skip: !orgId || !canReadProjects },
  );
  const { data: membersData, isLoading: membersLoading } = useListMembersQuery(orgId!, {
    skip: !orgId || !canReadMembers,
  });
  const { data: invitationsData } = useListInvitationsQuery(orgId!, {
    skip: !orgId || !canReadMembers,
  });
  const { data: auditData, isLoading: auditLoading } = useListAuditLogsQuery(
    { orgId: orgId!, limit: 6 },
    { skip: !orgId || !canReadAudit },
  );
  const { data: aiUsage, isLoading: aiUsageLoading } = useGetCurrentAIUsageQuery(
    { organizationId: orgId! },
    { skip: !orgId || !canReadAiUsage },
  );

  const profile = profileData?.profile;
  const projects = projectsData?.projects ?? [];
  const activeProjects = projects.filter(
    (p) => !['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(p.status),
  );
  const activeMembers = membersData?.members.filter((m) => m.status === 'ACTIVE') ?? [];
  const pendingInvites = invitationsData?.invitations.filter((i) => i.status === 'PENDING') ?? [];

  const profileComplete = Boolean(
    profile?.legalName && profile?.businessType && profile?.primaryEmail && profile?.country,
  );

  const planLabel = PLAN_DISPLAY_NAMES[planId];
  const hasSpecialistAgents = isFeatureAvailable('ai.specialistAgents');
  const hasCoordinator = isFeatureAvailable('ai.coordinatorRouting');

  // Role-aware quick actions (never renders an empty border box)
  const roleName = membership?.roleName ?? '';
  const quickActions: QuickAction[] = (() => {
    const base: QuickAction[] = [];
    if (canReadProjects) {
      base.push({
        to: `/org/${orgId}/projects`,
        label: 'Projects workspace',
        desc: `${activeProjects.length} active construction project${activeProjects.length !== 1 ? 's' : ''}.`,
        icon: FolderKanban,
        tone: 'border-[#bfdbfe] bg-[#eff6ff] text-[#1e40af]',
      });
    }
    if (roleName === 'Organization Admin') {
      base.push(
        {
          to: `/org/${orgId}/members`,
          label: 'Team & permissions',
          desc: `${activeMembers.length} active member${activeMembers.length !== 1 ? 's' : ''}, ${pendingInvites.length} pending.`,
          icon: UserPlus,
          tone: 'border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]',
          permission: 'member:invite',
        },
        {
          to: `/org/${orgId}/settings/billing`,
          label: 'Billing & plan limits',
          desc: `Currently on ${planLabel}. Manage seats, AI tokens & invoices.`,
          icon: CreditCard,
          tone: 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]',
          permission: 'billing:read',
        },
        {
          to: `/org/${orgId}/settings/profile`,
          label: 'Organization profile',
          desc: profileComplete
            ? 'Business details, address and tax ID configured.'
            : 'Complete legal name, business type and address.',
          icon: FileText,
          tone: 'border-[var(--hairline-2)] bg-[var(--surface-2)] text-[var(--ink)]',
          permission: 'settings:update',
        },
      );
    } else if (roleName === 'Procurement') {
      base.push(
        {
          to: `/org/${orgId}/suppliers`,
          label: 'Suppliers directory',
          desc: 'Browse approved suppliers and contact details.',
          icon: Building2,
          tone: 'border-[var(--hairline-2)] bg-[var(--surface-2)] text-[var(--ink)]',
        },
        {
          to: `/org/${orgId}/tenders`,
          label: 'Tenders & bids',
          desc: 'Manage open tender packages and submissions.',
          icon: FileText,
          tone: 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]',
        },
      );
    } else {
      base.push(
        {
          to: `/org/${orgId}/reports/portfolio`,
          label: 'Portfolio report',
          desc: 'Cross-project schedule, budget and health status.',
          icon: BarChart3,
          tone: 'border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]',
          planFeature: 'advancedReporting',
          planLabel: 'Pro',
        },
        {
          to: hasSpecialistAgents ? `/org/${orgId}/ai/chat` : `/org/${orgId}/ai/chat?agent=support`,
          label: hasSpecialistAgents ? 'AI Specialist Agents' : 'Dashboard Support Chat',
          desc: hasSpecialistAgents
            ? 'Query cost, procurement, safety, BOQ & reports.'
            : 'Ask workflow or workspace setup questions.',
          icon: hasSpecialistAgents ? Sparkles : HelpCircle,
          tone: 'border-[var(--hairline-2)] bg-[var(--surface-2)] text-[var(--ink)]',
        },
      );
    }
    return base;
  })();

  const statsLoading = billingLoading || projectsLoading || membersLoading;

  return (
    <div className="p-6 sm:p-8 space-y-8 max-w-[1400px]">
      {/* ── 1. Billing / Trial Banner (for non-active paid states) ─────────── */}
      {canReadBilling && !billingLoading && billingState !== 'active' && (
        <div
          className={cn(
            'border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4',
            billingState === 'trial'
              ? 'border-[#bbf7d0] bg-[#f0fdf4]'
              : billingState === 'trial_grace' || billingState === 'past_due'
                ? 'border-[#fde68a] bg-[#fffbeb]'
                : billingState === 'trial_expired' || billingState === 'canceled'
                  ? 'border-[#fecaca] bg-[#fef2f2]'
                  : 'border-[var(--hairline-2)] bg-[var(--paper)]',
          )}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={cn(
                'mt-0.5 h-4 w-4 shrink-0',
                billingState === 'trial'
                  ? 'text-[#166534]'
                  : billingState === 'trial_grace' || billingState === 'past_due'
                    ? 'text-[#92400e]'
                    : billingState === 'trial_expired' || billingState === 'canceled'
                      ? 'text-[#991b1b]'
                      : 'text-[var(--muted)]',
              )}
              strokeWidth={1.75}
            />
            <div>
              <p className="text-sm font-medium text-[var(--ink)]">
                {billingState === 'trial' &&
                  `Free Trial · ${trialDaysLeft} day${trialDaysLeft !== 1 ? 's' : ''} remaining`}
                {billingState === 'trial_grace' &&
                  `Free Trial ended · ${graceDaysLeft} grace day${graceDaysLeft !== 1 ? 's' : ''} left`}
                {billingState === 'trial_expired' && 'Free Trial expired — workspace writes restricted'}
                {billingState === 'past_due' && 'Subscription payment past due'}
                {billingState === 'canceled' && 'Subscription canceled'}
                {billingState === 'none' && 'No active trial or subscription'}
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                {billingState === 'trial'
                  ? 'Trial includes Dashboard Support Chat only. Upgrade to Starter ($20/mo) or above to unlock all 5 specialist AI agents and higher limits.'
                  : billingState === 'trial_expired'
                    ? 'New project creation and team invitations are paused until you choose a paid plan. Your existing data remains readable.'
                    : billingState === 'none'
                      ? 'Start a 14-day Free Trial with Dashboard Support Chat or subscribe directly to Starter, Professional, or Enterprise.'
                      : 'Review your billing status to keep your workspace and AI agents uninterrupted.'}
              </p>
            </div>
          </div>
          <Link
            to={`/org/${orgId}/settings/billing`}
            className="shrink-0 inline-flex items-center gap-1.5 bg-[var(--ink)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 transition-opacity"
          >
            {!canManageBilling
              ? 'View billing'
              : billingState === 'trial'
                ? 'Upgrade to unlock 5 AI agents'
                : 'Manage billing'}
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
          </Link>
        </div>
      )}

      {/* ── 2. Organization Identity & Plan Header ─────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5 pb-6 border-b border-[var(--hairline-2)]">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
              Organization Overview
            </p>
            <span className="text-[var(--hairline-2)]">·</span>
            <span className="font-mono text-[10px] text-[var(--muted)]">{org?.slug}</span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-medium tracking-[-0.04em] text-[var(--ink)]">
              {profile?.businessName || profile?.legalName || org?.name || '—'}
            </h1>
            {org?.status === 'ACTIVE' ? (
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] border border-[#bbf7d0] bg-[#f0fdf4] text-[#166534] px-2 py-0.5">
                Org Active
              </span>
            ) : (
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] border border-[#fde68a] bg-[#fffbeb] text-[#92400e] px-2 py-0.5">
                {org?.status}
              </span>
            )}
            <span
              className={`font-mono text-[9px] uppercase tracking-[0.12em] border px-2 py-0.5 ${roleBadgeClass(membership?.roleName ?? '')}`}
            >
              {membership?.roleName}
            </span>
            {canReadBilling && (
              <Link
                to={`/org/${orgId}/settings/billing`}
                className={cn(
                  'font-mono text-[9px] uppercase tracking-[0.12em] border px-2 py-0.5 transition-colors',
                  isExpired
                    ? 'border-[#fecaca] bg-[#fef2f2] text-[#991b1b]'
                    : isTrial
                      ? 'border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]'
                      : isPastDue
                        ? 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
                        : 'border-[var(--ink)] bg-[var(--ink)] text-white',
                )}
              >
                {planLabel} Plan
              </Link>
            )}
          </div>

          {/* Organization Profile Metadata Row */}
          {!profileLoading && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[var(--muted)] pt-1">
              {profile?.businessType && (
                <span className="inline-flex items-center gap-1.5">
                  <Briefcase className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {profile.businessType.replace(/_/g, ' ')}
                </span>
              )}
              {(profile?.city || profile?.country) && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5" strokeWidth={1.6} />
                  {[profile.city, profile.stateProvince, profile.country].filter(Boolean).join(', ')}
                </span>
              )}
              {!profileComplete && canUpdateOrg && (
                <Link
                  to={`/org/${orgId}/settings/profile`}
                  className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[#92400e] hover:underline"
                >
                  Complete org profile (address & tax ID) →
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PermissionGate require="project:create">
            <Link
              to={`/org/${orgId}/projects`}
              className="inline-flex items-center gap-1.5 bg-[var(--ink)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 transition-opacity"
            >
              <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.8} />
              Open Projects
            </Link>
          </PermissionGate>
          <PermissionGate require="settings:read">
            <Link
              to={`/org/${orgId}/settings`}
              className="inline-flex items-center gap-1.5 border border-[var(--hairline-2)] bg-[var(--paper)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)] transition-colors"
            >
              <Settings className="h-3.5 w-3.5" strokeWidth={1.8} />
              Settings
            </Link>
          </PermissionGate>
        </div>
      </div>

      {/* ── 3. Plan Quotas & Utilization Strip (role-aware + skeletons) ─────── */}
      {statsLoading ? (
        <div className="grid grid-cols-2 gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-[var(--paper)] p-5 space-y-3">
              <div className="h-2.5 w-24 animate-pulse bg-[var(--surface-2)]" />
              <div className="h-7 w-16 animate-pulse bg-[var(--surface-2)]" />
              <div className="h-1.5 w-full animate-pulse bg-[var(--surface-2)]" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] lg:grid-cols-4">
          {/* Active Projects vs Plan Limit */}
          <Link
            to={`/org/${orgId}/projects`}
            className="bg-[var(--paper)] p-5 hover:bg-[var(--surface-2)] transition-colors"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
              Active projects
            </p>
            <p className="mt-2 text-2xl font-medium tracking-[-0.04em] text-[var(--ink)] font-tabular">
              {canReadProjects ? activeProjects.length : '—'}
              {limits && canReadProjects && (
                <span className="ml-1 text-sm font-normal text-[var(--muted)]">
                  / {limits.activeProjects}
                </span>
              )}
            </p>
            {limits && canReadProjects && (
              <div className="mt-3 h-1 w-full bg-[var(--surface-2)]">
                <div
                  className={cn(
                    'h-full',
                    activeProjects.length >= limits.activeProjects
                      ? 'bg-[#991b1b]'
                      : 'bg-[var(--ink)]',
                  )}
                  style={{
                    width: `${Math.min(100, (activeProjects.length / Math.max(1, limits.activeProjects)) * 100)}%`,
                  }}
                />
              </div>
            )}
          </Link>

          {/* Team Members vs Plan Limit (or Workspace access card for non-admin) */}
          {canReadMembers ? (
            <Link
              to={`/org/${orgId}/members`}
              className="bg-[var(--paper)] p-5 hover:bg-[var(--surface-2)] transition-colors"
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                Team seats
              </p>
              <p className="mt-2 text-2xl font-medium tracking-[-0.04em] text-[var(--ink)] font-tabular">
                {activeMembers.length}
                {limits && (
                  <span className="ml-1 text-sm font-normal text-[var(--muted)]">
                    / {limits.teamMembers}
                  </span>
                )}
              </p>
              <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--muted)]">
                <span>
                  {pendingInvites.length > 0 ? `${pendingInvites.length} pending invite` : 'All seats active'}
                </span>
              </div>
            </Link>
          ) : (
            <div className="bg-[var(--paper)] p-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                Workspace access
              </p>
              <p className="mt-2 text-base font-medium text-[var(--ink)]">
                {membership?.roleName ?? 'Member'}
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Status: {membership?.status ?? 'ACTIVE'}
              </p>
            </div>
          )}

          {/* AI Token Budget */}
          <Link
            to={`/org/${orgId}/ai/usage`}
            className="bg-[var(--paper)] p-5 hover:bg-[var(--surface-2)] transition-colors"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
              AI tokens (month)
            </p>
            {aiUsageLoading ? (
              <div className="mt-2 h-7 w-24 animate-pulse bg-[var(--surface-2)]" />
            ) : (
              <>
                <p className="mt-2 text-2xl font-medium tracking-[-0.04em] text-[var(--ink)] font-tabular">
                  {(aiUsage?.used ?? 0).toLocaleString()}
                  <span className="ml-1 text-sm font-normal text-[var(--muted)]">
                    / {(aiUsage?.limit ?? limits?.aiTokensMonthly ?? 0).toLocaleString()}
                  </span>
                </p>
                <div className="mt-3 h-1 w-full bg-[var(--surface-2)]">
                  <div
                    className={cn(
                      'h-full',
                      (aiUsage?.percentUsed ?? 0) >= 90 ? 'bg-[#92400e]' : 'bg-[var(--ink)]',
                    )}
                    style={{ width: `${Math.min(100, aiUsage?.percentUsed ?? 0)}%` }}
                  />
                </div>
              </>
            )}
          </Link>

          {/* Plan Tier & Model Access */}
          <Link
            to={canReadBilling ? `/org/${orgId}/settings/billing` : `/org/${orgId}/projects`}
            className="bg-[var(--paper)] p-5 hover:bg-[var(--surface-2)] transition-colors"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
              Plan & AI tier
            </p>
            <p className="mt-2 text-base font-medium text-[var(--ink)]">
              {canReadBilling ? planLabel : org?.name ?? 'Workspace'}
            </p>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {limits
                ? `${limits.storageGb} GB storage · ${
                    limits.ai.specialistAgents
                      ? `5 Agents (${limits.ai.maxModelTier})`
                      : 'Support chat only'
                  }`
                : 'View plan details →'}
            </p>
          </Link>
        </div>
      )}

      {/* ── 4. Main Two-Column Command Grid ────────────────────────────────── */}
      <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
        {/* Left Column: Active Projects + Quick Actions */}
        <div className="space-y-8">
          {/* Active Projects Snapshot */}
          {canReadProjects && (
            <section>
              <div className="flex items-center justify-between mb-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Active projects
                </p>
                <Link
                  to={`/org/${orgId}/projects`}
                  className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] flex items-center gap-1"
                >
                  All projects <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
                </Link>
              </div>
              {projectsLoading ? (
                <div className="h-36 animate-pulse border border-[var(--hairline-2)] bg-[var(--surface-2)]" />
              ) : activeProjects.length > 0 ? (
                <div className="border border-[var(--hairline-2)] divide-y divide-[var(--hairline-2)] bg-[var(--paper)]">
                  {activeProjects.slice(0, 4).map((proj) => (
                    <Link
                      key={proj.id}
                      to={`/org/${orgId}/projects/${proj.id}`}
                      className="group flex items-center justify-between gap-4 px-4 py-3 hover:bg-[var(--surface-2)] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] text-[var(--muted)]">
                            {proj.projectNumber}
                          </span>
                          <p className="text-sm font-medium text-[var(--ink)] truncate">
                            {proj.name}
                          </p>
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--muted)] truncate">
                          {proj.projectType || 'Active construction project'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-[9px] uppercase tracking-[0.12em] border border-[#bbf7d0] bg-[#f0fdf4] text-[#166534] px-1.5 py-0.5">
                          {proj.status}
                        </span>
                        <ArrowUpRight
                          className="h-3.5 w-3.5 text-[var(--muted)] group-hover:text-[var(--ink)]"
                          strokeWidth={1.75}
                        />
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="border border-[var(--hairline-2)] bg-[var(--paper)] px-5 py-8 text-center">
                  <FolderKanban className="mx-auto h-7 w-7 text-[var(--muted)]" strokeWidth={1.5} />
                  <p className="mt-2 text-sm text-[var(--muted)]">No active projects yet.</p>
                  <PermissionGate require="project:create">
                    <Link
                      to={`/org/${orgId}/projects`}
                      className="mt-3 inline-flex items-center gap-1.5 bg-[var(--ink)] px-3.5 py-1.5 text-xs font-medium text-white"
                    >
                      Create your first project
                    </Link>
                  </PermissionGate>
                </div>
              )}
            </section>
          )}

          {/* Role-Adaptive Quick Actions */}
          {quickActions.length > 0 && (
            <section>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)] mb-3">
                Quick actions
              </p>
              <div className="grid gap-px border border-[var(--hairline-2)] bg-[var(--hairline-2)] sm:grid-cols-2">
                {quickActions.map((action) => {
                  const Icon = action.icon;
                  const isLocked = action.planFeature
                    ? !isFeatureAvailable(action.planFeature)
                    : false;
                  const card = (
                    <Link
                      key={action.to + action.label}
                      to={action.to}
                      className="group flex items-start justify-between gap-4 bg-[var(--paper)] p-4 hover:bg-[var(--surface-2)] transition-colors duration-[120ms]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <div
                            className={cn(
                              'flex h-8 w-8 shrink-0 items-center justify-center border',
                              action.tone,
                            )}
                          >
                            <Icon className="h-4 w-4" strokeWidth={1.75} />
                          </div>
                          {isLocked && (
                            <span className="inline-flex items-center gap-1 border border-[#fde68a] bg-[#fffbeb] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#92400e]">
                              <Lock className="h-2.5 w-2.5" strokeWidth={2} />
                              {action.planLabel ?? 'Pro'}
                            </span>
                          )}
                        </div>
                        <p className="mt-3 text-sm font-medium text-[var(--ink)]">{action.label}</p>
                        <p className="mt-1 text-xs text-[var(--muted)]">{action.desc}</p>
                      </div>
                      <ArrowUpRight
                        className="h-4 w-4 shrink-0 text-[var(--muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                        strokeWidth={1.6}
                      />
                    </Link>
                  );

                  return action.permission ? (
                    <PermissionGate key={action.to + action.label} require={action.permission as never}>
                      {card}
                    </PermissionGate>
                  ) : (
                    card
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Column: AI Launchpad (Trial Support vs 5 Specialist Agents) + Activity / Checklist */}
        <div className="space-y-8">
          {/* AI Assistant Plan Panel */}
          <section className="border border-[var(--hairline-2)] bg-[var(--paper)]">
            <div className="flex items-center justify-between border-b border-[var(--hairline-2)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--ink)]" strokeWidth={1.75} />
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ink)]">
                  {hasSpecialistAgents ? '5 Specialist AI Agents' : 'Dashboard Support Chat'}
                </p>
              </div>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] border border-[var(--hairline-2)] bg-[var(--surface-2)] px-2 py-0.5 text-[var(--muted)]">
                {hasSpecialistAgents
                  ? `${limits?.ai.maxModelTier ?? 'cheap'} model · ${limits?.ai.maxConcurrentRuns ?? 1} concurrent`
                  : 'Trial · Support only'}
              </span>
            </div>

            <div className="p-4 space-y-3">
              {/* Support Chat always available */}
              <div className="flex items-center justify-between gap-3 border border-[var(--hairline-2)] bg-[var(--surface)] p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--ink)]">Workspace Support Assistant</p>
                  <p className="text-xs text-[var(--muted)]">
                    Navigation, setup, and workflow guidance.
                  </p>
                </div>
                <AskAIButton
                  agent="support"
                  agentLabel="Support Chat"
                  label="Open chat"
                />
              </div>

              {/* Specialist Agents Matrix */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between pt-1">
                  <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                    Specialist domain agents
                  </p>
                  {hasCoordinator ? (
                    <span className="font-mono text-[9px] text-[#166534]">Auto-routing active</span>
                  ) : hasSpecialistAgents ? (
                    <span className="font-mono text-[9px] text-[var(--muted)]">Direct select (Pro for auto-route)</span>
                  ) : (
                    <Link
                      to={`/org/${orgId}/settings/billing?plan=starter`}
                      className="font-mono text-[9px] uppercase tracking-[0.12em] text-[#92400e] hover:underline"
                    >
                      Unlock on Starter ($20) →
                    </Link>
                  )}
                </div>

                <div className="divide-y divide-[var(--hairline-2)] border border-[var(--hairline-2)]">
                  {SPECIALIST_AGENT_CARDS.map((ag) => {
                    const Icon = ag.icon;
                    return (
                      <div
                        key={ag.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[var(--paper)]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[var(--ink)] truncate">
                              {ag.name}
                            </p>
                            <p className="text-[11px] text-[var(--muted)] truncate">{ag.desc}</p>
                          </div>
                        </div>
                        {hasSpecialistAgents ? (
                          <Link
                            to={`/org/${orgId}/ai/chat?agent=${ag.id}`}
                            className="shrink-0 font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)] hover:text-[var(--ink)]"
                          >
                            Ask →
                          </Link>
                        ) : (
                          <span className="shrink-0 inline-flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#92400e]">
                            <Lock className="h-2.5 w-2.5" strokeWidth={2} />
                            Starter+
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Recent Activity (Admin) OR Getting Started Checklist (Non-admin fallback) */}
          {canReadAudit ? (
            <section>
              <div className="flex items-center justify-between mb-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Recent activity
                </p>
                <Link
                  to={`/org/${orgId}/settings/audit`}
                  className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors flex items-center gap-1"
                >
                  Full log <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
                </Link>
              </div>
              {auditLoading ? (
                <div className="h-44 animate-pulse border border-[var(--hairline-2)] bg-[var(--surface-2)]" />
              ) : auditData && auditData.logs.length > 0 ? (
                <div className="border border-[var(--hairline-2)] divide-y divide-[var(--hairline-2)]">
                  {auditData.logs.map((log) => {
                    const isDenied = log.action.includes('denied');
                    return (
                      <div
                        key={log.id}
                        className="flex items-center justify-between gap-4 px-4 py-3 bg-[var(--paper)] hover:bg-[var(--surface-2)] transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Activity
                            className={`h-3.5 w-3.5 shrink-0 ${isDenied ? 'text-[#991b1b]' : 'text-[var(--muted)]'}`}
                            strokeWidth={1.75}
                          />
                          <div className="min-w-0">
                            <p
                              className={`text-sm truncate ${isDenied ? 'text-[#991b1b]' : 'text-[var(--ink)]'}`}
                            >
                              {formatAuditAction(log.action)}
                            </p>
                            <p className="text-xs text-[var(--muted)] truncate">
                              {formatAuditDetails(log)}
                            </p>
                          </div>
                        </div>
                        <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)] shrink-0 whitespace-nowrap">
                          {formatRelativeTime(log.createdAt)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="border border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-10 text-center">
                  <Clock className="h-8 w-8 text-[var(--muted)] mx-auto mb-2" strokeWidth={1.5} />
                  <p className="text-sm text-[var(--muted)]">No activity recorded yet.</p>
                </div>
              )}
            </section>
          ) : (
            <section>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)] mb-3">
                Workspace checklist
              </p>
              <div className="border border-[var(--hairline-2)] divide-y divide-[var(--hairline-2)] bg-[var(--paper)]">
                {[
                  { done: true, label: 'Joined organization workspace' },
                  { done: projects.length > 0, label: 'Open active project schedule & tasks', to: `/org/${orgId}/projects` },
                  { done: false, label: 'Ask Support Chat for workflow guidance', to: `/org/${orgId}/ai/chat?agent=support` },
                ].map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2
                        className={cn(
                          'h-4 w-4 shrink-0',
                          item.done ? 'text-[#166534]' : 'text-[var(--muted)]',
                        )}
                        strokeWidth={1.75}
                      />
                      <span className="text-sm text-[var(--ink)]">{item.label}</span>
                    </div>
                    {item.to && (
                      <Link
                        to={item.to}
                        className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)] hover:text-[var(--ink)]"
                      >
                        Open →
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
