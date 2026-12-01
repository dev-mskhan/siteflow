import { describe, expect, it, vi, beforeEach } from 'vitest';
import type PgBoss from 'pg-boss';
import { registerWorker } from '../../../src/lib/queue/worker-factory.js';

vi.mock('../../../src/lib/queue/tenantJobLimit.js', () => ({
  acquireTenantJobLease: vi.fn(),
  releaseTenantJobLease: vi.fn(),
}));

vi.mock('../../../src/lib/outbox/outbox.service.js', () => ({
  markOutboxEventProcessed: vi.fn(async () => {}),
  markOutboxEventWorkerFailed: vi.fn(async () => {}),
}));

import { acquireTenantJobLease } from '../../../src/lib/queue/tenantJobLimit.js';
import {
  markOutboxEventProcessed,
  markOutboxEventWorkerFailed,
} from '../../../src/lib/outbox/outbox.service.js';

describe('worker-factory (pg-boss v10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers concurrency slots using valid v10 WorkOptions (batchSize + pollingIntervalSeconds)', async () => {
    const work = vi.fn(async () => 'worker-id');
    const boss = { work } as unknown as PgBoss;

    await registerWorker(boss, { queue: 'test:queue', concurrency: 3 }, async () => {});

    expect(work).toHaveBeenCalledTimes(3);
    const [, workOpts] = work.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(workOpts).toEqual({ batchSize: 1, includeMetadata: true, pollingIntervalSeconds: 2 });
    expect(workOpts).not.toHaveProperty('teamSize');
    expect(workOpts).not.toHaveProperty('teamConcurrency');
    expect(workOpts).not.toHaveProperty('expireInSeconds');
  });

  it('defers jobs with startAfter instead of throwing when tenant concurrency limit is reached', async () => {
    let registeredHandler!: (jobs: PgBoss.Job<{ organizationId: string }>[]) => Promise<void>;
    const work = vi.fn(async (_q, _opts, fn) => {
      registeredHandler = fn;
      return 'worker-id';
    });
    const send = vi.fn(async () => 'deferred-job-id');
    const boss = { work, send } as unknown as PgBoss;

    (acquireTenantJobLease as any).mockResolvedValue(null);

    const handler = vi.fn(async () => {});
    await registerWorker(
      boss,
      {
        queue: 'document.uploaded',
        concurrency: 1,
        timeoutSecs: 900,
        tenantIdExtractor: (d) => d.organizationId,
        tenantConcurrencyLimit: 1,
      },
      handler,
    );

    await expect(
      registeredHandler([{ id: 'job-1', name: 'document.uploaded', data: { organizationId: 'org-1' }, expireInSeconds: 900 }]),
    ).resolves.toBeUndefined();

    expect(handler).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(
      'document.uploaded',
      { organizationId: 'org-1', _tenantDeferCount: 1 },
      expect.objectContaining({ startAfter: expect.any(Number), expireInSeconds: 900 }),
    );
  });

  it('marks outbox event PROCESSED on success and FAILED on terminal worker error', async () => {
    let registeredHandler!: (jobs: PgBoss.JobWithMetadata<{ outboxEventId: string }>[]) => Promise<void>;
    const work = vi.fn(async (_q, _opts, fn) => {
      registeredHandler = fn;
      return 'worker-id';
    });
    const boss = { work } as unknown as PgBoss;

    let shouldFail = false;
    await registerWorker<{ outboxEventId: string }>(
      boss,
      { queue: 'org:send-invitation-email', concurrency: 1 },
      async () => {
        if (shouldFail) throw new Error('535 Authentication failed');
      },
    );

    const baseJob = {
      id: 'job-1',
      name: 'org:send-invitation-email',
      data: { outboxEventId: 'evt_1' },
      expireInSeconds: 900,
      retryLimit: 5,
      retryCount: 0,
    } as unknown as PgBoss.JobWithMetadata<{ outboxEventId: string }>;

    // 1. Success -> PROCESSED
    await registeredHandler([baseJob]);
    expect(markOutboxEventProcessed).toHaveBeenCalledWith('evt_1');

    // 2. Intermediate failure (retryCount 1 < retryLimit 5) -> isTerminal = false
    shouldFail = true;
    await expect(registeredHandler([{ ...baseJob, retryCount: 1 }])).rejects.toThrow('535 Authentication failed');
    expect(markOutboxEventWorkerFailed).toHaveBeenCalledWith('evt_1', '535 Authentication failed', false);

    // 3. Terminal failure (retryCount 5 >= retryLimit 5) -> isTerminal = true
    await expect(registeredHandler([{ ...baseJob, retryCount: 5 }])).rejects.toThrow('535 Authentication failed');
    expect(markOutboxEventWorkerFailed).toHaveBeenCalledWith('evt_1', '535 Authentication failed', true);
  });
});
