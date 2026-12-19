/**
 * AuditLogPage — /org/:orgId/settings/audit
 * GET /organizations/:orgId/audit-logs?limit=50&offset=0
 * Permission: audit:read
 */
import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useListAuditLogsQuery,
  formatAuditAction,
  formatAuditActor,
  formatAuditDetails,
  getAuditCategory,
  type AuditCategory,
  type AuditLogDTO,
} from '../../../features/org/auditApi';

const LIMIT = 50;

const CATEGORY_TABS: Array<{ id: AuditCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'team', label: 'Team' },
  { id: 'billing', label: 'Billing' },
  { id: 'settings', label: 'Settings' },
  { id: 'security', label: 'Security' },
];

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}

const ActionBadge: React.FC<{ action: string }> = ({ action }) => {
  const isError = action.includes('denied') || action.includes('failed');
  return (
    <span className={`inline-block w-fit font-mono text-[9px] uppercase tracking-[0.12em] border px-1.5 py-0.5 ${
      isError
        ? 'border-[#fecaca] bg-[#fef2f2] text-[#991b1b]'
        : 'border-[var(--hairline-2)] bg-[var(--surface-2)] text-[var(--muted)]'
    }`}>
      {formatAuditAction(action)}
    </span>
  );
};

export const AuditLogPage: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState<AuditCategory>('all');

  const { data, isLoading, isFetching } = useListAuditLogsQuery({
    orgId: orgId!,
    limit: LIMIT,
    offset,
  });

  const logs = data?.logs ?? [];
  const filteredLogs = category === 'all' ? logs : logs.filter((l) => getAuditCategory(l.action) === category);
  const hasNext = logs.length === LIMIT;
  const hasPrev = offset > 0;

  return (
    <div className="max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <p className="text-sm text-[var(--muted)]">
          A tamper-evident record of all significant actions in this workspace.
        </p>

        <div className="flex border border-[var(--hairline-2)]">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`px-3 py-1 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${
                category === tab.id
                  ? 'bg-[var(--ink)] text-white'
                  : 'text-[var(--muted)] hover:bg-[var(--surface-2)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="border border-[var(--hairline-2)]">
        {/* Table header */}
        <div className="grid grid-cols-[140px_140px_1.1fr_1.2fr_90px] gap-3 border-b border-[var(--hairline-2)] bg-[var(--surface-2)] px-4 py-2">
          {['Time', 'Actor', 'Action', 'Details', 'IP'].map((h) => (
            <p key={h} className="font-mono text-[9px] uppercase tracking-[0.16em] text-[var(--muted)]">{h}</p>
          ))}
        </div>

        {isLoading || isFetching ? (
          <div className="space-y-0">
            {[1,2,3,4,5].map((i) => (
              <div key={i} className="h-12 animate-pulse bg-[var(--surface-2)] border-b border-[var(--hairline-2)]" />
            ))}
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-[var(--muted)]">No audit records found.</div>
        ) : (
          filteredLogs.map((log: AuditLogDTO) => (
            <div key={log.id} className="grid grid-cols-[140px_140px_1.1fr_1.2fr_90px] gap-3 items-center border-b border-[var(--hairline-2)] last:border-b-0 px-4 py-3">
              <p className="font-mono text-[10px] text-[var(--muted)]">{formatDateTime(log.createdAt)}</p>
              <p className="text-xs text-[var(--ink)] truncate" title={log.actorEmail ?? undefined}>
                {formatAuditActor(log)}
              </p>
              <ActionBadge action={log.action} />
              <p className="text-xs text-[var(--muted)] truncate" title={formatAuditDetails(log)}>
                {formatAuditDetails(log)}
              </p>
              <p className="font-mono text-[10px] text-[var(--muted)] truncate">{log.ipAddress ?? '—'}</p>
            </div>
          ))
        )}
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between pt-4">
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--muted)]">
          Showing {offset + 1}–{offset + logs.length}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!hasPrev || isFetching}
            onClick={() => setOffset((o) => Math.max(0, o - LIMIT))}
            className="p-1.5 border border-[var(--hairline-2)] text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2} />
          </button>
          <button
            type="button"
            disabled={!hasNext || isFetching}
            onClick={() => setOffset((o) => o + LIMIT)}
            className="p-1.5 border border-[var(--hairline-2)] text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
};
