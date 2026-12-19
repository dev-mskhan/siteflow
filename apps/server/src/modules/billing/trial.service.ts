// apps/server/src/modules/billing/trial.service.ts
import { getDb } from '../../lib/db/index.js';
import { normalizeEmail, isDisposableEmail } from '../../lib/email-normalizer.js';
import type { TrialRepository } from './trial.repository.js';
import { trialRepository } from './trial.repository.js';
import type { AuditService } from '../audit/audit.service.js';
import { auditService } from '../audit/audit.service.js';
import type { TrialDTO } from '@siteflow/shared';
import type { SaasTrial } from '@siteflow/database/schema';
import { ForbiddenError } from '../auth/auth.errors.js';
import { users } from '@siteflow/database/schema';
import { eq } from 'drizzle-orm';

export function toTrialDTO(trial: SaasTrial): TrialDTO {
  const now = new Date();
  const daysRemaining = Math.max(0, Math.ceil(
    (trial.expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
  ));

  let graceStatus: 'active' | 'grace-period' | 'expired' = 'active';
  let gracePeriodRemainingDays: number | undefined;

  if (trial.status === 'ACTIVE' && now > trial.expiresAt) {
    const gracePeriodEnd = new Date(trial.expiresAt.getTime() + 3 * 24 * 60 * 60 * 1000);
    if (now < gracePeriodEnd) {
      graceStatus = 'grace-period';
      gracePeriodRemainingDays = Math.ceil(
        (gracePeriodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
      );
    } else {
      graceStatus = 'expired';
    }
  }

  const isUsable = graceStatus === 'active' || graceStatus === 'grace-period';

  return {
    id: trial.id,
    organizationId: trial.organizationId,
    tier: trial.tier,
    status: trial.status as TrialDTO['status'],
    startedAt: trial.startedAt.toISOString(),
    expiresAt: trial.expiresAt.toISOString(),
    createdAt: trial.createdAt.toISOString(),
    updatedAt: trial.updatedAt.toISOString(),
    daysRemaining,
    graceStatus,
    gracePeriodRemainingDays,
    isUsable,
  };
}

export class TrialService {
  constructor(
    private repo: TrialRepository = trialRepository,
    private audit: AuditService = auditService,
  ) {}

  async provisionTrial(
    params: {
      organizationId: string;
      actorUserId: string;
      ipAddress?: string | null;
      userAgent?: string | null;
      tier?: string;
      durationDays?: number;
    },
    tx?: any
  ): Promise<{ trial: TrialDTO; isNew: boolean }> {
    const db = tx ?? getDb();
    const tier = 'Trial';
    const durationDays = params.durationDays ?? 14;

    try {
      return await db.transaction(async (tx) => {
        // 1. Idempotency check: see if organization already has a trial
        const existing = await this.repo.findByOrganizationId(params.organizationId, tx);
        if (existing) {
          return { trial: toTrialDTO(existing), isNew: false };
        }

        // 2. Get user email for eligibility check
        const userRow = await tx
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, params.actorUserId))
          .limit(1);

        if (!userRow[0]) {
          throw new ForbiddenError('User not found');
        }

        const userEmail = userRow[0].email;
        const normalized = normalizeEmail(userEmail);

        // 3. Block disposable emails
        if (isDisposableEmail(userEmail)) {
          throw new ForbiddenError('Disposable email addresses are not eligible for free trials');
        }

        // 4. Check if email has already used a trial
        const eligibility = await this.repo.findEligibilityByEmail(normalized, tx);
        if (eligibility) {
          throw new ForbiddenError(
            'This email has already been used for a free trial. Please contact support if you need assistance.'
          );
        }

        // 5. Provision new trial with configurable duration
        const now = new Date();
        const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

        const created = await this.repo.create(
          {
            id: crypto.randomUUID(),
            organizationId: params.organizationId,
            tier: 'Trial',
            status: 'ACTIVE',
            startedAt: now,
            expiresAt,
          },
          tx,
        );

        // 6. Record trial eligibility
        await this.repo.createEligibilityRecord(
          {
            id: crypto.randomUUID(),
            normalizedEmail: normalized,
            hasUsedTrial: true,
            firstTrialOrganizationId: params.organizationId,
            firstTrialAt: now,
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          },
          tx,
        );

        // 7. Atomically persist audit record
        await this.audit.log(
          {
            organizationId: params.organizationId,
            actorUserId: params.actorUserId,
            action: 'billing.trial.started',
            resourceType: 'SaaSTrial',
            resourceId: created.id,
            metadata: {
              tier: created.tier,
              durationDays,
              expiresAt: created.expiresAt.toISOString(),
              normalizedEmail: normalized,
            },
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          },
          tx,
        );

        return { trial: toTrialDTO(created), isNew: true };
      });
    } catch (err: any) {
      // Re-throw ForbiddenError as-is
      if (err instanceof ForbiddenError) {
        throw err;
      }

      // Concurrency race: if unique constraint on organizationId tripped, retrieve existing winner
      if (err?.code === '23505' || err?.message?.includes('saas_trials_org_unique_idx') || err?.constraint === 'saas_trials_org_unique_idx') {
        const existing = await this.repo.findByOrganizationId(params.organizationId);
        if (existing) {
          return { trial: toTrialDTO(existing), isNew: false };
        }
      }
      throw err;
    }
  }

  async getTrial(organizationId: string): Promise<TrialDTO | null> {
    const trial = await this.repo.findByOrganizationId(organizationId);
    if (!trial) {
      return null;
    }

    // Auto-expire check — if the DB still shows ACTIVE but time has passed, mark EXPIRED
    if (trial.status === 'ACTIVE' && new Date() > trial.expiresAt) {
      // We only mark EXPIRED when grace period has also ended
      const gracePeriodEnd = new Date(trial.expiresAt.getTime() + 3 * 24 * 60 * 60 * 1000);
      if (new Date() > gracePeriodEnd) {
        const updated = await this.repo.updateStatus(trial.id, 'EXPIRED');
        return toTrialDTO(updated);
      }
    }

    return toTrialDTO(trial);
  }
}

export const trialService = new TrialService();
