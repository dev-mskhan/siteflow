// apps/server/src/lib/queue/worker-factory.ts
import type PgBoss from 'pg-boss';
import { createLogger } from '@siteflow/observability/server';
import { acquireTenantJobLease, releaseTenantJobLease } from './tenantJobLimit.js';
import { markOutboxEventProcessed, markOutboxEventWorkerFailed } from '../outbox/outbox.service.js';

const logger = createLogger({ name: 'worker-factory' });

const MAX_TENANT_DEFERRALS = 20;

export interface WorkerOptions {
  /** pg-boss queue name */
  queue: string;
  /** max parallel jobs for this worker */
  concurrency?: number;
  /** max time a job may run before pg-boss marks it failed (seconds); configured on queue/send in pg-boss v10 */
  timeoutSecs?: number;
  /** polling interval in seconds when queue is idle */
  pollingIntervalSeconds?: number;
  /** used to enforce per-tenant quotas */
  tenantIdExtractor?: (data: any) => string | undefined;
  /** maximum simultaneous jobs for the same tenant on this queue */
  tenantConcurrencyLimit?: number;
  /** share tenant concurrency across related queue names */
  tenantLeaseGroup?: string;
}

function getDeferralDelaySeconds(deferCount: number): number {
  const base = Math.min(30, 5 * Math.pow(1.4, Math.min(deferCount, 5)));
  const jitter = Math.random() * 3;
  return Math.round(base + jitter);
}

/**
 * Registers a reliable pg-boss v10 worker with:
 *   - independent concurrent worker slots (batchSize: 1 per slot so failures never poison sibling jobs)
 *   - non-destructive tenant concurrency throttling (defers excess tenant jobs via startAfter instead of burning retries/DLQ)
 *   - structured logging on every state transition
 */
export async function registerWorker<T extends object>(
  boss: PgBoss,
  opts: WorkerOptions,
  handler: (job: PgBoss.Job<T>) => Promise<void>,
): Promise<void> {
  const {
    queue,
    concurrency = 5,
    timeoutSecs = 60,
    pollingIntervalSeconds = 2,
    tenantIdExtractor,
    tenantConcurrencyLimit = 50,
    tenantLeaseGroup = queue,
  } = opts;

  const slotCount = Math.max(1, concurrency);
  const workOptions: PgBoss.WorkOptions & { includeMetadata: true } = {
    batchSize: 1,
    includeMetadata: true,
    pollingIntervalSeconds,
  };

  const processSingleJob = async (jobs: PgBoss.JobWithMetadata<T>[]): Promise<void> => {
    const job = Array.isArray(jobs) ? jobs[0] : (jobs as unknown as PgBoss.JobWithMetadata<T>);
    if (!job) return;

    const jobId = job.id;
    const tenantId = tenantIdExtractor?.(job.data);
    const rawOutboxId = (job.data as Record<string, unknown> | undefined)?.outboxEventId;
    const outboxEventId = typeof rawOutboxId === 'string' && rawOutboxId.length > 0 ? rawOutboxId : undefined;
    logger.info({ queue, jobId, tenantId, outboxEventId }, 'Job started');

    let tenantLease: { key: string; token: string } | undefined;
    try {
      if (tenantId) {
        const maxAttempts = 4;
        let attempts = 0;
        while (!tenantLease && attempts < maxAttempts) {
          attempts++;
          tenantLease =
            (await acquireTenantJobLease(
              tenantLeaseGroup,
              tenantId,
              tenantConcurrencyLimit,
              (timeoutSecs + 60) * 1000,
            )) ?? undefined;
          if (!tenantLease && attempts < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 150 + Math.random() * 150));
          }
        }

        if (!tenantLease) {
          const payload = job.data as Record<string, unknown>;
          const currentDeferCount =
            typeof payload._tenantDeferCount === 'number' ? payload._tenantDeferCount : 0;

          if (currentDeferCount < MAX_TENANT_DEFERRALS && typeof boss.send === 'function') {
            const nextDeferCount = currentDeferCount + 1;
            const delaySeconds = getDeferralDelaySeconds(nextDeferCount);
            await boss.send(
              queue,
              { ...payload, _tenantDeferCount: nextDeferCount },
              {
                startAfter: delaySeconds,
                expireInSeconds: timeoutSecs,
              },
            );
            logger.info(
              { queue, jobId, tenantId, tenantConcurrencyLimit, nextDeferCount, delaySeconds },
              'Tenant concurrency limit reached; deferred job without burning retry budget',
            );
            return;
          }

          logger.warn(
            { queue, jobId, tenantId, tenantConcurrencyLimit, currentDeferCount },
            'Tenant concurrency limit deferral budget exhausted; failing job for pg-boss retry/DLQ',
          );
          throw new Error(
            `Tenant concurrency limit (${tenantConcurrencyLimit}) reached for tenant ${tenantId} on queue ${tenantLeaseGroup} after ${currentDeferCount} deferrals.`,
          );
        }
      }

      await handler(job);
      if (outboxEventId) {
        try {
          await markOutboxEventProcessed(outboxEventId);
        } catch (markErr) {
          logger.warn({ queue, jobId, outboxEventId, err: markErr }, 'Job succeeded but failed to mark outbox event PROCESSED');
        }
      }
      logger.info({ queue, jobId, tenantId, outboxEventId }, 'Job completed');
    } catch (err) {
      if (outboxEventId) {
        const retryLimit = typeof job.retryLimit === 'number' ? job.retryLimit : 0;
        const retryCount = typeof job.retryCount === 'number' ? job.retryCount : 0;
        const isTerminal = retryCount >= retryLimit;
        const errorMessage = err instanceof Error ? err.message : String(err);
        try {
          await markOutboxEventWorkerFailed(outboxEventId, errorMessage, isTerminal);
        } catch (markErr) {
          logger.warn({ queue, jobId, outboxEventId, err: markErr }, 'Failed to update outbox event failure state');
        }
      }
      logger.error({ queue, jobId, tenantId, outboxEventId, err }, 'Job failed');
      throw err; // re-throw so pg-boss handles retry / dead-letter
    } finally {
      if (tenantLease) await releaseTenantJobLease(tenantLease);
    }
  };

  for (let slot = 0; slot < slotCount; slot++) {
    await boss.work<T>(queue, workOptions, processSingleJob);
  }
}
