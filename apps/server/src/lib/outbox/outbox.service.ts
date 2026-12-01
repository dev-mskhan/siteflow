// apps/server/src/lib/outbox/outbox.service.ts
import { eq, and, or, lt, sql } from 'drizzle-orm';
import pg from 'pg';
import { getDb } from '../db/index.js';
import { generateId } from '../id.js';
import { outboxEvents, type OutboxEvent } from '@siteflow/database/schema';
import { QUEUES, sendJob, toPgBossDb } from '../queue/queue.js';
import { serverEnv } from '../../config/env.js';
import { createLogger } from '@siteflow/observability/server';
import { z } from 'zod';
import { AUTH_QUEUES } from '../../modules/auth/auth.jobs.js';
import { ORG_QUEUES } from '../../modules/invitation/invitation.jobs.js';
import { PLATFORM_QUEUES } from '../../modules/platform/platform.jobs.js';
import { DomainEventEnvelopeSchema, DomainEventNameSchema } from '@siteflow/shared';

const logger = createLogger({ name: 'outbox-service' });

export const MAX_OUTBOX_RETRIES = 5;

export function getOutboxSendOptions(
  eventId: string,
  payload: Record<string, unknown>,
): { singletonKey: string; singletonSeconds: number } {
  const key = payload['idempotencyKey'];
  return {
    singletonKey: typeof key === 'string' && key.length > 0 ? key : eventId,
    singletonSeconds: 60 * 60 * 24,
  };
}

const EmailJobPayloadSchema = z
  .object({
    userId: z.string().min(1),
    email: z.string().email(),
    token: z.string().min(1),
  })
  .passthrough();

const PasswordChangedPayloadSchema = z
  .object({
    userId: z.string().min(1),
    email: z.string().email(),
  })
  .passthrough();

const NewLoginPayloadSchema = PasswordChangedPayloadSchema.extend({
  ipAddress: z.string().optional(),
  userAgent: z.string().optional(),
});

const InvitationPayloadSchema = z
  .object({
    invitationId: z.string().min(1),
    organizationId: z.string().min(1),
    email: z.string().email(),
    orgName: z.string().min(1),
    inviterName: z.string().min(1),
    token: z.string().min(1),
  })
  .passthrough();

const TenantScopedPayloadSchema = z
  .record(z.unknown())
  .refine((payload) => typeof payload.organizationId === 'string' && payload.organizationId.length > 0, {
    message: 'organizationId is required in tenant-scoped outbox payloads',
  });

const PlatformAccountPayloadSchema = z
  .object({
    targetUserId: z.string().min(1),
    actorUserId: z.string().min(1),
    reasonCode: z.string().min(1),
    reasonNote: z.string().min(1),
  })
  .passthrough();

const PlatformBillingRecoveryPayloadSchema = z
  .object({
    actorUserId: z.string().min(1),
    reasonCode: z.string().min(1),
    processedCount: z.number().int().nonnegative(),
  })
  .passthrough();

const PlatformOrganizationSuspensionRequestedPayloadSchema = z
  .object({
    organizationId: z.string().min(1),
    approvalId: z.string().min(1),
    actorUserId: z.string().min(1),
    reasonCode: z.string().min(1),
  })
  .passthrough();

const PlatformSupportGrantPayloadSchema = z
  .object({
    organizationId: z.string().min(1),
    grantId: z.string().min(1),
  })
  .passthrough();

const PlatformOrganizationLifecyclePayloadSchema = z
  .object({
    organizationId: z.string().min(1),
    actorUserId: z.string().min(1),
    reasonCode: z.string().min(1),
    reasonNote: z.string().min(1),
  })
  .passthrough();

const BillingSubscriptionStatusPayloadSchema = z
  .object({
    organizationId: z.string().min(1),
    subscriptionId: z.string().min(1),
    fromStatus: z.string().nullable(),
    toStatus: z.string().min(1),
    providerEventId: z.string().min(1),
  })
  .passthrough();

const BillingEntitlementPayloadSchema = z
  .object({
    organizationId: z.string().min(1),
    subscriptionId: z.string().min(1),
    fromPlanId: z.string().nullable(),
    toPlanId: z.string().min(1),
    providerEventId: z.string().min(1),
  })
  .passthrough();

const BillingGracePayloadSchema = z
  .object({
    organizationId: z.string().min(1),
    subscriptionId: z.string().min(1),
    providerEventId: z.string().min(1),
  })
  .passthrough();

const queueContracts = new Map<
  string,
  { schema: z.ZodType<Record<string, unknown>>; tenantScoped: boolean; auditOnly?: boolean }
>([
  [AUTH_QUEUES.SEND_EMAIL_VERIFICATION, { schema: EmailJobPayloadSchema, tenantScoped: false }],
  [AUTH_QUEUES.SEND_PASSWORD_RESET, { schema: EmailJobPayloadSchema, tenantScoped: false }],
  [AUTH_QUEUES.SEND_PASSWORD_CHANGED_NOTIFICATION, { schema: PasswordChangedPayloadSchema, tenantScoped: false }],
  [AUTH_QUEUES.SEND_NEW_LOGIN_NOTIFICATION, { schema: NewLoginPayloadSchema, tenantScoped: false }],
  [ORG_QUEUES.SEND_INVITATION_EMAIL, { schema: InvitationPayloadSchema, tenantScoped: true }],
  [PLATFORM_QUEUES.ACCOUNT_SUSPENDED, { schema: PlatformAccountPayloadSchema, tenantScoped: false }],
  [PLATFORM_QUEUES.ACCOUNT_REACTIVATED, { schema: PlatformAccountPayloadSchema, tenantScoped: false }],
  [
    PLATFORM_QUEUES.ORGANIZATION_SUSPENDED,
    { schema: PlatformOrganizationLifecyclePayloadSchema, tenantScoped: true },
  ],
  [
    PLATFORM_QUEUES.ORGANIZATION_REACTIVATED,
    { schema: PlatformOrganizationLifecyclePayloadSchema, tenantScoped: true },
  ],
  [
    'billing.subscription.status_changed',
    { schema: BillingSubscriptionStatusPayloadSchema, tenantScoped: true },
  ],
  [
    'billing.entitlement.changed',
    { schema: BillingEntitlementPayloadSchema, tenantScoped: true },
  ],
  ['billing.grace.started', { schema: BillingGracePayloadSchema, tenantScoped: true }],
  ['billing.grace.ended', { schema: BillingGracePayloadSchema, tenantScoped: true }],
  [
    'platform.billing.webhook_recovery_requested',
    { schema: PlatformBillingRecoveryPayloadSchema, tenantScoped: false, auditOnly: true },
  ],
  [
    PLATFORM_QUEUES.ORGANIZATION_SUSPENSION_REQUESTED,
    { schema: PlatformOrganizationSuspensionRequestedPayloadSchema, tenantScoped: true, auditOnly: true },
  ],
  [
    'platform.support_grant.requested',
    { schema: PlatformSupportGrantPayloadSchema, tenantScoped: true, auditOnly: true },
  ],
  [
    'platform.support_grant.approved',
    { schema: PlatformSupportGrantPayloadSchema, tenantScoped: true, auditOnly: true },
  ],
  [
    'platform.support_grant.revoked',
    { schema: PlatformSupportGrantPayloadSchema, tenantScoped: true, auditOnly: true },
  ],
  [
    'platform.support_grant.used',
    { schema: PlatformSupportGrantPayloadSchema, tenantScoped: true, auditOnly: true },
  ],
  [
    'platform.support_grant.use_denied',
    { schema: PlatformSupportGrantPayloadSchema, tenantScoped: true, auditOnly: true },
  ],
]);
let _supportedQueueNames: Set<string> | null = null;
function getSupportedQueueNames(): Set<string> {
  if (!_supportedQueueNames) {
    _supportedQueueNames = new Set<string>(Object.values(QUEUES));
  }
  return _supportedQueueNames;
}

function validateOutboxPayload(
  eventType: string,
  payload: Record<string, unknown>,
  organizationId?: string,
): string | null {
  const queueContract = queueContracts.get(eventType);
  if (queueContract) {
    const parsed = queueContract.schema.parse(payload);
    if (queueContract.tenantScoped) {
      const payloadOrganizationId = parsed.organizationId;
      const orgId = organizationId ?? payloadOrganizationId;
      if (typeof orgId !== 'string' || orgId.length === 0) {
        throw new Error('organizationId is required for tenant-scoped outbox events');
      }
      if (payloadOrganizationId !== orgId) {
        throw new Error('Outbox organizationId does not match payload organizationId');
      }
      return orgId;
    }

    if (organizationId && parsed.organizationId !== undefined && parsed.organizationId !== organizationId) {
      throw new Error('Outbox organizationId does not match payload organizationId');
    }
    return organizationId ?? (typeof parsed.organizationId === 'string' ? parsed.organizationId : null);
  }

  if (DomainEventNameSchema.safeParse(eventType).success) {
    const parsed = DomainEventEnvelopeSchema.parse(payload);
    const orgId = organizationId ?? parsed.organizationId;
    if (parsed.organizationId !== orgId) {
      throw new Error('Outbox organizationId does not match payload organizationId');
    }
    return typeof orgId === 'string' ? orgId : null;
  }

  if (eventType.includes(':') && !getSupportedQueueNames().has(eventType)) {
    throw new Error(`Unsupported outbox queue: ${eventType}`);
  }

  if (!/^[a-z][a-z0-9_-]*(?:[.:][a-z0-9_-]+)+$/.test(eventType)) {
    throw new Error(`Unsupported outbox event type: ${eventType}`);
  }

  const parsed = TenantScopedPayloadSchema.parse(payload);
  const payloadOrganizationId = parsed.organizationId;
  if (typeof payloadOrganizationId !== 'string') {
    throw new Error('organizationId is required for tenant-scoped outbox events');
  }
  const orgId = organizationId ?? payloadOrganizationId;
  if (payloadOrganizationId !== orgId) {
    throw new Error('Outbox organizationId does not match payload organizationId');
  }
  return orgId;
}

/**
 * Writes an outbox event within an existing database transaction (`tx`).
 * This guarantees atomic creation of domain records and outbox events,
 * and emits a PostgreSQL NOTIFY signal upon transaction commit.
 */
export async function writeOutboxEvent(
  tx: any,
  eventType: string,
  payload: Record<string, unknown>,
  organizationId?: string,
): Promise<OutboxEvent> {
  if (!tx || typeof tx.insert !== 'function') {
    throw new Error('Transaction handle tx is required for transactional outbox publishing');
  }
  const orgId = validateOutboxPayload(eventType, payload, organizationId);

  logger.debug({ eventType, organizationId: orgId }, 'Writing outbox event to transaction');
  const result = await tx
    .insert(outboxEvents)
    .values({
      id: payload.id ?? generateId(),
      eventType,
      payload,
      organizationId: orgId,
      status: 'PENDING',
      retryCount: 0,
    })
    .returning();

  if (typeof tx.execute === 'function') {
    try {
      await tx.execute(sql`NOTIFY siteflow_outbox`);
    } catch (err) {
      logger.warn({ err }, 'Failed to emit NOTIFY siteflow_outbox signal in transaction');
    }
  }

  return result[0];
}

export interface OutboxPollerOptions {
  minIntervalMs?: number;
  maxIntervalMs?: number;
  backoffMultiplier?: number;
  connectionString?: string;
  enableListener?: boolean;
}

export class OutboxService {
  private pollerTimeout: NodeJS.Timeout | null = null;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private sweepTimeout: NodeJS.Timeout | null = null;
  private isPolling = false;
  private enableListener = true;
  private listenerConnectionString?: string;
  private reconnectAttempts = 0;
  private inFlightSweep: Promise<number> | null = null;
  private listenerClient: pg.Client | null = null;

  private get db() {
    return getDb();
  }

  private runSweep(): Promise<number> {
    if (this.inFlightSweep) {
      return this.inFlightSweep;
    }
    const sweep = this.publishPendingEvents().finally(() => {
      if (this.inFlightSweep === sweep) {
        this.inFlightSweep = null;
      }
    });
    this.inFlightSweep = sweep;
    return sweep;
  }

  private scheduleListenerReconnect(): void {
    if (!this.isPolling || !this.enableListener || this.reconnectTimeout) return;
    const delayMs = Math.min(30000, 1000 * Math.pow(2, Math.min(this.reconnectAttempts, 5)));
    this.reconnectAttempts++;
    logger.warn({ delayMs, attempt: this.reconnectAttempts }, 'Scheduling outbox LISTEN reconnect');
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      if (!this.isPolling || !this.enableListener) return;
      this.startListener(this.listenerConnectionString).catch((err) => {
        logger.error({ err }, 'Outbox LISTEN reconnect attempt failed');
      });
    }, delayMs);
  }

  /**
   * Fetches and dispatches pending or failed retryable outbox events to the queue
   * using FOR UPDATE SKIP LOCKED within an explicit database transaction for
   * concurrent worker safety and FIFO processing.
   */
  async publishPendingEvents(batchSize = 100): Promise<number> {
    return await this.db.transaction(async (tx) => {
      const pendingEvents = await tx
        .select()
        .from(outboxEvents)
        .where(
          or(
            eq(outboxEvents.status, 'PENDING'),
            and(
              eq(outboxEvents.status, 'FAILED'),
              lt(outboxEvents.retryCount, MAX_OUTBOX_RETRIES),
            ),
          ),
        )
        .orderBy(outboxEvents.createdAt)
        .limit(batchSize)
        .for('update', { skipLocked: true });

      if (pendingEvents.length === 0) {
        return 0;
      }

      logger.info({ count: pendingEvents.length }, 'Processing pending outbox events batch');
      const pgBossDb = toPgBossDb(tx);
      let processedCount = 0;

      for (const event of pendingEvents) {
        try {
          const validatedOrganizationId = validateOutboxPayload(
            event.eventType,
            event.payload as Record<string, unknown>,
            event.organizationId ?? undefined,
          );
          if (validatedOrganizationId !== event.organizationId) {
            throw new Error('Outbox organizationId does not match the validated payload scope');
          }

          const hasWorker = getSupportedQueueNames().has(event.eventType);
          const auditOnly = queueContracts.get(event.eventType)?.auditOnly === true;
          if (!auditOnly && !hasWorker) {
            throw new Error(`No registered worker queue for outbox eventType: ${event.eventType}`);
          }

          if (!auditOnly) {
            const sendOptions = getOutboxSendOptions(
              event.id,
              event.payload as Record<string, unknown>,
            );
            await sendJob(
              event.eventType,
              { ...(event.payload as Record<string, unknown>), outboxEventId: event.id },
              pgBossDb ? { ...sendOptions, db: pgBossDb } : sendOptions,
            );
          }

          // Queue-backed events are only DISPATCHED here; the worker marks them PROCESSED
          // upon actual execution success (or FAILED if worker retries are exhausted).
          // Audit-only events have no worker consumer and are complete once validated.
          const now = new Date();
          await tx
            .update(outboxEvents)
            .set({
              status: auditOnly ? 'PROCESSED' : 'DISPATCHED',
              processedAt: auditOnly ? now : null,
              updatedAt: now,
              lastError: null,
            })
            .where(eq(outboxEvents.id, event.id));

          processedCount++;
          logger.debug(
            { eventId: event.id, eventType: event.eventType, hasWorker },
            auditOnly ? 'Audit-only outbox event processed' : 'Outbox event dispatched to queue',
          );
        } catch (err: any) {
          const nextRetryCount = event.retryCount + 1;
          const nextStatus = nextRetryCount >= MAX_OUTBOX_RETRIES ? 'FAILED' : 'PENDING';
          const errorMessage = err?.message || String(err);

          logger.error(
            { eventId: event.id, eventType: event.eventType, retryCount: nextRetryCount, err },
            'Failed to dispatch outbox event to queue',
          );

          await tx
            .update(outboxEvents)
            .set({
              status: nextStatus as any,
              retryCount: nextRetryCount,
              lastError: errorMessage,
              updatedAt: new Date(),
            })
            .where(eq(outboxEvents.id, event.id));
        }
      }

      return processedCount;
    });
  }

  /**
   * Marks a dispatched outbox event as PROCESSED after the worker completes it.
   */
  async markEventProcessed(outboxEventId: string): Promise<void> {
    const now = new Date();
    await this.db
      .update(outboxEvents)
      .set({
        status: 'PROCESSED',
        processedAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(outboxEvents.id, outboxEventId));
  }

  /**
   * Records a worker execution failure on the outbox event.
   * Intermediate failures keep status as DISPATCHED while pg-boss retries;
   * terminal failures (retries exhausted / dead-lettered) mark status as FAILED
   * with retryCount = MAX_OUTBOX_RETRIES so it is surfaced for diagnostics/replay
   * without causing an infinite auto-requeue loop.
   */
  async markEventWorkerFailed(
    outboxEventId: string,
    errorMessage: string,
    isTerminal: boolean,
  ): Promise<void> {
    const now = new Date();
    await this.db
      .update(outboxEvents)
      .set({
        status: isTerminal ? 'FAILED' : 'DISPATCHED',
        ...(isTerminal ? { retryCount: MAX_OUTBOX_RETRIES } : {}),
        lastError: errorMessage,
        updatedAt: now,
      })
      .where(eq(outboxEvents.id, outboxEventId));
  }

  /**
   * Resets a FAILED outbox event back to PENDING for controlled replay
   * after the underlying root cause has been resolved.
   */
  async replayFailedEvent(outboxEventId: string): Promise<boolean> {
    const now = new Date();
    const updated = await this.db
      .update(outboxEvents)
      .set({
        status: 'PENDING',
        retryCount: 0,
        lastError: null,
        processedAt: null,
        updatedAt: now,
      })
      .where(and(eq(outboxEvents.id, outboxEventId), eq(outboxEvents.status, 'FAILED')))
      .returning({ id: outboxEvents.id });

    if (updated.length > 0) {
      try {
        await this.db.execute(sql`NOTIFY siteflow_outbox`);
      } catch (err) {
        logger.warn({ err, outboxEventId }, 'Failed to emit NOTIFY siteflow_outbox during replay');
      }
      return true;
    }
    return false;
  }

  /**
   * Initializes a dedicated PostgreSQL LISTEN subscriber connection to wake up immediately
   * whenever an outbox event is committed to PostgreSQL.
   */
  async startListener(connectionString?: string): Promise<void> {
    const connStr = connectionString ?? serverEnv.DATABASE_URL;
    if (!connStr || this.listenerClient) return;
    this.listenerConnectionString = connStr;

    const client = new pg.Client({ connectionString: connStr });
    try {
      await client.connect();
      await client.query('LISTEN siteflow_outbox');
      this.reconnectAttempts = 0;

      client.on('notification', (msg) => {
        if (msg.channel === 'siteflow_outbox' && this.isPolling) {
          logger.debug('Received siteflow_outbox NOTIFY signal, debouncing sweep');
          if (this.sweepTimeout) return;
          this.sweepTimeout = setTimeout(async () => {
            this.sweepTimeout = null;
            if (!this.isPolling) return;
            try {
              await this.runSweep();
            } catch (err) {
              logger.error({ err }, 'Error during debounced outbox sweep from notification');
            }
          }, 50);
        }
      });

      const handleDisconnect = (reason: string, err?: unknown) => {
        if (err) {
          logger.error({ err, reason }, 'Outbox LISTEN connection lost');
        } else {
          logger.warn({ reason }, 'Outbox LISTEN connection closed');
        }
        if (this.listenerClient === client) {
          this.listenerClient = null;
        }
        this.scheduleListenerReconnect();
      };

      client.on('error', (err) => handleDisconnect('error', err));
      client.on('end', () => handleDisconnect('end'));

      this.listenerClient = client;
      logger.info('Outbox LISTEN listener active on channel "siteflow_outbox"');
    } catch (err) {
      try {
        await client.end();
      } catch {
        // ignore cleanup error
      }
      logger.error({ err }, 'Failed to initialize outbox LISTEN connection; fallback poller remains active');
      this.scheduleListenerReconnect();
    }
  }

  /**
   * Starts LISTEN/NOTIFY subscriber and adaptive fallback background poller loop.
   * LISTEN/NOTIFY acts as primary real-time trigger; polling acts as safety net fallback (30-60s).
   */
  startPoller(options?: number | OutboxPollerOptions): void {
    if (this.isPolling) {
      logger.warn('Outbox poller is already running');
      return;
    }

    const opts = typeof options === 'number' ? { minIntervalMs: options } : options;
    const config: Required<Omit<OutboxPollerOptions, 'connectionString'>> = {
      minIntervalMs: opts?.minIntervalMs ?? 30000,
      maxIntervalMs: opts?.maxIntervalMs ?? 60000,
      backoffMultiplier: opts?.backoffMultiplier ?? 1.5,
      enableListener: opts?.enableListener ?? true,
    };

    this.isPolling = true;
    this.enableListener = config.enableListener;
    this.listenerConnectionString = opts?.connectionString;
    let currentInterval = config.minIntervalMs;

    if (typeof (this.db as { execute?: unknown })?.execute === 'function') {
      this.db
        .execute(sql`ALTER TYPE "app"."outbox_status" ADD VALUE IF NOT EXISTS 'DISPATCHED'`)
        .catch((err) => {
          logger.debug({ err }, 'Skipped outbox_status enum check during poller startup');
        });
    }

    if (config.enableListener) {
      this.startListener(opts?.connectionString).catch((err) => {
        logger.error({ err }, 'Error starting outbox listener');
      });
    }

    logger.info(
      { minIntervalMs: config.minIntervalMs, maxIntervalMs: config.maxIntervalMs, enableListener: config.enableListener },
      'Outbox processor ready (LISTEN/NOTIFY active with fallback poller)',
    );

    const poll = async () => {
      if (!this.isPolling) return;

      try {
        const count = await this.runSweep();

        if (count > 0) {
          currentInterval = config.minIntervalMs;
        } else {
          currentInterval = Math.min(Math.round(currentInterval * config.backoffMultiplier), config.maxIntervalMs);
        }
      } catch (err) {
        logger.error({ err }, 'Unhandled exception in outbox poller sweep');
        currentInterval = Math.min(Math.round(currentInterval * config.backoffMultiplier), config.maxIntervalMs);
      }

      if (this.isPolling) {
        this.pollerTimeout = setTimeout(poll, currentInterval);
      }
    };

    // Schedule first poll asynchronously
    this.pollerTimeout = setTimeout(poll, 0);
  }

  /**
   * Stops the background poller loop and LISTEN connection cleanly,
   * awaiting any in-flight outbox sweep before returning.
   */
  async stopPoller(): Promise<void> {
    this.isPolling = false;

    if (this.pollerTimeout) {
      clearTimeout(this.pollerTimeout);
      this.pollerTimeout = null;
    }
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.sweepTimeout) {
      clearTimeout(this.sweepTimeout);
      this.sweepTimeout = null;
    }

    if (this.listenerClient) {
      const client = this.listenerClient;
      this.listenerClient = null;
      client.removeAllListeners('end');
      client.removeAllListeners('error');
      try {
        await client.end();
      } catch (err) {
        logger.warn({ err }, 'Failed to close outbox LISTEN connection');
      }
    }

    if (this.inFlightSweep) {
      try {
        await this.inFlightSweep;
      } catch {
        // already logged inside sweep
      }
    }

    logger.info('Outbox poller and LISTEN subscriber stopped cleanly');
  }
}

export const outboxService = new OutboxService();

export async function markOutboxEventProcessed(outboxEventId: string): Promise<void> {
  return outboxService.markEventProcessed(outboxEventId);
}

export async function markOutboxEventWorkerFailed(
  outboxEventId: string,
  errorMessage: string,
  isTerminal: boolean,
): Promise<void> {
  return outboxService.markEventWorkerFailed(outboxEventId, errorMessage, isTerminal);
}
