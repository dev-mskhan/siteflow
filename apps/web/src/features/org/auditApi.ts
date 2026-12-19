/**
 * auditApi — GET /organizations/:orgId/audit-logs?limit=50&offset=0
 * Response envelope: { success: true, data: { logs }, meta: { limit, offset, total } }
 * Permission: audit:read
 */
import { baseApi } from '../../services/baseApi';

export interface AuditLogDTO {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  actorName?: string | null;
  actorEmail?: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  projectId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'organization.created':                   'Created workspace',
  'organization.updated':                   'Updated workspace name',
  'organization.profile_updated':           'Updated organization profile',
  'organization.settings_updated':          'Updated workspace settings',
  'organization.document_sequence_updated': 'Updated document numbering',
  'member.invited':                         'Invited a team member',
  'member.joined':                          'Team member joined',
  'member.updated':                         'Updated team member',
  'member.role_changed':                    'Changed member role',
  'member.suspended':                       'Suspended team member',
  'member.reactivated':                     'Reactivated team member',
  'member.removed':                         'Removed team member',
  'invitation.cancelled':                   'Cancelled invitation',
  'invitation.accepted':                    'Accepted invitation',
  'invitation.expired':                     'Invitation expired',
  'permission.denied':                      'Access denied',
  // Billing & trials
  'billing.trial.started':                  'Started 14-day free trial',
  'billing.trial.expired':                  'Free trial expired',
  'billing.subscription.created':           'Activated paid subscription',
  'billing.subscription.plan_changed':      'Changed subscription plan',
  'billing.subscription.provider_reconciled': 'Synced subscription with Stripe',
  'billing.subscription.cancel_scheduled':  'Scheduled subscription cancellation',
  'billing.subscription.cancel_reverted':   'Resumed subscription',
  'billing.subscription.canceled':          'Canceled subscription',
  'billing.subscription.upgrade_applied':   'Upgraded subscription plan',
  'billing.subscription.downgrade_scheduled': 'Scheduled plan downgrade',
  // Projects
  'project.created':                        'Created project',
  'project.updated':                        'Updated project',
  'project.archived':                       'Archived project',
  'project.status_changed':                 'Changed project status',
};

const PERMISSION_LABELS: Record<string, string> = {
  'billing:manage': 'Billing & subscription management',
  'billing:read': 'View billing & invoices',
  'member:invite': 'Invite team members',
  'member:read': 'View team members',
  'member:update': 'Update team members',
  'member:remove': 'Remove team members',
  'settings:read': 'View workspace settings',
  'settings:update': 'Update workspace settings',
  'organization:read': 'View organization profile',
  'organization:update': 'Update organization profile',
  'audit:read': 'View audit log',
  'project:create': 'Create projects',
  'project:read': 'View projects',
  'project:read:any': 'View all workspace projects & tenders',
  'project:write:any': 'Manage all workspace projects & tenders',
  'ai.usage.read': 'View AI usage',
  'ai.runs.read': 'View AI agent runs',
  'ai.runs.create': 'Run AI agents',
  'ai.approvals.decide': 'Approve AI actions',
  'subcontractor:read': 'View subcontractors',
  'supplier:read': 'View suppliers',
  'material:read': 'View materials',
};

const PLAN_LABELS: Record<string, string> = {
  trial: 'Free Trial',
  starter: 'Starter',
  professional: 'Professional',
  enterprise: 'Enterprise',
};

function formatPlanLabel(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  return PLAN_LABELS[v.toLowerCase()] ?? v;
}

export function formatAuditAction(action: string): string {
  if (AUDIT_ACTION_LABELS[action]) return AUDIT_ACTION_LABELS[action];
  return action
    .split(/[._]/)
    .filter(Boolean)
    .map((part, idx) => (idx === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}

export function formatAuditActor(log: AuditLogDTO): string {
  if (log.actorName && log.actorName.trim()) return log.actorName;
  if (log.actorEmail) return log.actorEmail;
  if (!log.actorUserId) return 'System';
  return 'Workspace user';
}

export function formatAuditDetails(log: AuditLogDTO): string {
  const m = (log.metadata ?? {}) as Record<string, unknown>;

  if (log.action === 'permission.denied') {
    const perm = typeof m.requiredPermission === 'string' ? m.requiredPermission : log.resourceId;
    if (perm && PERMISSION_LABELS[perm]) {
      return `Restricted feature: ${PERMISSION_LABELS[perm]}`;
    }
    return perm ? `Restricted action (${perm})` : 'Restricted action';
  }

  if (log.action.startsWith('billing.')) {
    const fromPlan = formatPlanLabel(m.fromPlanId);
    const toPlan = formatPlanLabel(m.toPlanId ?? m.planId);
    if (fromPlan && toPlan && fromPlan !== toPlan) {
      return `${fromPlan} → ${toPlan}`;
    }
    if (toPlan) return `Plan: ${toPlan}`;
    if (typeof m.toStatus === 'string') return `Status: ${m.toStatus.toLowerCase()}`;
    if (log.resourceType === 'SaaSTrial') return '14-day Professional trial';
    return 'Stripe billing sync';
  }

  if (typeof m.email === 'string' && m.email) {
    return m.email;
  }

  if (typeof m.name === 'string' && m.name) {
    return m.name;
  }

  if (log.action === 'organization.settings_updated') {
    return 'Timezone, currency, and format preferences';
  }
  if (log.action === 'organization.profile_updated') {
    return 'Business, contact, and address details';
  }
  if (log.action === 'organization.document_sequence_updated') {
    return typeof m.type === 'string' ? `${m.type} numbering` : 'Document numbering';
  }
  if (log.action === 'member.joined' || log.action === 'invitation.accepted') {
    return 'Joined workspace via invitation';
  }

  if (log.resourceType) {
    return log.resourceType.replace(/([a-z])([A-Z])/g, '$1 $2');
  }

  return '—';
}

export type AuditCategory = 'all' | 'team' | 'billing' | 'settings' | 'security';

export function getAuditCategory(action: string): AuditCategory {
  if (action === 'permission.denied') return 'security';
  if (action.startsWith('billing.')) return 'billing';
  if (action.startsWith('member.') || action.startsWith('invitation.')) return 'team';
  if (action.startsWith('organization.')) return 'settings';
  return 'all';
}

interface ListAuditLogsResponse { logs: AuditLogDTO[] }

export const auditApi = baseApi.injectEndpoints({
  endpoints: (b) => ({
    listAuditLogs: b.query<ListAuditLogsResponse, { orgId: string; limit?: number; offset?: number }>({
      query: ({ orgId, limit = 50, offset = 0 }) =>
        `/organizations/${orgId}/audit-logs?limit=${limit}&offset=${offset}`,
      transformResponse: (r: { data: ListAuditLogsResponse }) => r.data,
      providesTags: (_r, _e, { orgId }) => [{ type: 'AuditLog', id: orgId }],
    }),
  }),
  overrideExisting: false,
});

export const { useListAuditLogsQuery } = auditApi;
