// apps/server/src/modules/project/core/project.worker.ts
import type PgBoss from 'pg-boss';
import { createLogger, withSpan } from '@siteflow/observability/server';
import { trace } from '@opentelemetry/api';
import { registerWorker } from '../../../lib/queue/worker-factory.js';
import {
  PROJECT_QUEUES,
  type ProjectCreatedPayload,
  type ProjectStatusChangedPayload,
  type ProjectUpdatedPayload,
  type ProjectMemberAddedPayload,
  type ProjectMemberRoleChangedPayload,
  type ProjectMemberRemovedPayload,
} from './project.jobs.js';
import { realtimeDeliveryManager } from '../../notification/realtime/realtime.delivery.js';
import { notificationService } from '../../notification/notification.service.js';

const logger = createLogger({ name: 'project-worker' });
const tracer = trace.getTracer('project-worker');

export async function registerProjectWorkers(boss: PgBoss): Promise<void> {
  // ── Project Created ─────────────────────────────────────────────────────────
  await registerWorker<ProjectCreatedPayload>(
    boss,
    {
      queue: PROJECT_QUEUES.PROJECT_CREATED,
      concurrency: 5,
      tenantIdExtractor: (data) => data.organizationId,
    },
    async (job) => {
      const { organizationId, projectId, projectNumber, actorUserId, correlationId, idempotencyKey } =
        job.data;

      return withSpan(tracer, 'worker.project.created', async (span) => {
        span.setAttribute('organization.id', organizationId);
        span.setAttribute('project.id', projectId);
        span.setAttribute('project.number', projectNumber);

        logger.info(
          { organizationId, projectId, projectNumber, actorUserId, correlationId },
          'Processed project created event',
        );

        realtimeDeliveryManager.broadcastToTenant(organizationId, {
          type: 'project.created',
          organizationId,
          projectId,
          projectNumber,
        });

        span.setAttribute('job.idempotency_key', idempotencyKey);
      });
    },
  );

  // ── Project Status Changed ──────────────────────────────────────────────────
  await registerWorker<ProjectStatusChangedPayload>(
    boss,
    {
      queue: PROJECT_QUEUES.PROJECT_STATUS_CHANGED,
      concurrency: 5,
      tenantIdExtractor: (data) => data.organizationId,
    },
    async (job) => {
      const { organizationId, projectId, fromStatus, toStatus, transition, actorUserId, correlationId, idempotencyKey } =
        job.data;

      return withSpan(tracer, 'worker.project.status_changed', async (span) => {
        span.setAttribute('organization.id', organizationId);
        span.setAttribute('project.id', projectId);
        span.setAttribute('project.from_status', fromStatus);
        span.setAttribute('project.to_status', toStatus);

        logger.info(
          { organizationId, projectId, fromStatus, toStatus, transition, actorUserId, correlationId },
          'Processed project status changed event',
        );

        realtimeDeliveryManager.broadcastToTenant(organizationId, {
          type: 'project.status_changed',
          organizationId,
          projectId,
          fromStatus,
          toStatus,
          transition,
        });

        span.setAttribute('job.idempotency_key', idempotencyKey);
      });
    },
  );

  // ── Project Updated ─────────────────────────────────────────────────────────
  await registerWorker<ProjectUpdatedPayload>(
    boss,
    {
      queue: PROJECT_QUEUES.PROJECT_UPDATED,
      concurrency: 5,
      tenantIdExtractor: (data) => data.organizationId,
    },
    async (job) => {
      const { organizationId, projectId, actorUserId, correlationId } = job.data;

      return withSpan(tracer, 'worker.project.updated', async (span) => {
        span.setAttribute('organization.id', organizationId);
        span.setAttribute('project.id', projectId);

        logger.info(
          { organizationId, projectId, actorUserId, correlationId },
          'Processed project updated event',
        );

        realtimeDeliveryManager.broadcastToTenant(organizationId, {
          type: 'project.updated',
          organizationId,
          projectId,
        });
      });
    },
  );

  // ── Project Member Added ────────────────────────────────────────────────────
  await registerWorker<ProjectMemberAddedPayload>(
    boss,
    {
      queue: PROJECT_QUEUES.PROJECT_MEMBER_ADDED,
      concurrency: 5,
      tenantIdExtractor: (data) => data.organizationId,
    },
    async (job) => {
      const { organizationId, projectId, targetUserId, role, actorUserId, correlationId, outboxEventId } =
        job.data as ProjectMemberAddedPayload & { outboxEventId?: string };

      return withSpan(tracer, 'worker.project.member_added', async (span) => {
        span.setAttribute('organization.id', organizationId);
        span.setAttribute('project.id', projectId);
        span.setAttribute('target.user.id', targetUserId);

        logger.info(
          { organizationId, projectId, targetUserId, role, actorUserId, correlationId },
          'Processed project member added event',
        );

        await notificationService.createNotification({
          organizationId,
          recipientId: targetUserId,
          eventId: outboxEventId ?? null,
          eventType: 'project.member_added',
          channel: 'IN_APP',
          projectId,
          payload: { role, projectId },
        });

        realtimeDeliveryManager.broadcastToUser(targetUserId, organizationId, {
          type: 'project.member_added',
          organizationId,
          projectId,
          role,
        });
        realtimeDeliveryManager.broadcastToTenant(organizationId, {
          type: 'project.member_added',
          organizationId,
          projectId,
          targetUserId,
          role,
        });
      });
    },
  );

  // ── Project Member Role Changed ─────────────────────────────────────────────
  await registerWorker<ProjectMemberRoleChangedPayload>(
    boss,
    {
      queue: PROJECT_QUEUES.PROJECT_MEMBER_ROLE_CHANGED,
      concurrency: 5,
      tenantIdExtractor: (data) => data.organizationId,
    },
    async (job) => {
      const { organizationId, projectId, targetUserId, fromRole, toRole, actorUserId, correlationId, outboxEventId } =
        job.data as ProjectMemberRoleChangedPayload & { outboxEventId?: string };

      return withSpan(tracer, 'worker.project.member_role_changed', async (span) => {
        span.setAttribute('organization.id', organizationId);
        span.setAttribute('project.id', projectId);
        span.setAttribute('target.user.id', targetUserId);

        logger.info(
          { organizationId, projectId, targetUserId, fromRole, toRole, actorUserId, correlationId },
          'Processed project member role changed event',
        );

        await notificationService.createNotification({
          organizationId,
          recipientId: targetUserId,
          eventId: outboxEventId ?? null,
          eventType: 'project.member_role_changed',
          channel: 'IN_APP',
          projectId,
          payload: { fromRole, toRole, projectId },
        });

        realtimeDeliveryManager.broadcastToUser(targetUserId, organizationId, {
          type: 'project.member_role_changed',
          organizationId,
          projectId,
          fromRole,
          toRole,
        });
      });
    },
  );

  // ── Project Member Removed ──────────────────────────────────────────────────
  await registerWorker<ProjectMemberRemovedPayload>(
    boss,
    {
      queue: PROJECT_QUEUES.PROJECT_MEMBER_REMOVED,
      concurrency: 5,
      tenantIdExtractor: (data) => data.organizationId,
    },
    async (job) => {
      const { organizationId, projectId, targetUserId, actorUserId, correlationId } = job.data;

      return withSpan(tracer, 'worker.project.member_removed', async (span) => {
        span.setAttribute('organization.id', organizationId);
        span.setAttribute('project.id', projectId);
        span.setAttribute('target.user.id', targetUserId);

        logger.info(
          { organizationId, projectId, targetUserId, actorUserId, correlationId },
          'Processed project member removed event',
        );

        realtimeDeliveryManager.broadcastToTenant(organizationId, {
          type: 'project.member_removed',
          organizationId,
          projectId,
          targetUserId,
        });
      });
    },
  );

  logger.info('Registered all Project background workers');
}
