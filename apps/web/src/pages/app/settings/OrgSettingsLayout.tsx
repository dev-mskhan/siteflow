import React from 'react';
import { NavLink, Outlet, useParams } from 'react-router-dom';
import { PermissionGate } from '../../../components/guards/PermissionGate';
import { cn } from '../../../lib/cn';
import type { PermissionKey } from '../../../lib/permissions';

interface SettingsTab {
  to: string;
  label: string;
  end?: boolean;
  permission: PermissionKey;
}

export const OrgSettingsLayout: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const base = `/org/${orgId}/settings`;

  const tabs: SettingsTab[] = [
    { to: base, label: 'General', end: true, permission: 'settings:read' },
    { to: `${base}/profile`, label: 'Profile', permission: 'organization:read' },
    { to: `${base}/sequences`, label: 'Sequences', permission: 'settings:read' },
    { to: `${base}/notifications`, label: 'Notifications', permission: 'settings:read' },
    { to: `${base}/billing`, label: 'Billing', permission: 'billing:read' },
    { to: `${base}/exports`, label: 'Exports', permission: 'settings:read' },
    { to: `${base}/audit`, label: 'Audit log', permission: 'audit:read' },
  ];

  return (
    <div className="p-6 sm:p-8">
      <div className="mb-5">
        <h1 className="text-xl font-medium tracking-[-0.03em]">Settings</h1>
        <p className="mt-0.5 text-sm text-[var(--muted)]">
          Manage your organization configuration, billing, and security.
        </p>
      </div>

      <nav
        aria-label="Organization settings sections"
        className="-mx-6 sm:-mx-8 mb-8 border-y border-[var(--hairline-2)] bg-[var(--paper)] px-6 sm:px-8 overflow-x-auto"
      >
        <div className="flex items-center gap-1 min-w-max">
          {tabs.map((tab) => (
            <PermissionGate key={tab.to} require={tab.permission}>
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  cn(
                    'relative whitespace-nowrap px-3.5 py-2.5 text-xs font-medium transition-colors border-b-2 -mb-[1px]',
                    isActive
                      ? 'border-[var(--ink)] text-[var(--ink)]'
                      : 'border-transparent text-[var(--muted)] hover:text-[var(--ink)]',
                  )
                }
              >
                {tab.label}
              </NavLink>
            </PermissionGate>
          ))}
        </div>
      </nav>
      <Outlet />
    </div>
  );
};
