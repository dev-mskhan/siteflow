import type PgBoss from 'pg-boss';
import { and, eq } from 'drizzle-orm';
import {
  organizationMemberships,
  organizations,
  projectMembers,
  roles,
  users,
} from '@siteflow/database/schema';
import { createLogger } from '@siteflow/observability/server';
import { getDb } from '../../lib/db/index.js';
import { registerWorker } from '../../lib/queue/worker-factory.js';
import { notificationService } from './notification.service.js';
import { preferenceService } from './preferences/preference.service.js';
import { realtimeDeliveryManager } from './realtime/realtime.delivery.js';
import { processEmailNotificationJob } from './email/email.worker.js';
import { NOTIFICATION_EVENT_QUEUES } from './notification.jobs.js';

const logger = createLogger({ name: 'event-notification-worker' });

const NOTIFICATION_EVENTS = Object.values(NOTIFICATION_EVENT_QUEUES);

export interface EventNotificationPayload {
  organizationId: string;
  outboxEventId?: string;
  projectId?: string;
  rfiId?: string;
  submittalId?: string;
  subscriptionId?: string;
  fromStatus?: string | null;
  toStatus?: string;
  fromPlanId?: string | null;
  toPlanId?: string;
  planId?: string;
  title?: string;
  rfiNumber?: string;
  submittalNumber?: string;
  projectName?: string;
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

function formatPlan(planId?: string | null): string | null {
  if (!planId) return null;
  return PLAN_LABELS[planId.toLowerCase()] ?? planId;
}

function formatStatus(status?: string | null): string | null {
  if (!status) return null;
  return STATUS_LABELS[status.toUpperCase()] ?? status;
}

interface Recipient {
  userId: string;
  email: string | null;
}

async function getOrgAdminsAndOwner(organizationId: string): Promise<Recipient[]> {
  const db = getDb();
  const [organization] = await db
    .select({ ownerId: organizations.createdBy })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!organization) return [];

  const admins = await db
    .select({ userId: users.id, email: users.email })
    .from(organizationMemberships)
    .innerJoin(users, eq(users.id, organizationMemberships.userId))
    .innerJoin(roles, eq(roles.id, organizationMemberships.roleId))
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.status, 'ACTIVE'),
        eq(roles.name, 'Organization Admin'),
      ),
    );
  const [owner] = await db
    .select({ userId: users.id, email: users.email })
    .from(users)
    .where(eq(users.id, organization.ownerId))
    .limit(1);
  return [...new Map([...admins, ...(owner ? [owner] : [])].map((recipient) => [recipient.userId, recipient])).values()];
}

async function getProjectMembers(organizationId: string, projectId: string): Promise<Recipient[]> {
  return getDb()
    .select({ userId: users.id, email: users.email })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.organizationId, organizationId),
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.status, 'ACTIVE'),
      ),
    );
}

function eventDescription(eventType: string, data: EventNotificationPayload): string {
  switch (eventType) {
    case 'platform.organization.suspended':
      return 'Your organization workspace has been suspended.';
    case 'platform.organization.reactivated':
      return 'Your organization workspace has been reactivated.';
    case 'billing.subscription.status_changed': {
      const from = formatStatus(data.fromStatus);
      const to = formatStatus(data.toStatus);
      if (from && to && from !== to) {
        return `Subscription status changed from ${from} to ${to}.`;
      }
      if (to) return `Your subscription is now ${to}.`;
      return 'Your subscription status was updated.';
    }
    case 'billing.entitlement.changed': {
      const fromPlan = formatPlan(data.fromPlanId);
      const toPlan = formatPlan(data.toPlanId ?? data.planId);
      if (fromPlan && toPlan && fromPlan !== toPlan) {
        return `Workspace plan changed from ${fromPlan} to ${toPlan}.`;
      }
      if (toPlan) return `Workspace features updated for the ${toPlan} plan.`;
      return 'Your workspace plan features and limits were updated.';
    }
    case 'billing.grace.started':
      return 'Your trial ended — your workspace is in a grace period. Choose a plan to keep full access.';
    case 'billing.grace.ended':
      return 'Your billing grace period has ended.';
    case 'rfi.submitted': {
      const ref = data.rfiNumber ?? data.title;
      return ref ? `RFI ${ref} was submitted for review.` : 'A new RFI was submitted for review.';
    }
    case 'rfi.responded': {
      const ref = data.rfiNumber ?? data.title;
      return ref ? `RFI ${ref} received a response.` : 'An RFI received a response.';
    }
    case 'rfi.closed': {
      const ref = data.rfiNumber ?? data.title;
      return ref ? `RFI ${ref} has been closed.` : 'An RFI has been closed.';
    }
    case 'submittal.submitted': {
      const ref = data.submittalNumber ?? data.title;
      return ref ? `Submittal ${ref} was submitted for review.` : 'A new submittal was submitted for review.';
    }
    case 'submittal.reviewed': {
      const ref = data.submittalNumber ?? data.title;
      return ref ? `Submittal ${ref} has been reviewed.` : 'A submittal was reviewed.';
    }
    case 'submittal.closed': {
      const ref = data.submittalNumber ?? data.title;
      return ref ? `Submittal ${ref} has been closed.` : 'A submittal has been closed.';
    }
    default:
      return 'Your organization has a new update.';
  }
}

export async function processEventNotification(
  eventType: (typeof NOTIFICATION_EVENTS)[number],
  data: EventNotificationPayload,
): Promise<void> {
  if (!data.organizationId) throw new Error(`organizationId is required for ${eventType}`);
  const isProjectScoped =
    data.projectId &&
    (eventType.startsWith('rfi.') || eventType.startsWith('submittal.'));
  const recipients = isProjectScoped
    ? await getProjectMembers(data.organizationId, data.projectId!)
    : await getOrgAdminsAndOwner(data.organizationId);
  const eventId = data.outboxEventId ?? null;
  const description = eventDescription(eventType, data);
  const realtimeEvent = {
    type: eventType,
    organizationId: data.organizationId,
    message: description,
    ...(data.projectId ? { projectId: data.projectId } : {}),
    ...(data.rfiId ? { rfiId: data.rfiId } : {}),
    ...(data.submittalId ? { submittalId: data.submittalId } : {}),
    ...(data.subscriptionId ? { subscriptionId: data.subscriptionId } : {}),
    ...(data.fromStatus ? { fromStatus: data.fromStatus } : {}),
    ...(data.toStatus ? { status: data.toStatus } : {}),
    ...(data.fromPlanId ? { fromPlanId: data.fromPlanId } : {}),
    ...(data.toPlanId ? { toPlanId: data.toPlanId } : {}),
  };

  const failures: Array<{ userId: string; error: unknown }> = [];

  for (const recipient of recipients) {
    try {
      if (await preferenceService.isChannelEnabled(data.organizationId, recipient.userId, eventType, 'IN_APP')) {
        await notificationService.createNotification({
          organizationId: data.organizationId,
          recipientId: recipient.userId,
          eventId,
          eventType,
          channel: 'IN_APP',
          projectId: data.projectId ?? null,
          payload: realtimeEvent,
        });
      }
      if (await preferenceService.isChannelEnabled(data.organizationId, recipient.userId, eventType, 'REALTIME')) {
        realtimeDeliveryManager.broadcastToUser(recipient.userId, data.organizationId, realtimeEvent);
      }
      if (
        recipient.email &&
        (eventType === 'platform.organization.suspended' || eventType === 'platform.organization.reactivated')
      ) {
        const emailNotice = await notificationService.createNotification({
          organizationId: data.organizationId,
          recipientId: recipient.userId,
          eventId,
          eventType,
          channel: 'EMAIL',
          payload: { message: description },
        });
        await processEmailNotificationJob({
          notificationId: emailNotice.id,
          organizationId: data.organizationId,
          recipientEmail: recipient.email,
          eventType,
          payload: { message: description },
        });
      }
    } catch (err) {
      logger.error(
        { organizationId: data.organizationId, eventType, recipientId: recipient.userId, err },
        'Failed to deliver event notification to recipient',
      );
      failures.push({ userId: recipient.userId, error: err });
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `Event notification delivery failed for ${failures.length}/${recipients.length} recipient(s) on ${eventType}`,
    );
  }

  logger.info({ organizationId: data.organizationId, eventType, recipientCount: recipients.length }, 'Event notifications processed');
}

export async function registerEventNotificationWorkers(boss: PgBoss): Promise<void> {
  for (const eventType of NOTIFICATION_EVENTS) {
    await registerWorker<EventNotificationPayload>(
      boss,
      { queue: eventType, concurrency: 5, timeoutSecs: 30 },
      async (job) => processEventNotification(eventType, job.data),
    );
  }
}
