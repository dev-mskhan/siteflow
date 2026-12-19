/**
 * ProjectShell — /org/:orgId/projects/:projectId
 * Loads the project into Redux, renders the sub-nav, and provides Outlet.
 * Sub-nav tabs: Overview | Phases | Cost Codes | Budget | Team | Settings
 */
import React, { useEffect } from 'react';
import { Link, Outlet, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  ClipboardList,
  FileText,
  FolderKanban,
  HardHat,
  LayoutGrid,
  Loader2,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Sparkles,
} from 'lucide-react';
import { cn } from '../../../lib/cn';
import { useGetProjectQuery, useGetMyProjectContextQuery } from '../../../features/project/projectApi';
import { useAppDispatch } from '../../../app/store';
import {
  projectLoaded,
  projectPermissionsLoaded,
  projectLoadingStarted,
  projectCleared,
} from '../../../features/project/projectSlice';
import { ProjectStatusBadge } from '../../../components/project/ProjectStatusBadge';
import { useActiveProject } from '../../../features/project/useActiveProject';
import { SectionNavDropdown } from '../../../components/ui/SectionNavDropdown';

export const ProjectShell: React.FC = () => {
  const { orgId, projectId } = useParams<{ orgId: string; projectId: string }>();
  const location = useLocation();
  const dispatch = useAppDispatch();
  const { activeProject } = useActiveProject();

  const { data, isLoading, isError, refetch } = useGetProjectQuery(
    { orgId: orgId!, projectId: projectId! },
    { skip: !orgId || !projectId },
  );
  const { data: meData } = useGetMyProjectContextQuery(
    { orgId: orgId!, projectId: projectId! },
    { skip: !orgId || !projectId },
  );

  useEffect(() => {
    dispatch(projectLoadingStarted());
    return () => {
      dispatch(projectCleared());
    };
  }, [projectId, dispatch]);

  // Load from live API response
  useEffect(() => {
    if (data) {
      dispatch(projectLoaded({ project: data.project, version: data._version }));
    }
  }, [data, dispatch]);

  useEffect(() => {
    if (meData) {
      dispatch(
        projectPermissionsLoaded({
          permissions: meData.permissions,
          membership: meData.membership,
        }),
      );
    }
  }, [meData, dispatch]);

  const base = `/org/${orgId}/projects/${projectId}`;

  if (isError) {
    return (
      <div
        role="alert"
        className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
      >
        <p className="text-sm text-[var(--muted)]">
          This project could not be loaded. Check your organization access and try again.
        </p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="inline-flex items-center gap-2 text-sm font-medium text-[var(--ink)] hover:opacity-70"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  if (isLoading || !activeProject) {
    return (
      <div className="flex flex-1 items-center justify-center min-h-[calc(100dvh-112px)]">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--muted)]" strokeWidth={1.5} />
      </div>
    );
  }

  const relPath = location.pathname.slice(base.length).replace(/^\/+/, '');
  const moduleTabs = [
    {
      label: 'Overview',
      to: base,
      icon: LayoutGrid,
      active: relPath === '',
    },
    {
      label: 'Planning',
      to: `${base}/phases`,
      icon: FolderKanban,
      active: ['phases', 'tasks', 'baselines', 'calendar', 'schedule-history', 'cost-codes', 'budget'].some(
        (p) => relPath === p || relPath.startsWith(`${p}/`),
      ),
    },
    {
      label: 'Field ops',
      to: `${base}/team`,
      icon: HardHat,
      active: ['team', 'field-logs', 'issues', 'subcontractors', 'safety', 'quality', 'rfis', 'submittals'].some(
        (p) => relPath === p || relPath.startsWith(`${p}/`),
      ),
    },
    {
      label: 'Pre-construction',
      to: `${base}/preconstruction`,
      icon: ClipboardList,
      active: relPath === 'preconstruction' || relPath.startsWith('preconstruction/'),
    },
    {
      label: 'Procurement',
      to: `${base}/procurement`,
      icon: ShoppingCart,
      active:
        relPath === 'procurement' ||
        relPath.startsWith('procurement/') ||
        relPath === 'inventory' ||
        relPath.startsWith('inventory/'),
    },
    {
      label: 'Commercial',
      to: `${base}/commercial`,
      icon: Receipt,
      active: relPath === 'commercial' || relPath.startsWith('commercial/'),
    },
    {
      label: 'Records',
      to: `${base}/documents`,
      icon: FileText,
      active: ['documents', 'compliance', 'audit', 'settings'].some(
        (p) => relPath === p || relPath.startsWith(`${p}/`),
      ),
    },
    {
      label: 'Reports',
      to: `${base}/reports`,
      icon: BarChart3,
      active: relPath === 'reports' || relPath.startsWith('reports/'),
    },
    {
      label: 'AI Assistant',
      to: `${base}/ai`,
      icon: Sparkles,
      active: relPath === 'ai' || relPath.startsWith('ai/'),
    },
  ];

  return (
    <div className="flex flex-col min-h-0">
      {/* Project header */}
      <div className="border-b border-[var(--hairline-2)] bg-[var(--paper)] px-6 sm:px-8 pt-5 pb-0">
        <div className="mb-2">
          <Link
            to={`/org/${orgId}/projects`}
            className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors"
          >
            <ArrowLeft className="h-3 w-3" strokeWidth={2} /> All projects
          </Link>
        </div>
        <div className="flex items-start gap-3 mb-4">
          <div>
            <div className="flex items-center gap-2.5 mb-1">
              <ProjectStatusBadge status={activeProject.status} />
              <span className="font-mono text-[10px] text-[var(--muted)]">
                {activeProject.projectNumber}
              </span>
              {activeProject.projectType && (
                <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)] border border-[var(--hairline-2)] px-1.5 py-0.5">
                  {activeProject.projectType}
                </span>
              )}
            </div>
            <h1 className="text-xl font-medium tracking-[-0.03em]">{activeProject.name}</h1>
          </div>
        </div>

        {/* Tier-1 horizontal module bar (desktop/tablet) */}
        <nav
          aria-label="Project modules"
          className="hidden md:flex items-center gap-1 overflow-x-auto -mb-px"
        >
          {moduleTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <Link
                key={tab.label}
                to={tab.to}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap transition-colors',
                  tab.active
                    ? 'border-[var(--ink)] text-[var(--ink)]'
                    : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--hairline-2)]',
                )}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Mobile section dropdown */}
      <div className="md:hidden">
        <SectionNavDropdown
          fallbackTo={base}
          fallbackLabel="Overview"
          groups={[
          {
            label: 'Planning',
            items: [
              { to: `${base}/phases`, label: 'Phases' },
              { to: `${base}/tasks`, label: 'Tasks' },
              { to: `${base}/baselines`, label: 'Baselines' },
              { to: `${base}/calendar`, label: 'Calendar' },
              { to: `${base}/schedule-history`, label: 'Schedule history' },
              { to: `${base}/cost-codes`, label: 'Cost codes' },
              { to: `${base}/budget`, label: 'Budget' },
            ],
          },
          {
            label: 'Field operations',
            items: [
              { to: `${base}/team`, label: 'Team' },
              { to: `${base}/field-logs`, label: 'Field logs' },
              { to: `${base}/issues`, label: 'Issues' },
              { to: `${base}/subcontractors`, label: 'Subcontractors' },
              { to: `${base}/safety`, label: 'Safety' },
              { to: `${base}/quality`, label: 'Quality' },
              { to: `${base}/rfis`, label: 'RFIs' },
              { to: `${base}/submittals`, label: 'Submittals' },
            ],
          },
          {
            label: 'Commercial',
            items: [
              { to: `${base}/commercial/change-orders`, label: 'Change orders' },
              { to: `${base}/commercial/sov`, label: 'Schedule of values' },
              { to: `${base}/commercial/payment-applications`, label: 'Payment applications' },
              { to: `${base}/commercial/invoices`, label: 'Invoices' },
              { to: `${base}/commercial/payments`, label: 'Payments' },
              { to: `${base}/commercial/retainage`, label: 'Retainage' },
              { to: `${base}/commercial/cost-transactions`, label: 'Cost transactions' },
              { to: `${base}/commercial/commercial-summary`, label: 'Commercial summary' },
              { to: `${base}/commercial/financial-summary`, label: 'Financial summary' },
            ],
          },
          {
            label: 'Pre-construction',
            items: [
              { to: `${base}/preconstruction/proposals`, label: 'Proposals' },
              { to: `${base}/preconstruction/estimates`, label: 'Estimates' },
              { to: `${base}/preconstruction/boq`, label: 'Bill of quantities' },
              { to: `${base}/preconstruction/takeoffs`, label: 'Takeoffs' },
              { to: `${base}/preconstruction/pricing`, label: 'Pricing' },
            ],
          },
          {
            label: 'Procurement',
            items: [
              { to: `${base}/procurement/requests`, label: 'Material requests' },
              { to: `${base}/procurement/quotes`, label: 'Quotes' },
              { to: `${base}/procurement/orders`, label: 'Purchase orders' },
              { to: `${base}/procurement/approvals`, label: 'Approvals' },
              { to: `${base}/procurement/deliveries`, label: 'Deliveries' },
              { to: `${base}/procurement/committed`, label: 'Committed costs' },
              { to: `${base}/inventory`, label: 'Inventory' },
            ],
          },
          {
            label: 'Records & controls',
            items: [
              { to: `${base}/documents`, label: 'Documents' },
              { to: `${base}/compliance`, label: 'Compliance' },
              { to: `${base}/audit`, label: 'Audit' },
              { to: `${base}/settings`, label: 'Settings' },
            ],
          },
          {
            label: 'AI Assistant',
            items: [{ to: `${base}/ai`, label: 'Chat' }],
          },
          {
            label: 'Reports',
            items: [
              { to: `${base}/reports/health`, label: 'Project health' },
              { to: `${base}/reports/schedule`, label: 'Schedule' },
              { to: `${base}/reports/cost`, label: 'Cost' },
              { to: `${base}/reports/procurement`, label: 'Procurement' },
              { to: `${base}/reports/subcontractor`, label: 'Subcontractors' },
              { to: `${base}/reports/executive`, label: 'Executive' },
            ],
          },
        ]}
        />
      </div>

      {/* Page content */}
      <div className="flex-1 overflow-auto">
        <Outlet />
      </div>
    </div>
  );
};
