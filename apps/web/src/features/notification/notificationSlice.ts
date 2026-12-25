/**
 * notificationSlice — Redux slice for SSE/realtime connection state.
 *
 * Tracks:
 *   - connectionStatus: 'idle' | 'connecting' | 'connected' | 'disconnected'
 *   - lastEventAt: ISO timestamp of the most recent SSE event received
 *   - recentEventIds: Set of event IDs seen in the last 5 minutes (dedup)
 *   - lastToastAt: ISO timestamp of the last toast shown (throttle toasts)
 *
 * This is NOT the notification data itself — that lives in RTK Query cache
 * (notificationApi). This slice is purely for connection lifecycle + dedup.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type SSEConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';

export interface SSEEventPayload {
  type: string;
  organizationId?: string;
  projectId?: string;
  [key: string]: unknown;
}

interface NotificationState {
  connectionStatus: SSEConnectionStatus;
  lastEventAt: string | null;
  recentEventIds: string[];
  lastToastAt: string | null;
}

const initialState: NotificationState = {
  connectionStatus: 'idle',
  lastEventAt: null,
  recentEventIds: [],
  lastToastAt: null,
};

const DEDUP_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_RECENT_IDS = 100;
const TOAST_THROTTLE_MS = 3000; // Don't toast more than once per 3s

export const notificationSlice = createSlice({
  name: 'sseNotification',
  initialState,
  reducers: {
    connectionStatusChanged(state, action: PayloadAction<SSEConnectionStatus>) {
      state.connectionStatus = action.payload;
    },

    sseEventReceived(state, action: PayloadAction<SSEEventPayload>) {
      const now = Date.now();
      const event = action.payload;

      // Generate a dedup key from the event payload
      // Use combination of type + any ID fields present
      const dedupKey = [
        event.type,
        event.rfiId,
        event.submittalId,
        event.subscriptionId,
        event.projectId,
        event.outboxEventId,
        (event as Record<string, unknown>).id,
      ].filter(Boolean).join(':');

      // Prune old entries outside the dedup window
      const cutoff = now - DEDUP_WINDOW_MS;
      state.recentEventIds = state.recentEventIds.filter((entry) => {
        const ts = parseInt(entry.split('|')[1] ?? '0', 10);
        return ts > cutoff;
      });

      // Check for duplicate
      const fullKey = `${dedupKey}|${now}`;
      // If we've seen this event type+id combo recently, mark as duplicate
      const isDuplicate = state.recentEventIds.some(
        (entry) => entry.split('|')[0] === dedupKey,
      );

      if (!isDuplicate) {
        state.recentEventIds.push(fullKey);
        if (state.recentEventIds.length > MAX_RECENT_IDS) {
          state.recentEventIds = state.recentEventIds.slice(-MAX_RECENT_IDS);
        }
      }

      // Always update lastEventAt (even duplicates mean the connection is alive)
      state.lastEventAt = new Date(now).toISOString();

      // Throttle toasts — only allow one toast per TOAST_THROTTLE_MS
      const lastToast = state.lastToastAt ? new Date(state.lastToastAt).getTime() : 0;
      if (now - lastToast >= TOAST_THROTTLE_MS && !isDuplicate) {
        state.lastToastAt = new Date(now).toISOString();
      }
    },

    resetSSEState(state) {
      state.connectionStatus = 'idle';
      state.lastEventAt = null;
      state.recentEventIds = [];
      state.lastToastAt = null;
    },
  },
});

export const {
  connectionStatusChanged,
  sseEventReceived,
  resetSSEState,
} = notificationSlice.actions;

export const notificationReducer = notificationSlice.reducer;

// ── Event type → RTK Query tag mapping ─────────────────────────────────────
// Maps server event types to the RTK Query cache tags that should be invalidated.
// This is the industry-standard approach: selective invalidation based on
// the event's domain, rather than a blanket invalidation of all caches.

import type { NotificationTag } from './tagTypes';

export type { NotificationTag };

export function getTagsForEvent(
  event: SSEEventPayload,
  orgId: string,
): NotificationTag[] {
  const tags: NotificationTag[] = [
    { type: 'Notification', id: orgId },
    { type: 'Notification', id: `count_${orgId}` },
  ];

  const type      = event.type;
  const projectId = event.projectId as string | undefined;

  // ── RFI events ─────────────────────────────────────────────────────────────
  if (type.startsWith('rfi.') || type === 'RfiOverdue') {
    tags.push({ type: 'RFI', id: projectId ?? 'LIST' });
    if (event.rfiId) tags.push({ type: 'RFI', id: event.rfiId as string });
  }

  // ── Submittal events ───────────────────────────────────────────────────────
  if (type.startsWith('submittal.')) {
    tags.push({ type: 'Submittal', id: projectId ?? 'LIST' });
    if (event.submittalId) tags.push({ type: 'Submittal', id: event.submittalId as string });
  }

  // ── Billing events ─────────────────────────────────────────────────────────
  if (type.startsWith('billing.')) {
    tags.push({ type: 'Trial', id: 'TRIAL' });
    tags.push({ type: 'Invoice', id: 'INVOICES' });
    tags.push({ type: 'Subscription', id: orgId });
  }

  // ── Platform events ────────────────────────────────────────────────────────
  if (type.startsWith('platform.')) {
    tags.push({ type: 'PlatformOrg', id: 'LIST' });
  }

  // ── Document events ────────────────────────────────────────────────────────
  if (type === 'DocumentExpiring' || type.startsWith('document.')) {
    tags.push({ type: 'Document', id: projectId ?? 'LIST' });
  }

  // ── Procurement events ─────────────────────────────────────────────────────
  if (type.startsWith('procurement.')) {
    tags.push({ type: 'PO', id: 'LIST' });
    tags.push({ type: 'MR', id: 'LIST' });
  }

  // ── Project events ─────────────────────────────────────────────────────────
  // Uses LIST_${orgId} to match projectApi.ts cache tag pattern.
  if (type.startsWith('project.')) {
    tags.push({ type: 'Project', id: `LIST_${orgId}` });
    if (projectId) tags.push({ type: 'Project', id: projectId });

    if (type.startsWith('project.task.')) {
      tags.push({ type: 'Task', id: projectId ?? 'LIST' });
    }
    if (type.startsWith('project.change_order.')) {
      tags.push({ type: 'ChangeOrder', id: projectId ?? 'LIST' });
    }
    if (type.startsWith('project.member.') || type === 'project.member_added' || type === 'project.member_removed') {
      tags.push({ type: 'Member', id: orgId });
    }
  }

  // ── Safety events ──────────────────────────────────────────────────────────
  if (type.startsWith('safety.')) {
    tags.push({ type: 'SafetyEvent', id: projectId ?? 'LIST' });
  }

  // ── Quality events ─────────────────────────────────────────────────────────
  if (type.startsWith('quality.')) {
    tags.push({ type: 'QualityInspection', id: projectId ?? 'LIST' });
  }

  // ── Compliance events ──────────────────────────────────────────────────────
  if (type.startsWith('compliance.')) {
    tags.push({ type: 'Compliance', id: projectId ?? 'LIST' });
  }

  // ── Member events ──────────────────────────────────────────────────────────
  if (type.startsWith('member.') || type === 'member.joined') {
    tags.push({ type: 'Member', id: orgId });
  }

  // ── AI events ──────────────────────────────────────────────────────────────
  // Also invalidates Notification tags because agent-run.worker creates IN_APP rows.
  if (type.startsWith('ai.')) {
    tags.push({ type: 'AgentRun', id: 'LIST' });
    // Notification tags already added at the top — no duplicates needed.
  }

  return tags;
}

// ── Toast message mapping ──────────────────────────────────────────────────
export function getToastForEvent(event: SSEEventPayload): { title: string; message: string } | null {
  const map: Record<string, { title: string; message: string }> = {
    // RFI
    'rfi.submitted':  { title: 'New RFI submitted',    message: 'A new RFI has been submitted for review.' },
    'rfi.responded':  { title: 'RFI response received', message: 'An RFI has received a response.' },
    'rfi.closed':     { title: 'RFI closed',            message: 'An RFI has been closed.' },
    'RfiOverdue':     { title: 'RFI overdue',           message: 'An RFI has passed its due date.' },
    // Submittal
    'submittal.submitted': { title: 'Submittal submitted', message: 'A new submittal has been submitted.' },
    'submittal.reviewed':  { title: 'Submittal reviewed',  message: 'A submittal has been reviewed.' },
    'submittal.closed':    { title: 'Submittal closed',    message: 'A submittal has been closed.' },
    // Project
    'project.created':       { title: 'New project created',    message: 'A new project has been added to your organization.' },
    'project.status_changed':{ title: 'Project status changed', message: 'A project status has been updated.' },
    'project.member_added':  { title: 'Member added',           message: 'A new member has been added to a project.' },
    'project.task.overdue':  { title: 'Task overdue',           message: 'A project task has passed its due date.' },
    'project.change_order.effected': { title: 'Change order effected', message: 'A change order has been signed off.' },
    // Procurement
    'procurement.purchase_order.approved': { title: 'PO approved',  message: 'A purchase order has been approved.' },
    'procurement.purchase_order.rejected': { title: 'PO rejected',  message: 'A purchase order has been rejected.' },
    // Safety / Quality / Compliance
    'safety.event.reported':     { title: 'Safety event',         message: 'A new safety event has been reported.' },
    'quality.inspection.failed': { title: 'Inspection failed',    message: 'A quality inspection has not passed.' },
    'compliance.permit.expiring':{ title: 'Permit expiring',      message: 'A compliance permit is expiring soon.' },
    // Documents
    'DocumentExpiring':              { title: 'Document expiring',    message: 'A document is approaching its expiry date.' },
    'document.processing_completed': { title: 'Document processed',   message: 'Your uploaded document has been processed.' },
    'document.processing_failed':    { title: 'Document processing failed', message: 'Document processing encountered an error.' },
    // Billing / Platform
    'platform.organization.suspended':    { title: 'Organization suspended',   message: 'Your organization has been suspended.' },
    'platform.organization.reactivated':  { title: 'Organization reactivated', message: 'Your organization has been reactivated.' },
    'billing.subscription.status_changed':{ title: 'Subscription updated',     message: 'Your subscription status has changed.' },
    'billing.grace.started':              { title: 'Billing grace period',      message: 'Your subscription entered its grace period.' },
    'billing.grace.ended':                { title: 'Grace period ended',        message: 'Your billing grace period has ended.' },
    'billing.entitlement.changed':        { title: 'Entitlements changed',      message: 'Your subscription entitlements have changed.' },
    // AI
    'ai.run.completed':     { title: 'AI run completed',  message: 'Your AI agent has finished.' },
    'ai.run.failed':        { title: 'AI run failed',     message: 'Your AI agent run did not complete successfully.' },
    'ai.approval.requested':{ title: 'AI approval needed', message: 'An AI agent is waiting for your sign-off.' },
  };

  const mapped = map[event.type];
  if (mapped) return mapped;

  // Fallback: use payload.message or payload.description if present
  const msg = (event as Record<string, unknown>).message ?? (event as Record<string, unknown>).description;
  if (typeof msg === 'string' && msg.length > 0) {
    return { title: event.type.replace(/[._]/g, ' '), message: msg };
  }

  return null;
}
