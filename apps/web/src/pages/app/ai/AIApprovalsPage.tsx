import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
} from 'lucide-react';
import {
  useListApprovalsQuery,
  useApproveActionMutation,
  useRejectActionMutation,
  type AIApproval,
} from '../../../features/ai/aiApi';
import { useAuth } from '../../../features/auth/useAuth';
import { PlanGate } from '../../../components/guards/PlanGate';
import { useToast } from '../../../components/ui/Toast';
import { toastErrorMessage } from '../../../lib/authErrors';
import { AIHeaderNav } from '../../../components/ai/AIHeaderNav';

const AGENT_LABELS: Record<string, string> = {
  'cost-financial': 'Cost & Finance',
  procurement: 'Procurement',
  compliance: 'Safety & Compliance',
  'estimating-boq': 'Estimating & BOQ',
  reports: 'Reports',
  coordinator: 'Coordinator',
  support: 'Support Chat',
};

function humanizeIdentifier(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function timeUntil(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms < 0) return 'Expired';
  const hours = Math.floor(ms / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  return `${hours}h ${mins}m left`;
}

function extractPreviewFields(proposal: Record<string, unknown>): Array<{ label: string; value: string }> {
  const skipKeys = new Set(['tool', 'projectId', 'organizationId', 'runId']);
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rows: Array<{ label: string; value: string }> = [];

  for (const [k, v] of Object.entries(proposal)) {
    if (skipKeys.has(k) || v === null || v === undefined || v === '') continue;
    if (typeof v === 'string' && uuidRegex.test(v)) continue;
    const displayVal =
      typeof v === 'object' ? JSON.stringify(v) : String(v);
    rows.push({ label: humanizeIdentifier(k), value: displayVal });
  }
  return rows;
}

export const AIApprovalsPage: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const { user } = useAuth();
  const [rejectNotes, setRejectNotes] = useState<Record<string, string>>({});
  const [expandedPayload, setExpandedPayload] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const { error: toastErr, success: toastOk } = useToast();

  const {
    data: approvals,
    isLoading,
    refetch,
  } = useListApprovalsQuery(
    { orgId: orgId!, limit: 50 },
    { skip: !orgId, pollingInterval: 5000 },
  );

  const [approveAction] = useApproveActionMutation();
  const [rejectAction] = useRejectActionMutation();

  const pendingApprovals = (approvals ?? []).filter((a) => a.status === 'PENDING');
  const historyApprovals = (approvals ?? []).filter((a) => a.status !== 'PENDING').slice(0, 15);

  const handleApprove = async (approval: AIApproval) => {
    setBusyId(approval.id);
    try {
      await approveAction({ orgId: orgId!, approvalId: approval.id }).unwrap();
      toastOk('Action approved', 'The AI agent has been resumed with your sign-off.');
      refetch();
    } catch (err) {
      toastErr('Approval failed', toastErrorMessage(err as never));
    }
    setBusyId(null);
  };

  const handleReject = async (approval: AIApproval) => {
    const note = (rejectNotes[approval.id] ?? '').trim();
    if (!note) return;
    setBusyId(approval.id);
    try {
      await rejectAction({ orgId: orgId!, approvalId: approval.id, note }).unwrap();
      toastOk('Action rejected', 'The AI agent action was declined.');
      setRejectNotes((prev) => ({ ...prev, [approval.id]: '' }));
      refetch();
    } catch (err) {
      toastErr('Rejection failed', toastErrorMessage(err as never));
    }
    setBusyId(null);
  };

  return (
    <PlanGate require="ai.bindingApprovals">
      <div className="p-6 sm:p-8 max-w-5xl">
        <AIHeaderNav />
        {/* Header */}
        <div className="border-b border-[var(--hairline-2)] pb-6">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
            AI & Agents · Governance
          </p>
          <h1 className="mt-2 text-2xl font-medium tracking-[-0.03em] text-[var(--ink)]">
            Action Approvals
          </h1>
          <p className="mt-2 text-sm text-[var(--muted)]">
            High-impact AI actions pause here for human sign-off before anything is created or sent.
          </p>
        </div>

        {/* Pending approvals */}
        <div className="mt-8">
          <p className="mb-4 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Pending — {pendingApprovals.length}
          </p>

          {isLoading ? (
            <div className="border border-[var(--hairline-2)] bg-[var(--paper)] p-12 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-[var(--muted)]" strokeWidth={1.8} />
            </div>
          ) : pendingApprovals.length > 0 ? (
            <div className="space-y-4">
              {pendingApprovals.map((approval) => {
                const actionTitle = humanizeIdentifier(
                  approval.approvedToolName ?? approval.proposalType,
                );
                const agentLabel = AGENT_LABELS[approval.agent ?? ''] ?? approval.agent ?? 'AI Agent';
                const question =
                  typeof approval.runInputSnapshot?.question === 'string'
                    ? approval.runInputSnapshot.question
                    : null;
                const previewFields = extractPreviewFields(approval.proposal ?? {});
                const isSelfCreated = Boolean(
                  user?.id && approval.runCreatedBy && user.id === approval.runCreatedBy,
                );
                const isBusy = busyId === approval.id;
                const rejectNote = rejectNotes[approval.id] ?? '';
                const isExpanded = Boolean(expandedPayload[approval.id]);

                return (
                  <div
                    key={approval.id}
                    data-testid={`approval-card-${approval.id}`}
                    className="border border-[var(--hairline-2)] bg-[var(--paper)] p-5"
                  >
                    {/* Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <AlertCircle className="h-4 w-4 text-[#92400e]" strokeWidth={1.8} />
                          <span className="text-base font-medium text-[var(--ink)]">
                            {actionTitle}
                          </span>
                          <span className="border border-[#fde68a] bg-[#fffbeb] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#92400e]">
                            Binding Action
                          </span>
                          <span className="border border-[var(--hairline-2)] bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)]">
                            {agentLabel}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-[var(--muted)]">
                          {approval.projectName
                            ? `Project: ${approval.projectName}${approval.projectNumber ? ` (${approval.projectNumber})` : ''}`
                            : 'Organization-level action'}
                        </p>
                      </div>

                      <div className="flex items-center gap-3 font-mono text-[10px] text-[var(--muted)]">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" strokeWidth={1.8} />
                          {timeUntil(approval.expiresAt)}
                        </span>
                        <span>{formatTime(approval.createdAt)}</span>
                      </div>
                    </div>

                    {/* Context & Action Preview */}
                    {question && (
                      <div className="mt-3 border-l-2 border-[var(--hairline-2)] pl-3 text-xs text-[var(--muted)]">
                        Requested from prompt: &ldquo;{question}&rdquo;
                      </div>
                    )}

                    {previewFields.length > 0 && (
                      <div className="mt-4 grid gap-2 border border-[var(--hairline)] bg-[var(--surface)] p-3.5 sm:grid-cols-2">
                        {previewFields.map((field) => (
                          <div key={field.label}>
                            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                              {field.label}
                            </p>
                            <p className="mt-0.5 text-sm font-medium text-[var(--ink)]">
                              {field.value}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Collapsible Technical Payload */}
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPayload((prev) => ({ ...prev, [approval.id]: !isExpanded }))
                        }
                        className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--muted)] hover:text-[var(--ink)]"
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                        Inspect technical payload
                      </button>
                      {isExpanded && (
                        <pre className="mt-2 overflow-x-auto border border-[var(--hairline)] bg-[var(--surface)] p-3 font-mono text-[11px] text-[var(--ink)]">
                          {JSON.stringify(approval.proposal, null, 2)}
                        </pre>
                      )}
                    </div>

                    {/* Four-eyes notice if creator === current user */}
                    {isSelfCreated && (
                      <div className="mt-3 flex items-center gap-2 border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-xs text-[#92400e]">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                        <span>
                          Four-eyes policy: You initiated this AI request, so another team member must approve it. You can still reject it.
                        </span>
                      </div>
                    )}

                    {/* Decision Controls */}
                    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--hairline)] pt-4">
                      <button
                        type="button"
                        onClick={() => handleApprove(approval)}
                        disabled={isBusy || isSelfCreated}
                        className="flex items-center gap-1.5 border border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:border-[#166534] hover:bg-[#f0fdf4] hover:text-[#166534] disabled:opacity-40"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReject(approval)}
                        disabled={isBusy || !rejectNote.trim()}
                        className="flex items-center gap-1.5 border border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:border-[#991b1b] hover:bg-[#fef2f2] hover:text-[#991b1b] disabled:opacity-40"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                        Reject
                      </button>
                      <input
                        type="text"
                        value={rejectNote}
                        onChange={(e) =>
                          setRejectNotes((prev) => ({ ...prev, [approval.id]: e.target.value }))
                        }
                        placeholder="Reason for rejection (required to reject)"
                        className="min-w-[220px] flex-1 border border-[var(--hairline-2)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--ink)] focus:outline-none"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="border border-[var(--hairline-2)] bg-[var(--paper)] p-12 text-center">
              <CheckCircle2 className="mx-auto h-5 w-5 text-[#166534]" strokeWidth={1.6} />
              <p className="mt-3 text-sm text-[var(--muted)]">
                No pending approvals. The AI is not waiting for any action.
              </p>
            </div>
          )}
        </div>

        {/* Decision History */}
        {historyApprovals.length > 0 && (
          <div className="mt-12">
            <p className="mb-4 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
              Decision history
            </p>
            <div className="overflow-x-auto border border-[var(--hairline-2)]">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-[var(--hairline-2)] bg-[var(--surface-2)]">
                    <th className="px-4 py-3 text-left font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
                      Action
                    </th>
                    <th className="px-4 py-3 text-left font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
                      Agent
                    </th>
                    <th className="px-4 py-3 text-left font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
                      Decision
                    </th>
                    <th className="px-4 py-3 text-left font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
                      Note
                    </th>
                    <th className="px-4 py-3 text-left font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
                      Decided
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {historyApprovals.map((item) => (
                    <tr key={item.id} className="border-b border-[var(--hairline)]">
                      <td className="px-4 py-3 text-sm font-medium text-[var(--ink)]">
                        {humanizeIdentifier(item.approvedToolName ?? item.proposalType)}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--muted)]">
                        {AGENT_LABELS[item.agent ?? ''] ?? item.agent ?? '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 text-sm ${
                            item.status === 'APPROVED'
                              ? 'text-[#166534]'
                              : item.status === 'REJECTED'
                                ? 'text-[#991b1b]'
                                : 'text-[var(--muted)]'
                          }`}
                        >
                          {item.status === 'APPROVED' && <CheckCircle2 className="h-3.5 w-3.5" />}
                          {item.status === 'REJECTED' && <XCircle className="h-3.5 w-3.5" />}
                          {humanizeIdentifier(item.status.toLowerCase())}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--muted)]">
                        {item.decisionNote || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--muted)]">
                        {formatTime(item.decidedAt ?? item.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </PlanGate>
  );
};
