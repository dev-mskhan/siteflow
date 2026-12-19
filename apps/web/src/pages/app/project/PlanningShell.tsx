/**
 * PlanningShell — sub-nav tabs for Planning routes under /org/:orgId/projects/:projectId/*
 */
import React from 'react';
import { NavLink, Outlet, useParams } from 'react-router-dom';
import { cn } from '../../../lib/cn';

const Tab: React.FC<{ to: string; label: string }> = ({ to, label }) => (
  <NavLink
    to={to}
    className={({ isActive }) =>
      cn(
        'px-4 py-2 font-mono text-[10px] uppercase tracking-[0.12em] border-b-2 transition-colors whitespace-nowrap',
        isActive
          ? 'border-[var(--ink)] text-[var(--ink)]'
          : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]',
      )
    }
  >
    {label}
  </NavLink>
);

export const PlanningShell: React.FC = () => {
  const { orgId, projectId } = useParams<{ orgId: string; projectId: string }>();
  const base = `/org/${orgId}/projects/${projectId}`;

  return (
    <div className="flex flex-col min-h-0">
      <div className="border-b border-[var(--hairline-2)] bg-[var(--surface-2)] px-6 sm:px-8">
        <nav className="flex overflow-x-auto gap-0 -mb-px">
          <Tab to={`${base}/phases`}           label="Phases" />
          <Tab to={`${base}/tasks`}            label="Tasks" />
          <Tab to={`${base}/baselines`}        label="Baselines" />
          <Tab to={`${base}/calendar`}         label="Calendar" />
          <Tab to={`${base}/schedule-history`} label="Schedule history" />
          <Tab to={`${base}/cost-codes`}       label="Cost codes" />
          <Tab to={`${base}/budget`}           label="Budget" />
        </nav>
      </div>
      <div className="flex-1 overflow-auto">
        <Outlet />
      </div>
    </div>
  );
};
