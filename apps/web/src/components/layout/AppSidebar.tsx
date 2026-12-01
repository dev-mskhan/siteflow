/**
 * AppSidebar — left navigation panel for the app shell.
 *
 * Organized into clear workflow groups with both RBAC permission gates
 * and subscription plan indicators (trial countdown, locked Pro+ badges,
 * and a live plan summary card in the footer).
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  LayoutDashboard,
  Users,
  Settings,
  FolderKanban,
  ChevronDown,
  Building2,
  Plus,
  X,
  Building,
  Package,
  FileSearch,
  BarChart3,
  CreditCard,
  Download,
  Bell,
  Boxes,
  HardHat as HardHatIcon,
  Sparkles,
  MessageSquare,
  Activity,
  CheckCircle2,
  Lock,
  HelpCircle,
  Gauge,
  FileText,
  ArrowUpRight,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { Logo } from '../ui/Logo';
import { PermissionGate } from '../guards/PermissionGate';
import { useOrgContext } from '../../features/org/useOrgContext';
import { useListOrgsQuery } from '../../features/org/orgApi';
import { useBillingStatus } from '../../hooks/useBillingStatus';
import { PLAN_DISPLAY_NAMES, type PlanGateKey } from '../../lib/planFeatures';
import type { PermissionKey } from '../../lib/permissions';

interface AppSidebarProps {
  open: boolean;
  onClose: () => void;
}

// ─── Nav item component (leaf) ────────────────────────────────────────────────

const NavItem: React.FC<{
  to: string;
  icon: React.ElementType;
  label: string;
  exact?: boolean;
  indent?: boolean;
  planBadge?: string;
  locked?: boolean;
}> = ({ to, icon: Icon, label, exact, indent, planBadge, locked }) => {
  const location = useLocation();
  const [pathOnly, queryOnly] = to.split('?');
  const pathMatch = exact
    ? location.pathname === pathOnly
    : location.pathname === pathOnly || location.pathname.startsWith(`${pathOnly}/`);
  const isActive = queryOnly
    ? pathMatch && location.search === `?${queryOnly}`
    : pathMatch && (!location.search || !to.includes('?')) && !(pathOnly.endsWith('/ai/chat') && location.search.includes('agent=support'));

  return (
    <Link
      to={to}
      className={cn(
        'group flex items-center gap-2.5 px-3 py-2 text-sm font-medium transition-colors duration-[120ms]',
        indent && 'pl-9',
        isActive
          ? 'bg-[var(--ink)] text-white'
          : locked
            ? 'text-[var(--muted)]/75 hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'
            : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]',
      )}
    >
      <Icon
        className={cn(
          'h-4 w-4 shrink-0',
          isActive ? 'text-white' : 'text-[var(--muted)] group-hover:text-[var(--ink)]',
        )}
        strokeWidth={1.75}
      />
      <span className="truncate">{label}</span>
      {locked && (
        <span
          className={cn(
            'ml-auto inline-flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.12em] px-1.5 py-0.5 border shrink-0',
            isActive
              ? 'border-white/30 text-white/90'
              : 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]',
          )}
          title={`Requires ${planBadge ?? 'paid'} plan`}
        >
          <Lock className="h-2.5 w-2.5" strokeWidth={2} />
          {planBadge ?? 'Pro'}
        </span>
      )}
    </Link>
  );
};

// ─── Nav group component (expandable dropdown) ───────────────────────────────

interface NavGroupItem {
  to: string;
  icon: React.ElementType;
  label: string;
  permission?: PermissionKey;
  planFeature?: PlanGateKey;
  planBadge?: string;
  exact?: boolean;
  section?: string;
}

const NavGroup: React.FC<{
  label: string;
  icon: React.ElementType;
  items: NavGroupItem[];
}> = ({ label, icon: GroupIcon, items }) => {
  const location = useLocation();
  const groupId = React.useId();
  const { isFeatureAvailable } = useBillingStatus();

  const hasActiveChild = items.some((item) => {
    const [pathOnly] = item.to.split('?');
    return item.exact
      ? location.pathname === pathOnly
      : location.pathname === pathOnly || location.pathname.startsWith(`${pathOnly}/`);
  });
  const [expanded, setExpanded] = useState(hasActiveChild);

  useEffect(() => {
    if (hasActiveChild) setExpanded(true);
  }, [hasActiveChild, location.pathname]);

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls={groupId}
        className={cn(
          'w-full group flex items-center gap-2.5 px-3 py-2 text-sm font-medium transition-colors duration-[120ms]',
          hasActiveChild
            ? 'text-[var(--ink)]'
            : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]',
        )}
      >
        <GroupIcon
          className={cn(
            'h-4 w-4 shrink-0',
            hasActiveChild
              ? 'text-[var(--ink)]'
              : 'text-[var(--muted)] group-hover:text-[var(--ink)]',
          )}
          strokeWidth={1.75}
        />
        {label}
        <ChevronDown
          className={cn(
            'ml-auto h-3.5 w-3.5 shrink-0 text-[var(--muted)] transition-transform duration-[120ms]',
            expanded && 'rotate-180',
          )}
          strokeWidth={2}
        />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{
              height: 'auto',
              opacity: 1,
              transition: { duration: 0.14, ease: [0.16, 1, 0.3, 1] as const },
            }}
            exit={{ height: 0, opacity: 0, transition: { duration: 0.1 } }}
            className="overflow-hidden"
          >
            <div id={groupId}>
              {items.map((item, index) => {
                const locked = item.planFeature ? !isFeatureAvailable(item.planFeature) : false;
                const link = item.permission ? (
                  <PermissionGate key={item.to} require={item.permission}>
                    <NavItem
                      to={item.to}
                      icon={item.icon}
                      label={item.label}
                      indent
                      exact={item.exact}
                      locked={locked}
                      planBadge={item.planBadge}
                    />
                  </PermissionGate>
                ) : (
                  <NavItem
                    key={item.to}
                    to={item.to}
                    icon={item.icon}
                    label={item.label}
                    indent
                    exact={item.exact}
                    locked={locked}
                    planBadge={item.planBadge}
                  />
                );
                const showSection = item.section && item.section !== items[index - 1]?.section;
                return (
                  <React.Fragment key={item.to}>
                    {showSection && (
                      <p className="pl-9 pr-3 pt-3 pb-1 font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                        {item.section}
                      </p>
                    )}
                    {link}
                  </React.Fragment>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// ─── Nav content (shared between desktop + mobile) ────────────────────────────

const NavContent: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();

  return (
    <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
      {/* Core workspace — flat at top */}
      <NavItem to={`/org/${orgId}/dashboard`} icon={LayoutDashboard} label="Dashboard" exact />

      <PermissionGate require="project:read">
        <NavItem to={`/org/${orgId}/projects`} icon={FolderKanban} label="Projects" />
      </PermissionGate>

      {/* Operations & Directories */}
      <NavGroup
        label="Operations"
        icon={Boxes}
        items={[
          {
            to: `/org/${orgId}/suppliers`,
            icon: Building,
            label: 'Suppliers',
            permission: 'supplier:read',
            section: 'Catalog',
          },
          {
            to: `/org/${orgId}/subcontractors`,
            icon: HardHatIcon,
            label: 'Subcontractors',
            permission: 'subcontractor:read',
            planFeature: 'subcontractorMgmt',
            planBadge: 'Pro',
          },
          {
            to: `/org/${orgId}/materials`,
            icon: Package,
            label: 'Materials',
            permission: 'material:read',
          },
          {
            to: `/org/${orgId}/tenders`,
            icon: FileSearch,
            label: 'Tenders',
            permission: 'project:read:any',
            section: 'Pre-construction',
          },
        ]}
      />

      {/* AI & Intelligence — clearly separates Support Chat (Trial+) from 5 Specialist Agents (Paid) */}
      <NavGroup
        label="AI & Agents"
        icon={Sparkles}
        items={[
          {
            to: `/org/${orgId}/ai/chat?agent=support`,
            icon: HelpCircle,
            label: 'Support chat',
            permission: 'ai.runs.create',
            section: 'Assistant',
          },
          {
            to: `/org/${orgId}/ai/chat`,
            icon: MessageSquare,
            label: '5 AI Agents',
            permission: 'ai.runs.create',
            planFeature: 'ai.specialistAgents',
            planBadge: 'Starter',
          },
          {
            to: `/org/${orgId}/ai/runs`,
            icon: Activity,
            label: 'Agent runs',
            permission: 'ai.runs.read',
            planFeature: 'ai.specialistAgents',
            planBadge: 'Starter',
            section: 'Monitoring',
          },
          {
            to: `/org/${orgId}/ai/approvals`,
            icon: CheckCircle2,
            label: 'Approvals',
            permission: 'ai.approvals.decide',
            planFeature: 'ai.bindingApprovals',
            planBadge: 'Pro',
          },
          {
            to: `/org/${orgId}/ai/usage`,
            icon: Gauge,
            label: 'AI usage',
            permission: 'ai.usage.read',
          },
        ]}
      />

      {/* Reports */}
      <NavGroup
        label="Reports"
        icon={BarChart3}
        items={[
          {
            to: `/org/${orgId}/reports/portfolio`,
            icon: BarChart3,
            label: 'Portfolio report',
            permission: 'project:read',
            planFeature: 'advancedReporting',
            planBadge: 'Pro',
          },
        ]}
      />

      {/* Administration */}
      <NavGroup
        label="Admin"
        icon={Settings}
        items={[
          {
            to: `/org/${orgId}/members`,
            icon: Users,
            label: 'Members',
            permission: 'member:read',
            section: 'People',
          },
          {
            to: `/org/${orgId}/settings`,
            icon: Settings,
            label: 'General',
            permission: 'settings:read',
            section: 'Workspace',
            exact: true,
          },
          {
            to: `/org/${orgId}/settings/profile`,
            icon: FileText,
            label: 'Org profile',
            permission: 'organization:read',
          },
          {
            to: `/org/${orgId}/settings/notifications`,
            icon: Bell,
            label: 'Notifications',
            permission: 'settings:read',
          },
          {
            to: `/org/${orgId}/settings/billing`,
            icon: CreditCard,
            label: 'Billing & plan',
            permission: 'billing:read',
            section: 'Finance & data',
          },
          {
            to: `/org/${orgId}/settings/exports`,
            icon: Download,
            label: 'Exports',
            permission: 'settings:read',
            planFeature: 'advancedReporting',
            planBadge: 'Pro',
          },
        ]}
      />
    </nav>
  );
};

// ─── Sidebar Plan Footer ──────────────────────────────────────────────────────

const SidebarPlanFooter: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const { canReadBilling, billingState, planId, trialDaysLeft, graceDaysLeft, billing, isLoading } =
    useBillingStatus();

  if (!canReadBilling) {
    return (
      <div className="border-t border-[var(--hairline-2)] px-3 py-3">
        <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
          SiteFlow Workspace
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="border-t border-[var(--hairline-2)] p-2.5">
        <div className="h-14 animate-pulse border border-[var(--hairline-2)] bg-[var(--surface-2)]" />
      </div>
    );
  }

  if (billingState === 'trial') {
    return (
      <div className="border-t border-[var(--hairline-2)] p-2.5">
        <div className="border border-[#bbf7d0] bg-[#f0fdf4] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[#166534] font-semibold">
              Free Trial
            </span>
            <span className="font-mono text-[9px] text-[#166534]">
              {trialDaysLeft}d left
            </span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-[#166534]/90">
            Support chat active. Upgrade to unlock 5 AI agents.
          </p>
          <Link
            to={`/org/${orgId}/settings/billing?plan=starter`}
            className="mt-2 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#166534] font-semibold hover:underline"
          >
            Upgrade plan <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
          </Link>
        </div>
      </div>
    );
  }

  if (billingState === 'trial_grace' || billingState === 'past_due') {
    return (
      <div className="border-t border-[var(--hairline-2)] p-2.5">
        <div className="border border-[#fde68a] bg-[#fffbeb] p-2.5">
          <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[#92400e] font-semibold">
            {billingState === 'trial_grace'
              ? `Grace period · ${graceDaysLeft}d left`
              : 'Payment past due'}
          </p>
          <Link
            to={`/org/${orgId}/settings/billing`}
            className="mt-1.5 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#92400e] font-semibold hover:underline"
          >
            {billingState === 'trial_grace' ? 'Subscribe now' : 'Update payment'}{' '}
            <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
          </Link>
        </div>
      </div>
    );
  }

  if (billingState === 'trial_expired' || billingState === 'canceled') {
    return (
      <div className="border-t border-[var(--hairline-2)] p-2.5">
        <div className="border border-[#fecaca] bg-[#fef2f2] p-2.5">
          <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[#991b1b] font-semibold">
            {billingState === 'trial_expired' ? 'Trial expired' : 'Plan canceled'}
          </p>
          <Link
            to={`/org/${orgId}/settings/billing`}
            className="mt-1.5 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#991b1b] font-semibold hover:underline"
          >
            Reactivate plan <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
          </Link>
        </div>
      </div>
    );
  }

  if (billingState === 'active') {
    const label = billing?.subscription?.planName ?? PLAN_DISPLAY_NAMES[planId];
    return (
      <div className="border-t border-[var(--hairline-2)] p-2.5">
        <Link
          to={`/org/${orgId}/settings/billing`}
          className="flex items-center justify-between border border-[var(--hairline-2)] bg-[var(--paper)] px-2.5 py-2 hover:bg-[var(--surface-2)] transition-colors"
        >
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)]">
              Current plan
            </p>
            <p className="text-xs font-medium text-[var(--ink)]">{label}</p>
          </div>
          {planId === 'starter' && (
            <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--muted)]">
              Upgrade →
            </span>
          )}
        </Link>
      </div>
    );
  }

  return (
    <div className="border-t border-[var(--hairline-2)] p-2.5">
      <div className="border border-[var(--hairline-2)] bg-[var(--paper)] p-2.5">
        <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)]">
          No active plan
        </p>
        <Link
          to={`/org/${orgId}/settings/billing`}
          className="mt-1 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--ink)] hover:underline"
        >
          Start free trial <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
        </Link>
      </div>
    </div>
  );
};

import { useClickOutside } from '../../hooks/useClickOutside';

// ─── Org switcher ──────────────────────────────────────────────────────────────

const OrgSwitcher: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const navigate = useNavigate();
  const { org } = useOrgContext();
  const { planId, isTrial, isExpired } = useBillingStatus();
  const { data } = useListOrgsQuery();
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);
  const containerRef = useClickOutside<HTMLDivElement>(close, open);

  const orgs = data?.organizations ?? [];
  const activePlanLabel = isExpired
    ? 'Expired'
    : isTrial
      ? 'Trial'
      : PLAN_DISPLAY_NAMES[planId];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Switch workspace"
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 border border-[var(--hairline-2)] bg-[var(--paper)] hover:bg-[var(--surface-2)] transition-colors duration-[120ms] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ink)]"
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center bg-[var(--ink)] text-white">
            <Building2 className="h-3.5 w-3.5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 text-left">
            <p className="text-sm font-medium text-[var(--ink)] truncate leading-tight">
              {org?.name ?? 'Loading…'}
            </p>
            <p className="font-mono text-[9px] text-[var(--muted)] truncate leading-tight">
              {org?.slug ? `${org.slug} · ${activePlanLabel}` : activePlanLabel}
            </p>
          </div>
        </div>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-[var(--muted)] transition-transform duration-[120ms]',
            open && 'rotate-180',
          )}
          strokeWidth={2}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="org-switcher-panel"
            initial={{ opacity: 0, y: -4, scaleY: 0.97 }}
            animate={{
              opacity: 1,
              y: 0,
              scaleY: 1,
              transition: { duration: 0.14, ease: [0.16, 1, 0.3, 1] as const },
            }}
            exit={{ opacity: 0, y: -3, transition: { duration: 0.1 } }}
            style={{ originY: 0 }}
            className="absolute left-0 right-0 top-[calc(100%+2px)] z-50 border border-[var(--ink)] bg-[var(--paper)] shadow-none"
          >
            <div className="max-h-48 overflow-y-auto">
              {orgs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    if (o.id !== orgId) navigate(`/org/${o.id}/dashboard`);
                  }}
                  className={cn(
                    'w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--surface-2)] transition-colors duration-[120ms]',
                    o.id === orgId && 'bg-[var(--surface-2)]',
                  )}
                >
                  <div className="flex h-5 w-5 shrink-0 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface)]">
                    <Building2 className="h-3 w-3 text-[var(--muted)]" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--ink)] truncate leading-tight">
                      {o.name}
                    </p>
                    <p className="font-mono text-[9px] text-[var(--muted)] truncate">{o.slug}</p>
                  </div>
                  {o.id === orgId && (
                    <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)]">
                      active
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="border-t border-[var(--hairline-2)]">
              <Link
                to="/onboarding/create-org"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-2)] transition-colors duration-[120ms]"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                Create new workspace
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// ─── Sidebar ───────────────────────────────────────────────────────────────────

export const AppSidebar: React.FC<AppSidebarProps> = ({ open, onClose }) => {
  return (
    <>
      {/* Desktop sidebar */}
      {open && (
        <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-[var(--hairline-2)] bg-[var(--surface)]">
          <div className="flex flex-col h-full">
            <div className="flex h-[56px] shrink-0 items-center justify-between border-b border-[var(--hairline-2)] bg-[var(--paper)] px-3">
              <Link to="/" aria-label="SiteFlow home">
                <Logo size="sm" />
              </Link>
            </div>

            <div className="px-2 py-2 border-b border-[var(--hairline-2)]">
              <OrgSwitcher />
            </div>

            <NavContent />

            <SidebarPlanFooter />
          </div>
        </aside>
      )}

      {/* Mobile drawer overlay */}
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              key="sidebar-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={onClose}
              className="md:hidden fixed inset-0 z-40 bg-[var(--ink)]/40"
            />
            <motion.aside
              key="sidebar-drawer"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] as const }}
              className="md:hidden fixed inset-y-0 left-0 z-50 flex w-60 flex-col border-r border-[var(--hairline-2)] bg-[var(--surface)]"
            >
              <div className="flex h-[56px] shrink-0 items-center justify-between border-b border-[var(--hairline-2)] bg-[var(--paper)] px-3">
                <Logo size="sm" />
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close sidebar"
                  className="p-1 text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
              <div className="px-2 py-2 border-b border-[var(--hairline-2)]">
                <OrgSwitcher />
              </div>
              <NavContent />
              <SidebarPlanFooter />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
};
