// apps/server/src/lib/queue/queue.ts
import PgBoss from 'pg-boss';
import { serverEnv } from '../../config/env.js';
import { createLogger } from '@siteflow/observability/server';

const logger = createLogger({ name: 'pg-boss-queue' });

import {
  AUTH_QUEUES,
  type SendEmailVerificationPayload,
  type SendPasswordResetPayload,
  type SendPasswordChangedPayload,
  type SendNewLoginPayload,
} from '../../modules/auth/auth.jobs.js';
import {
  ORG_QUEUES,
  type SendInvitationEmailPayload,
  type ExpireInvitationsPayload,
} from '../../modules/invitation/invitation.jobs.js';
import {
  PROJECT_QUEUES,
  type ProjectCreatedPayload,
  type ProjectUpdatedPayload,
  type ProjectStatusChangedPayload,
  type ProjectMemberAddedPayload,
  type ProjectMemberRoleChangedPayload,
  type ProjectMemberRemovedPayload,
} from '../../modules/project/core/project.jobs.js';

import {
  SCHEDULE_QUEUES,
  type ScheduleRecalculateJobPayload,
  type ScheduleRecalculatedEventPayload,
  type ScheduleBaselineActivatedPayload,
  type FieldLogLockedPayload,
} from '../../modules/project/engine/schedule.jobs.js';
import { DOCUMENT_QUEUES, type DocumentUploadedPayload } from '../../modules/project/documents/document.jobs.js';
import { COMPLIANCE_QUEUES, type ExpiryScanJobPayload } from '../../modules/project/compliance/compliance.jobs.js';
import { PLATFORM_QUEUES } from '../../modules/platform/platform.jobs.js';
import { AI_QUEUES as AI_QUEUE_NAMES } from '../../modules/ai/ai.jobs.js';
import { NOTIFICATION_EVENT_QUEUES } from '../../modules/notification/notification.jobs.js';
import { OPERATIONS_REMINDER_QUEUES } from '../../modules/project/operations-reminders/operations-reminders.jobs.js';
import { EXPORT_QUEUES } from '../../modules/reporting/exports/export.jobs.js';
import {
  STRIPE_WEBHOOK_RECOVERY_QUEUE,
  BILLING_LIFECYCLE_QUEUE,
} from '../../modules/billing/billing.jobs.js';

// ─── Queue job names ─────────────────────────────────────────────────────────
export const QUEUES = {
  EMAIL_SEND: 'email:send',
  RESOURCE_EXPORT: 'resource:export',
  ...AUTH_QUEUES,
  ...ORG_QUEUES,
  ...PROJECT_QUEUES,
  ...SCHEDULE_QUEUES,
  ...DOCUMENT_QUEUES,
  ...COMPLIANCE_QUEUES,
  ...PLATFORM_QUEUES,
  ...AI_QUEUE_NAMES,
  ...NOTIFICATION_EVENT_QUEUES,
  ...OPERATIONS_REMINDER_QUEUES,
  ...EXPORT_QUEUES,
  STRIPE_WEBHOOK_RECOVERY: STRIPE_WEBHOOK_RECOVERY_QUEUE,
  BILLING_LIFECYCLE: BILLING_LIFECYCLE_QUEUE,
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
export const QUEUE_RETRY_SETTINGS = {
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: 900,
} as const;

const QUEUE_EXPIRATION_OVERRIDES: Partial<Record<string, number>> = {
  [DOCUMENT_QUEUES.UPLOADED]: 900,
  [DOCUMENT_QUEUES.VERSION_CREATED]: 900,
  [AI_QUEUE_NAMES.AGENT_RUN]: 180,
};

export function getQueueOptions(name: string): PgBoss.Queue {
  const expireInSeconds = QUEUE_EXPIRATION_OVERRIDES[name] ?? QUEUE_RETRY_SETTINGS.expireInSeconds;
  return {
    name,
    ...QUEUE_RETRY_SETTINGS,
    expireInSeconds,
    deadLetter: `${name}.dlq`,
  };
}

export function getDeadLetterQueueOptions(name: string): PgBoss.Queue {
  return {
    name: `${name}.dlq`,
    retryLimit: 0,
    expireInSeconds: QUEUE_RETRY_SETTINGS.expireInSeconds,
  };
}

// ─── Job payloads ────────────────────────────────────────────────────────────
export interface SendEmailPayload {
  to: string;
  subject: string;
  body: string;
}

export interface ExportPayload {
  resourceType: string;
  resourceId: string;
  format: 'csv' | 'pdf';
  requestedBy: string;
}

export type JobPayloads = {
  [QUEUES.EMAIL_SEND]: SendEmailPayload;
  [QUEUES.RESOURCE_EXPORT]: ExportPayload;
  [AUTH_QUEUES.SEND_EMAIL_VERIFICATION]: SendEmailVerificationPayload;
  [AUTH_QUEUES.SEND_PASSWORD_RESET]: SendPasswordResetPayload;
  [AUTH_QUEUES.SEND_PASSWORD_CHANGED_NOTIFICATION]: SendPasswordChangedPayload;
  [AUTH_QUEUES.SEND_NEW_LOGIN_NOTIFICATION]: SendNewLoginPayload;
  [AUTH_QUEUES.CLEANUP_EXPIRED_SESSIONS]?: Record<string, unknown>;
  [AUTH_QUEUES.CLEANUP_EXPIRED_VERIFICATION_TOKENS]?: Record<string, unknown>;
  [AUTH_QUEUES.CLEANUP_EXPIRED_PASSWORD_RESET_TOKENS]?: Record<string, unknown>;
  [ORG_QUEUES.SEND_INVITATION_EMAIL]: SendInvitationEmailPayload;
  [ORG_QUEUES.EXPIRE_INVITATIONS]: ExpireInvitationsPayload;
  [PROJECT_QUEUES.PROJECT_CREATED]: ProjectCreatedPayload;
  [PROJECT_QUEUES.PROJECT_UPDATED]: ProjectUpdatedPayload;
  [PROJECT_QUEUES.PROJECT_STATUS_CHANGED]: ProjectStatusChangedPayload;
  [PROJECT_QUEUES.PROJECT_MEMBER_ADDED]: ProjectMemberAddedPayload;
  [PROJECT_QUEUES.PROJECT_MEMBER_ROLE_CHANGED]: ProjectMemberRoleChangedPayload;
  [PROJECT_QUEUES.PROJECT_MEMBER_REMOVED]: ProjectMemberRemovedPayload;
  [SCHEDULE_QUEUES.SCHEDULE_RECALCULATE]: ScheduleRecalculateJobPayload;
  [SCHEDULE_QUEUES.SCHEDULE_RECALCULATED_EVENT]: ScheduleRecalculatedEventPayload;
  [SCHEDULE_QUEUES.SCHEDULE_BASELINE_ACTIVATED]: ScheduleBaselineActivatedPayload;
  [SCHEDULE_QUEUES.FIELD_LOG_LOCKED]: FieldLogLockedPayload;
  [DOCUMENT_QUEUES.UPLOADED]: DocumentUploadedPayload;
  [DOCUMENT_QUEUES.VERSION_CREATED]: DocumentUploadedPayload;
  [DOCUMENT_QUEUES.PROCESSED]: DocumentUploadedPayload;
  [COMPLIANCE_QUEUES.SCAN_EXPIRY]: ExpiryScanJobPayload;
};

export type QueueRole = 'producer' | 'worker' | 'document-worker';

let _bossInstance: PgBoss | undefined;
let _startPromise: Promise<PgBoss> | undefined;
let _bossRole: QueueRole | undefined;
const configuredQueues = new Map<string, Promise<void>>();

export async function ensureQueueConfigured(boss: PgBoss, name: string): Promise<void> {
  const existing = configuredQueues.get(name);
  if (existing) return existing;
  const configuring = (async () => {
    await boss.createQueue(`${name}.dlq`, getDeadLetterQueueOptions(name));
    await boss.createQueue(name, getQueueOptions(name));
  })();
  configuredQueues.set(name, configuring);
  try {
    await configuring;
  } catch (err) {
    configuredQueues.delete(name);
    throw err;
  }
}

/**
 * Wraps a Drizzle node-postgres transaction client as a PgBoss.Db adapter
 * so PgBoss job inserts share the caller's exact PostgreSQL transaction.
 */
export function toPgBossDb(tx: unknown): PgBoss.Db | undefined {
  const client = (
    tx as {
      _?: {
        session?: {
          client?: { query?: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }> };
        };
      };
    }
  )?._?.session?.client;
  if (client && typeof client.query === 'function') {
    return {
      executeSql: (text: string, values: unknown[]) => client.query!(text, values),
    };
  }
  return undefined;
}

/**
 * Gets or creates the singleton PgBoss queue instance.
 * Only the primary worker role enables supervision & cron scheduling;
 * producer (API) and dedicated document-worker processes disable them
 * to avoid multi-process supervisor/scheduler contention.
 */
export function getQueueInstance(role: QueueRole = _bossRole ?? 'producer'): PgBoss {
  if (!_bossInstance) {
    _bossRole = role;
    const isPrimaryWorker = role === 'worker';
    _bossInstance = new PgBoss({
      connectionString: serverEnv.DATABASE_URL,
      schema: 'pgboss',
      deleteAfterDays: 7,
      archiveCompletedAfterSeconds: 3600 * 24,
      supervise: isPrimaryWorker,
      schedule: isPrimaryWorker,
      pollingIntervalSeconds: 2,
    });

    _bossInstance.on('error', (err) => {
      logger.error({ err, role }, 'PgBoss queue error occurred');
    });
  }
  return _bossInstance;
}

/**
 * Initializes and starts the PgBoss background job queue.
 * Ensures start() is idempotent and called only once.
 * Pre-creates all registered queues when started in 'worker' role.
 */
export async function startQueue(options?: { role?: QueueRole }): Promise<PgBoss> {
  const role = options?.role ?? _bossRole ?? 'producer';
  const boss = getQueueInstance(role);
  if (!_startPromise) {
    _startPromise = boss
      .start()
      .then(async () => {
        logger.info({ role }, 'PgBoss queue started successfully in schema "pgboss"');
        if (role === 'worker') {
          // Every worker queue has explicit retry, expiration, and dead-letter behavior.
          for (const queueName of Object.values(QUEUES) as QueueName[]) {
            await ensureQueueConfigured(boss, queueName);
          }
        }
        return boss;
      })
      .catch((err) => {
        logger.error({ err, role }, 'Failed to start PgBoss queue');
        _startPromise = undefined; // Allow retry on failure
        throw err;
      });
  }
  return _startPromise;
}

/**
 * Gracefully stops the PgBoss queue worker and flushes pending operations.
 */
export async function stopQueue(timeoutMs = 30000): Promise<void> {
  if (_bossInstance) {
    await _bossInstance.stop({ graceful: true, timeout: timeoutMs });
    logger.info('PgBoss queue stopped cleanly');
    _bossInstance = undefined;
    _startPromise = undefined;
    _bossRole = undefined;
    configuredQueues.clear();
  }
}

/**
 * Single strongly-typed sendJob function.
 * Accepts any registered queue name with auto-completed payload type,
 * while allowing runtime event strings for dynamic outbox dispatches.
 */
export async function sendJob<N extends keyof JobPayloads | (string & {})>(
  name: N,
  data: N extends keyof JobPayloads ? JobPayloads[N] : Record<string, unknown>,
  options?: PgBoss.SendOptions,
): Promise<string | null> {
  const boss = await startQueue();
  await ensureQueueConfigured(boss, name as string);
  return options
    ? boss.send(name as string, data as object, options)
    : boss.send(name as string, data as object);
}
