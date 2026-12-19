/**
 * NotificationBell — Realtime notification badge + dropdown.
 *
 * SSE connection lives exclusively in AppLayout.tsx (mounted once per tab).
 * This component only reads connectionStatus from Redux to show the live/offline
 * indicator — it does NOT create its own EventSource.
 */
import React, { useState, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Bell, Check, CheckCheck, Wifi, WifiOff } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useSelector } from 'react-redux';
import { cn } from '../../lib/cn';
import {
  useGetUnreadCountQuery,
  useListNotificationsQuery,
  useMarkNotificationReadMutation,
  useMarkAllNotificationsReadMutation,
} from '../../features/notification/notificationApi';
import type { NotificationRecord } from '../../features/notification/notificationApi';
import type { RootState } from '../../app/store';
import { useClickOutside } from '../../hooks/useClickOutside';

// ── Event type → human-readable label ────────────────────────────────────────
function eventLabel(eventType: string): string {
  const map: Record<string, string> = {
    // RFI
    'rfi.submitted': 'RFI submitted',
    'rfi.responded': 'RFI response received',
    'rfi.closed': 'RFI closed',
    RfiOverdue: 'RFI overdue',
    // Submittal
    'submittal.submitted': 'Submittal submitted',
    'submittal.reviewed': 'Submittal reviewed',
    'submittal.closed': 'Submittal closed',
    // Procurement
    'procurement.purchase_order.approved': 'PO approved',
    'procurement.purchase_order.rejected': 'PO rejected',
    'procurement.material_request.approved': 'Material request approved',
    // Project
    'project.created': 'Project created',
    'project.updated': 'Project updated',
    'project.status_changed': 'Project status changed',
    'project.member_added': 'Member added to project',
    'project.member_removed': 'Member removed from project',
    'project.task.overdue': 'Task overdue',
    'project.change_order.effected': 'Change order effected',
    'project.invoice.approved': 'Invoice approved',
    'project.payment.executed': 'Payment executed',
    // AI
    'ai.run.started': 'AI run started',
    'ai.run.completed': 'AI run completed',
    'ai.run.failed': 'AI run failed',
    'ai.approval.requested': 'AI approval needed',
    // Safety / quality / compliance
    'safety.event.reported': 'Safety event reported',
    'quality.inspection.failed': 'Inspection failed',
    'compliance.permit.expiring': 'Permit expiring soon',
    // Documents
    DocumentExpiring: 'Document expiring',
    'document.processing_completed': 'Document processed',
    'document.processing_failed': 'Document processing failed',
    // Billing / platform
    'billing.subscription.status_changed': 'Subscription updated',
    'billing.entitlement.changed': 'Entitlements changed',
    'billing.grace.started': 'Billing grace period started',
    'billing.grace.ended': 'Billing grace period ended',
    'platform.organization.suspended': 'Organization suspended',
    'platform.organization.reactivated': 'Organization reactivated',
  };
  return map[eventType] ?? eventType.replace(/[._]/g, ' ');
}

const PLAN_LABELS: Record<string, string> = {
  trial: 'Free Trial',
  starter: 'Starter',
  professional: 'Professional',
  enterprise: 'Enterprise',
};

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  TRIALING: 'Trial',
  PAST_DUE: 'Payment past due',
  CANCELED: 'Canceled',
  UNPAID: 'Unpaid',
  EXPIRED: 'Expired',
};

function formatPlan(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  return PLAN_LABELS[v.toLowerCase()] ?? v;
}

function formatStatus(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  return STATUS_LABELS[v.toUpperCase()] ?? v;
}

// ── Payload → human-readable subtitle ────────────────────────────────────────
function payloadSummary(payload: Record<string, unknown>, eventType: string): string {
  const keys = [
    'message',      // AI and event-notification workers store descriptions here
    'description',
    'summary',
    'subject',
    'title',
    'name',
    'rfiNumber',
    'invoiceNumber',
    'paymentNumber',
    'changeOrderNumber',
  ];
  for (const k of keys) {
    if (payload[k] && typeof payload[k] === 'string') return payload[k] as string;
  }

  // Fallback formatting for older persisted billing notifications
  if (eventType === 'billing.entitlement.changed') {
    const fromPlan = formatPlan(payload.fromPlanId);
    const toPlan = formatPlan(payload.toPlanId ?? payload.planId);
    if (fromPlan && toPlan && fromPlan !== toPlan) {
      return `Plan changed from ${fromPlan} to ${toPlan}.`;
    }
    if (toPlan) return `Workspace features updated for ${toPlan}.`;
    return 'Your workspace plan features and limits were updated.';
  }

  if (eventType === 'billing.subscription.status_changed') {
    const from = formatStatus(payload.fromStatus);
    const to = formatStatus(payload.status ?? payload.toStatus);
    if (from && to && from !== to) return `Status changed from ${from} to ${to}.`;
    if (to) return `Your subscription is now ${to}.`;
    return 'Your subscription status was updated.';
  }

  if (eventType === 'billing.grace.started') {
    return 'Your trial ended — choose a plan to keep full access.';
  }
  if (eventType === 'billing.grace.ended') {
    return 'Your billing grace period has ended.';
  }

  return '';
}

function getNotificationHref(orgId: string | undefined, notif: NotificationRecord): string | null {
  if (!orgId) return null;
  const p = notif.payload ?? {};
  if (notif.eventType.startsWith('billing.')) {
    return `/org/${orgId}/settings/billing`;
  }
  if (notif.eventType.startsWith('ai.approval')) {
    return `/org/${orgId}/ai/approvals`;
  }
  if (notif.eventType.startsWith('ai.')) {
    return `/org/${orgId}/ai/runs`;
  }
  const projectId = notif.projectId ?? (typeof p.projectId === 'string' ? p.projectId : null);
  if (projectId) {
    if (notif.eventType.startsWith('rfi.') || notif.eventType === 'RfiOverdue') {
      return `/org/${orgId}/projects/${projectId}/rfis`;
    }
    if (notif.eventType.startsWith('submittal.')) {
      return `/org/${orgId}/projects/${projectId}/submittals`;
    }
    return `/org/${orgId}/projects/${projectId}`;
  }
  return null;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

// ── Component ─────────────────────────────────────────────────────────────────

export const NotificationBell: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const closePanel = useCallback(() => setOpen(false), []);
  const panelRef = useClickOutside<HTMLDivElement>(closePanel, open);

  // Read SSE status from Redux — AppLayout.tsx owns the connection.
  const sseStatus = useSelector((s: RootState) => s.sseNotification.connectionStatus);
  const isConnected   = sseStatus === 'connected';
  const isConnecting  = sseStatus === 'connecting';

  const { data: countData } = useGetUnreadCountQuery(
    { orgId: orgId! },
    { skip: !orgId, pollingInterval: 60000 },
  );
  const { data: listData, isLoading } = useListNotificationsQuery(
    { orgId: orgId!, limit: 20 },
    { skip: !orgId || !open },
  );

  const [markRead] = useMarkNotificationReadMutation();
  const [markAllRead, { isLoading: markingAll }] = useMarkAllNotificationsReadMutation();

  const unread    = countData?.unreadCount ?? 0;
  const notifs    = listData?.notifications ?? [];
  const hasUnread = unread > 0;

  const onMarkRead = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await markRead({ orgId: orgId!, notificationId: id })
      .unwrap()
      .catch(() => null);
  };

  const onMarkAll = async () => {
    await markAllRead({ orgId: orgId! })
      .unwrap()
      .catch(() => null);
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={`Notifications${hasUnread ? ` — ${unread} unread` : ''}`}
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 text-[var(--muted)] hover:text-[var(--ink)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ink)]"
      >
        <Bell className="h-5 w-5" strokeWidth={1.75} />
        {/* SSE connection status dot */}
        {isConnected && (
          <span
            className="absolute bottom-1 right-1 h-2 w-2 rounded-full bg-[#166534] border border-[var(--surface)]"
            title="Real-time connected"
          />
        )}
        {isConnecting && (
          <span
            className="absolute bottom-1 right-1 h-2 w-2 rounded-full bg-[#92400e] border border-[var(--surface)] animate-pulse"
            title="Connecting…"
          />
        )}
        {hasUnread && (
          <span className="absolute top-1 right-1 h-4 w-4 rounded-full bg-[#991b1b] border-2 border-[var(--surface)] flex items-center justify-center">
            <span className="font-mono text-[8px] text-white leading-none font-bold">
              {unread > 9 ? '9+' : unread}
            </span>
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="notif-panel"
            initial={{ opacity: 0, y: -6, scaleY: 0.96 }}
            animate={{
              opacity: 1,
              y: 0,
              scaleY: 1,
              transition: { duration: 0.14, ease: [0.16, 1, 0.3, 1] as const },
            }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
            style={{ originY: 0 }}
            className="absolute right-0 top-[calc(100%+6px)] z-50 w-80 border border-[var(--ink)] bg-[var(--paper)] shadow-none"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--hairline-2)]">
              <div className="flex items-center gap-2">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Notifications{hasUnread ? ` · ${unread} unread` : ''}
                </p>
                {/* Connection status chip */}
                <span
                  className={cn(
                    'inline-flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.1em] px-1.5 py-0.5 border',
                    isConnected
                      ? 'border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]'
                      : isConnecting
                        ? 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
                        : 'border-[#fecaca] bg-[#fef2f2] text-[#991b1b]',
                  )}
                >
                  {isConnected && <Wifi className="h-2.5 w-2.5" strokeWidth={2} />}
                  {!isConnected && !isConnecting && (
                    <WifiOff className="h-2.5 w-2.5" strokeWidth={2} />
                  )}
                  {isConnecting && '…'}
                  {isConnected ? 'live' : isConnecting ? 'connecting' : 'polling'}
                </span>
              </div>
              {hasUnread && (
                <button
                  type="button"
                  onClick={onMarkAll}
                  disabled={markingAll}
                  className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--muted)] hover:text-[var(--ink)] transition-colors disabled:opacity-50"
                >
                  <CheckCheck className="h-3 w-3" strokeWidth={2} />
                  Mark all read
                </button>
              )}
            </div>

            {/* List */}
            <div className="max-h-[400px] overflow-y-auto">
              {isLoading ? (
                [1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-14 animate-pulse border-b border-[var(--hairline-2)] bg-[var(--surface-2)]"
                  />
                ))
              ) : notifs.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <Bell className="h-8 w-8 text-[var(--muted)] mb-2" strokeWidth={1.5} />
                  <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                    No notifications
                  </p>
                </div>
              ) : (
                notifs.map((n) => (
                  <NotifRow
                    key={n.id}
                    notif={n}
                    href={getNotificationHref(orgId, n)}
                    onNavigate={(href) => {
                      if (n.readAt === null) {
                        markRead({ orgId: orgId!, notificationId: n.id }).catch(() => null);
                      }
                      setOpen(false);
                      navigate(href);
                    }}
                    onMarkRead={onMarkRead}
                  />
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// ── Row ───────────────────────────────────────────────────────────────────────

const NotifRow: React.FC<{
  notif: NotificationRecord;
  href: string | null;
  onNavigate: (href: string) => void;
  onMarkRead: (id: string, e: React.MouseEvent) => void;
}> = ({ notif, href, onNavigate, onMarkRead }) => {
  const isUnread = notif.readAt === null;
  const summary  = payloadSummary(notif.payload ?? {}, notif.eventType);

  return (
    <div
      onClick={href ? () => onNavigate(href) : undefined}
      className={cn(
        'flex items-start gap-3 px-4 py-3 border-b border-[var(--hairline-2)] last:border-b-0 transition-colors',
        isUnread ? 'bg-[var(--surface)]' : 'bg-[var(--paper)]',
        href && 'cursor-pointer hover:bg-[var(--surface-2)]',
      )}
    >
      {/* Unread dot */}
      <span
        className={cn(
          'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
          isUnread ? 'bg-[var(--ink)]' : 'bg-transparent',
        )}
      />

      <div className="flex-1 min-w-0">
        <p className={cn('text-sm truncate', isUnread ? 'font-medium' : '')}>
          {eventLabel(notif.eventType)}
        </p>
        {summary && (
          <p className="text-xs text-[var(--muted)] leading-snug line-clamp-2 mt-0.5">{summary}</p>
        )}
        <p className="font-mono text-[9px] text-[var(--muted)] mt-1">
          {relativeTime(notif.deliveredAt ?? notif.createdAt)}
        </p>
      </div>

      {isUnread && (
        <button
          type="button"
          onClick={(e) => onMarkRead(notif.id, e)}
          title="Mark as read"
          className="mt-1 p-0.5 text-[var(--muted)] hover:text-[var(--ink)] transition-colors shrink-0"
        >
          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
};
